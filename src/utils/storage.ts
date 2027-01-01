import {
  HIERARCHY_METADATA_SCHEMA_VERSION,
  normalizeCategoryLevel,
  normalizeFsrsParameterSets,
  normalizeReviewType,
  type ActivityLogEntity,
  type CardEntity,
  type CardImageEntity,
  type CategoryEntity,
  type CramQuestionStateEntity,
  type CramSessionEntity,
  type DeckCategorizationRecord,
  type DeckEntity,
  type DeckNoteEntity,
  type DiagnosticAssessmentEntity,
  type DiagnosticQuestionResultEntity,
  type HierarchicalCategorizationMetadata,
  type ReviewHistoryEntity,
  type RushCollection,
} from '../types/rush';
import { resolveDeckCategorizationIds } from './deckOrganizer';
import { reconcileCategorizationMetadata } from './hierarchyCategorizer';
import type { BinaryAttachmentRecord } from './rushfileEngine';

const COLLECTION_KEY = 'rush_web_collection_v1';
const COLLECTION_STORAGE_MODE_KEY = 'rush_web_storage_mode_v2';
const COLLECTION_FALLBACK_SAVED_AT_KEY = 'rush_web_collection_fallback_saved_at_v1';
const MAX_LOCALSTORAGE_SNAPSHOT_CHARS = 1_500_000;
const ATTACHMENTS_DB_NAME = 'rush_attachments_db';
const ATTACHMENTS_DB_VERSION = 1;
const ATTACHMENTS_STORE_NAME = 'files';

const COLLECTION_DB_NAME = 'rush_web_collection_db_v2';
const COLLECTION_DB_VERSION = 2;
const STORE_META = 'collection_meta';
const STORE_CATEGORIES = 'categories';
const STORE_DECKS = 'decks';
const STORE_CARDS = 'cards';
const STORE_DECK_CATEGORIZATION = 'deck_categorization';
const STORE_REVIEW_HISTORY = 'review_history';
const STORE_DECK_NOTES = 'deck_notes';
const STORE_CARD_IMAGES = 'card_images';
const STORE_CRAM_SESSIONS = 'cram_sessions';
const STORE_CRAM_QUESTION_STATES = 'cram_question_states';
const STORE_DIAGNOSTIC_ASSESSMENTS = 'diagnostic_assessments';
const STORE_DIAGNOSTIC_QUESTION_RESULTS = 'diagnostic_question_results';
const STORE_ACTIVITY_LOGS = 'activity_logs';

export const NORMALIZED_STORE_BATCH_SIZE = 500;
const MAX_URL_CACHE = 256;

let attachmentsDbPromise: Promise<IDBDatabase> | null = null;
let collectionDbPromise: Promise<IDBDatabase> | null = null;
const memoryFallback = new Map<string, BinaryAttachmentRecord>();
const objectUrlCache = new Map<string, string>();

/** Splits a large array into bounded chunks so IndexedDB writes & queries stay non-blocking. */
export function chunkRecordsForPersistence<T>(
  items: readonly T[],
  chunkSize = NORMALIZED_STORE_BATCH_SIZE,
): T[][] {
  const safeChunk = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeChunk) {
    chunks.push(items.slice(i, i + safeChunk));
  }
  return chunks;
}

function openAttachmentsDb(): Promise<IDBDatabase> {
  if (attachmentsDbPromise) return attachmentsDbPromise;
  attachmentsDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(ATTACHMENTS_DB_NAME, ATTACHMENTS_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ATTACHMENTS_STORE_NAME)) {
        db.createObjectStore(ATTACHMENTS_STORE_NAME, { keyPath: 'fileName' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        attachmentsDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to open attachments IndexedDB'));
  }).catch((err) => {
    attachmentsDbPromise = null;
    throw err;
  });
  return attachmentsDbPromise;
}

function openCollectionDb(): Promise<IDBDatabase> {
  if (collectionDbPromise) return collectionDbPromise;
  collectionDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(COLLECTION_DB_NAME, COLLECTION_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_CATEGORIES)) {
        const store = db.createObjectStore(STORE_CATEGORIES, { keyPath: 'id' });
        store.createIndex('by_parent', 'parentCategoryId', { unique: false });
        store.createIndex('by_level', 'level', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_DECKS)) {
        const store = db.createObjectStore(STORE_DECKS, { keyPath: 'id' });
        store.createIndex('by_parent', 'parentDeckId', { unique: false });
        store.createIndex('by_program', 'programCategoryId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CARDS)) {
        const store = db.createObjectStore(STORE_CARDS, { keyPath: 'id' });
        store.createIndex('by_deck', 'deckId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_DECK_CATEGORIZATION)) {
        const store = db.createObjectStore(STORE_DECK_CATEGORIZATION, { keyPath: 'deckId' });
        store.createIndex('by_assigned_level', 'assignedLevel', { unique: false });
        store.createIndex('by_source', 'source', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_REVIEW_HISTORY)) {
        const store = db.createObjectStore(STORE_REVIEW_HISTORY, { keyPath: 'id' });
        store.createIndex('by_deck', 'deckId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_DECK_NOTES)) {
        const store = db.createObjectStore(STORE_DECK_NOTES, { keyPath: 'id' });
        store.createIndex('by_deck', 'deckId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CARD_IMAGES)) {
        const store = db.createObjectStore(STORE_CARD_IMAGES, { keyPath: 'id' });
        store.createIndex('by_card', 'cardId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CRAM_SESSIONS)) {
        const store = db.createObjectStore(STORE_CRAM_SESSIONS, { keyPath: 'id' });
        store.createIndex('by_deck', 'deckId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CRAM_QUESTION_STATES)) {
        const store = db.createObjectStore(STORE_CRAM_QUESTION_STATES, { keyPath: 'id' });
        store.createIndex('by_session', 'sessionId', { unique: false });
        store.createIndex('by_card', 'cardId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_DIAGNOSTIC_ASSESSMENTS)) {
        db.createObjectStore(STORE_DIAGNOSTIC_ASSESSMENTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_DIAGNOSTIC_QUESTION_RESULTS)) {
        const store = db.createObjectStore(STORE_DIAGNOSTIC_QUESTION_RESULTS, { keyPath: 'id' });
        store.createIndex('by_assessment', 'assessmentId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ACTIVITY_LOGS)) {
        db.createObjectStore(STORE_ACTIVITY_LOGS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        collectionDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to open collection IndexedDB'));
  }).catch((err) => {
    collectionDbPromise = null;
    throw err;
  });
  return collectionDbPromise;
}

export interface StoragePersistenceErrorEvent {
  isQuotaError: boolean;
  message: string;
  timestamp: number;
  cause?: unknown;
}

type StorageErrorListener = (event: StoragePersistenceErrorEvent) => void;
const storageErrorListeners = new Set<StorageErrorListener>();
let lastStoragePersistenceError: StoragePersistenceErrorEvent | null = null;

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name ?? '') : '';
  const code = 'code' in err ? Number((err as { code?: unknown }).code ?? 0) : 0;
  const message = 'message' in err ? String((err as { message?: unknown }).message ?? '') : '';
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014 ||
    /quota/i.test(message)
  );
}

export function subscribeStoragePersistenceErrors(listener: StorageErrorListener): () => void {
  storageErrorListeners.add(listener);
  if (lastStoragePersistenceError) {
    listener(lastStoragePersistenceError);
  }
  return () => {
    storageErrorListeners.delete(listener);
  };
}

export function clearLastStoragePersistenceError(): void {
  lastStoragePersistenceError = null;
}

function emitStoragePersistenceError(err: unknown, context: string): StoragePersistenceErrorEvent {
  const isQuota = isQuotaExceededError(err);
  const detail = err instanceof Error && err.message ? err.message : String(err ?? 'Unknown error');
  const event: StoragePersistenceErrorEvent = {
    isQuotaError: isQuota,
    message: isQuota
      ? `Browser storage quota exceeded while ${context}. Free up disk space or export a .rush backup to prevent unsaved changes.`
      : `Could not save data while ${context}: ${detail}`,
    timestamp: Date.now(),
    cause: err,
  };
  lastStoragePersistenceError = event;
  for (const listener of storageErrorListeners) {
    try {
      listener(event);
    } catch {
      // Never let a listener failure break storage error propagation
    }
  }
  return event;
}

/** Injectable store adapter for deterministic unit testing of incremental sync & mid-write failures. */
export interface IncrementalStoreAdapter<T> {
  getAllKeys(): Promise<string[]>;
  putChunk(items: readonly T[]): Promise<void>;
  deleteKeysChunk(keys: readonly string[]): Promise<void>;
}

/**
 * Diff-based incremental store sync (P-02):
 * 1. Reads existing keys.
 * 2. Upserts all incoming records in bounded chunks FIRST (never calling store.clear()).
 * 3. Deletes only obsolete keys AFTER all upserts succeed.
 * If a crash, tab close, or QuotaExceededError aborts mid-write, previously committed records remain intact.
 */
export async function syncStoreRecordsIncremental<T>(
  adapter: IncrementalStoreAdapter<T>,
  items: readonly T[],
  getKey: (item: T) => string,
  chunkSize = NORMALIZED_STORE_BATCH_SIZE,
): Promise<{ upserted: number; deleted: number }> {
  const existingKeys = await adapter.getAllKeys();
  const nextKeySet = new Set<string>();
  for (const item of items) {
    nextKeySet.add(getKey(item));
  }

  const upsertChunks = chunkRecordsForPersistence(items, chunkSize);
  for (const chunk of upsertChunks) {
    await adapter.putChunk(chunk);
  }

  const removedKeys = existingKeys.filter((key) => !nextKeySet.has(key));
  const deleteChunks = chunkRecordsForPersistence(removedKeys, chunkSize);
  for (const chunk of deleteChunks) {
    await adapter.deleteKeysChunk(chunk);
  }

  return { upserted: items.length, deleted: removedKeys.length };
}

function readAllFromStore<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  if (!db.objectStoreNames.contains(storeName)) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

function readAllKeysFromStore(db: IDBDatabase, storeName: string): Promise<string[]> {
  if (!db.objectStoreNames.contains(storeName)) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAllKeys();
    req.onsuccess = () => resolve(((req.result as unknown[]) ?? []).map((k) => String(k)));
    req.onerror = () => reject(req.error);
  });
}

async function syncStoreIncremental<T>(
  db: IDBDatabase,
  storeName: string,
  items: readonly T[],
  getKey: (item: T) => string,
): Promise<void> {
  if (!db.objectStoreNames.contains(storeName)) return;
  const adapter: IncrementalStoreAdapter<T> = {
    getAllKeys: () => readAllKeysFromStore(db, storeName),
    putChunk: (chunk) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        for (const item of chunk) {
          store.put(item);
        }
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error(`IndexedDB put transaction aborted (${storeName})`));
        tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB put transaction failed (${storeName})`));
      }),
    deleteKeysChunk: (keys) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        for (const key of keys) {
          store.delete(key);
        }
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error(`IndexedDB delete transaction aborted (${storeName})`));
        tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB delete transaction failed (${storeName})`));
      }),
  };
  await syncStoreRecordsIncremental(adapter, items, getKey, NORMALIZED_STORE_BATCH_SIZE);
}

export async function attachmentExists(fileName: string): Promise<boolean> {
  if (memoryFallback.has(fileName)) return true;
  try {
    const db = await openAttachmentsDb();
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(ATTACHMENTS_STORE_NAME, 'readonly');
      const req = tx.objectStore(ATTACHMENTS_STORE_NAME).getKey(fileName);
      req.onsuccess = () => resolve(req.result !== undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return memoryFallback.has(fileName);
  }
}

export async function saveAttachment(record: BinaryAttachmentRecord): Promise<void> {
  // Invalidate any cached object URL for this fileName so subsequent reads reflect the updated bytes.
  const staleUrl = objectUrlCache.get(record.fileName);
  if (staleUrl) {
    URL.revokeObjectURL(staleUrl);
    objectUrlCache.delete(record.fileName);
  }
  // Always keep a bounded copy in memory only if IndexedDB is unavailable; surface QuotaExceededError explicitly.
  try {
    const db = await openAttachmentsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ATTACHMENTS_STORE_NAME, 'readwrite');
      tx.objectStore(ATTACHMENTS_STORE_NAME).put({
        fileName: record.fileName,
        displayName: record.displayName,
        mimeType: record.mimeType,
        bytes: record.bytes.slice().buffer,
      });
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Attachment write aborted'));
      tx.onerror = () => reject(tx.error ?? new Error('Attachment write failed'));
    });
    memoryFallback.delete(record.fileName);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      emitStoragePersistenceError(err, `saving attachment "${record.displayName || record.fileName}"`);
      throw err;
    }
    memoryFallback.set(record.fileName, record);
  }
}

export async function readAttachment(fileName: string): Promise<BinaryAttachmentRecord | null> {
  if (memoryFallback.has(fileName)) {
    return memoryFallback.get(fileName) ?? null;
  }
  try {
    const db = await openAttachmentsDb();
    const row = await new Promise<{
      fileName: string;
      displayName: string;
      mimeType: string;
      bytes: ArrayBuffer;
    } | null>((resolve, reject) => {
      const tx = db.transaction(ATTACHMENTS_STORE_NAME, 'readonly');
      const req = tx.objectStore(ATTACHMENTS_STORE_NAME).get(fileName);
      req.onsuccess = () => resolve((req.result as typeof row) ?? null);
      req.onerror = () => reject(req.error);
    });
    if (!row) return null;
    return {
      fileName: row.fileName,
      displayName: row.displayName,
      mimeType: row.mimeType,
      bytes: new Uint8Array(row.bytes),
    };
  } catch {
    return memoryFallback.get(fileName) ?? null;
  }
}

export async function deleteAttachment(fileName: string): Promise<void> {
  const existingUrl = objectUrlCache.get(fileName);
  if (existingUrl) {
    URL.revokeObjectURL(existingUrl);
    objectUrlCache.delete(fileName);
  }
  memoryFallback.delete(fileName);
  try {
    const db = await openAttachmentsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ATTACHMENTS_STORE_NAME, 'readwrite');
      tx.objectStore(ATTACHMENTS_STORE_NAME).delete(fileName);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

/**
 * Bounded LRU object URL cache so opening PDFs and images on 4GB RAM devices
 * does not leak blob memory over long study sessions.
 */
export async function getAttachmentObjectUrl(fileName: string): Promise<string | null> {
  const cached = objectUrlCache.get(fileName);
  if (cached) {
    // Refresh LRU order
    objectUrlCache.delete(fileName);
    objectUrlCache.set(fileName, cached);
    return cached;
  }
  const record = await readAttachment(fileName);
  if (!record) return null;
  const copy = new Uint8Array(record.bytes.byteLength);
  copy.set(record.bytes);
  const blob = new Blob([copy.buffer], { type: record.mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(fileName, url);

  if (objectUrlCache.size > MAX_URL_CACHE) {
    const oldestKey = objectUrlCache.keys().next().value;
    if (oldestKey) {
      const oldestUrl = objectUrlCache.get(oldestKey);
      if (oldestUrl) URL.revokeObjectURL(oldestUrl);
      objectUrlCache.delete(oldestKey);
    }
  }
  return url;
}

export function normalizeLoadedCollection(parsed: RushCollection): RushCollection {
  const rawCategories = Array.isArray(parsed.categories)
    ? parsed.categories.map((cat) => {
        let level = normalizeCategoryLevel(cat.level);
        if (level === 'GENERAL') {
          if (cat.id === 'cat-med') level = 'PROGRAM';
          else if (cat.id === 'cat-cardio' || cat.id === 'cat-neuro') level = 'COURSE';
        }
        return {
          ...cat,
          level,
        };
      })
    : [];
  const catById = new Map(rawCategories.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
  const normalizedDecks = parsed.decks.map((d) => {
    const resolved = resolveDeckCategorizationIds(d, catById);
    return {
      ...d,
      categoryId: d.categoryId ?? resolved.categoryId,
      programCategoryId: d.programCategoryId ?? resolved.programCategoryId,
      courseCategoryId: d.courseCategoryId ?? resolved.courseCategoryId,
      topicCategoryId: d.topicCategoryId ?? resolved.topicCategoryId,
    };
  });
  const normalizedHistory = Array.isArray(parsed.reviewHistory)
    ? parsed.reviewHistory.map((h) =>
        h && typeof h.reviewType === 'string'
          ? { ...h, reviewType: normalizeReviewType(h.reviewType) }
          : h,
      )
    : [];
  const loaded: RushCollection = {
    ...parsed,
    categories: rawCategories,
    decks: normalizedDecks,
    reviewHistory: normalizedHistory,
    fsrsParameterSets: normalizeFsrsParameterSets(parsed.fsrsParameterSets),
    cramSessions: Array.isArray(parsed.cramSessions) ? parsed.cramSessions : [],
    cramQuestionStates: Array.isArray(parsed.cramQuestionStates) ? parsed.cramQuestionStates : [],
    diagnosticAssessments: Array.isArray(parsed.diagnosticAssessments) ? parsed.diagnosticAssessments : [],
    diagnosticQuestionResults: Array.isArray(parsed.diagnosticQuestionResults) ? parsed.diagnosticQuestionResults : [],
    activityLogs: Array.isArray(parsed.activityLogs) ? parsed.activityLogs : [],
  };
  return {
    ...loaded,
    categorizationMetadata: reconcileCategorizationMetadata(loaded),
  };
}

export function loadCollectionFromStorage(): RushCollection | null {
  try {
    const raw = localStorage.getItem(COLLECTION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RushCollection;
    if (!parsed || !Array.isArray(parsed.decks) || !Array.isArray(parsed.cards)) {
      return null;
    }
    return normalizeLoadedCollection(parsed);
  } catch {
    return null;
  }
}

/**
 * Loads the complete collection from normalized IndexedDB tables (one row per category,
 * deck, card, and deck_categorization record—never a single oversized JSON blob).
 * Transparently migrates legacy localStorage data on first run.
 */
export async function loadCollectionFromIndexedDb(): Promise<RushCollection | null> {
  try {
    const db = await openCollectionDb();
    const metaRows = await readAllFromStore<{ key: string; value: unknown }>(db, STORE_META);
    const metaMap = new Map(metaRows.map((row) => [row.key, row.value]));
    const idbLastSavedAt =
      typeof metaMap.get('lastSavedAt') === 'number' ? (metaMap.get('lastSavedAt') as number) : 0;
    let fallbackSavedAt = 0;
    try {
      const rawFallbackTs =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem(COLLECTION_FALLBACK_SAVED_AT_KEY)
          : null;
      fallbackSavedAt = rawFallbackTs ? Number(rawFallbackTs) || 0 : 0;
    } catch {
      fallbackSavedAt = 0;
    }

    if (!metaMap.has('settings') || (fallbackSavedAt > 0 && fallbackSavedAt > idbLastSavedAt)) {
      const fallbackCollection = loadCollectionFromStorage();
      if (fallbackCollection) {
        void saveCollectionToIndexedDb(fallbackCollection).catch(() => {});
        return fallbackCollection;
      }
      if (!metaMap.has('settings')) {
        return null;
      }
    }

    const [
      categories,
      decks,
      cards,
      catRecords,
      reviewHistory,
      deckNotes,
      cardImages,
      cramSessions,
      cramQuestionStates,
      diagnosticAssessments,
      diagnosticQuestionResults,
      activityLogs,
    ] = await Promise.all([
      readAllFromStore<CategoryEntity>(db, STORE_CATEGORIES),
      readAllFromStore<DeckEntity>(db, STORE_DECKS),
      readAllFromStore<CardEntity>(db, STORE_CARDS),
      readAllFromStore<DeckCategorizationRecord>(db, STORE_DECK_CATEGORIZATION),
      readAllFromStore<ReviewHistoryEntity>(db, STORE_REVIEW_HISTORY),
      readAllFromStore<DeckNoteEntity>(db, STORE_DECK_NOTES),
      readAllFromStore<CardImageEntity>(db, STORE_CARD_IMAGES),
      readAllFromStore<CramSessionEntity>(db, STORE_CRAM_SESSIONS),
      readAllFromStore<CramQuestionStateEntity>(db, STORE_CRAM_QUESTION_STATES),
      readAllFromStore<DiagnosticAssessmentEntity>(db, STORE_DIAGNOSTIC_ASSESSMENTS),
      readAllFromStore<DiagnosticQuestionResultEntity>(db, STORE_DIAGNOSTIC_QUESTION_RESULTS),
      readAllFromStore<ActivityLogEntity>(db, STORE_ACTIVITY_LOGS),
    ]);

    const recordsByDeckId: Record<string, DeckCategorizationRecord> = {};
    for (const rec of catRecords) {
      if (rec && rec.deckId) {
        recordsByDeckId[rec.deckId] = rec;
      }
    }
    const header = (metaMap.get('categorizationHeader') as
      | { schemaVersion?: number; generatedAt?: number }
      | undefined) ?? {};
    const categorizationMetadata: HierarchicalCategorizationMetadata | undefined =
      catRecords.length > 0
        ? {
            schemaVersion: header.schemaVersion ?? HIERARCHY_METADATA_SCHEMA_VERSION,
            generatedAt: header.generatedAt ?? Date.now(),
            records: recordsByDeckId,
          }
        : undefined;

    const rawCollection: RushCollection = {
      categories,
      decks,
      cards,
      cardImages,
      reviewHistory,
      deckNotes,
      settings: metaMap.get('settings') as RushCollection['settings'],
      fsrsParameterSets: (metaMap.get('fsrsParameterSets') as RushCollection['fsrsParameterSets']) ?? [],
      categorizationMetadata,
      cramSessions,
      cramQuestionStates,
      diagnosticAssessments,
      diagnosticQuestionResults,
      activityLogs,
    };
    return normalizeLoadedCollection(rawCollection);
  } catch {
    return loadCollectionFromStorage();
  }
}

/**
 * Persists a collection into normalized IndexedDB object stores using diff-based incremental sync
 * (P-02): upserts incoming records FIRST and deletes obsolete keys AFTER all upserts succeed.
 * Never calls store.clear() before writing and surfaces QuotaExceededError / IDB failures explicitly.
 */
export async function saveCollectionToIndexedDb(collection: RushCollection): Promise<void> {
  try {
    const db = await openCollectionDb();
    const catRecords = Object.values(collection.categorizationMetadata?.records ?? {});

    await syncStoreIncremental(db, STORE_CATEGORIES, collection.categories, (c) => c.id);
    await syncStoreIncremental(db, STORE_DECKS, collection.decks, (d) => d.id);
    await syncStoreIncremental(db, STORE_CARDS, collection.cards, (c) => c.id);
    await syncStoreIncremental(db, STORE_DECK_CATEGORIZATION, catRecords, (r) => r.deckId);
    await syncStoreIncremental(db, STORE_REVIEW_HISTORY, collection.reviewHistory, (h) => h.id);
    await syncStoreIncremental(db, STORE_DECK_NOTES, collection.deckNotes, (n) => n.id);
    await syncStoreIncremental(db, STORE_CARD_IMAGES, collection.cardImages, (i) => i.id);
    await syncStoreIncremental(db, STORE_CRAM_SESSIONS, collection.cramSessions ?? [], (s) => s.id);
    await syncStoreIncremental(
      db,
      STORE_CRAM_QUESTION_STATES,
      collection.cramQuestionStates ?? [],
      (q) => q.id,
    );
    await syncStoreIncremental(
      db,
      STORE_DIAGNOSTIC_ASSESSMENTS,
      collection.diagnosticAssessments ?? [],
      (a) => a.id,
    );
    await syncStoreIncremental(
      db,
      STORE_DIAGNOSTIC_QUESTION_RESULTS,
      collection.diagnosticQuestionResults ?? [],
      (r) => r.id,
    );
    await syncStoreIncremental(db, STORE_ACTIVITY_LOGS, collection.activityLogs ?? [], (l) => l.id);

    const committedAt = Date.now();
    // Commit metadata row last so partial writes never advertise an inconsistent header.
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      const store = tx.objectStore(STORE_META);
      store.put({ key: 'settings', value: collection.settings });
      store.put({ key: 'fsrsParameterSets', value: collection.fsrsParameterSets ?? [] });
      store.put({ key: 'lastSavedAt', value: committedAt });
      store.put({
        key: 'categorizationHeader',
        value: {
          schemaVersion:
            collection.categorizationMetadata?.schemaVersion ?? HIERARCHY_METADATA_SCHEMA_VERSION,
          generatedAt: collection.categorizationMetadata?.generatedAt ?? committedAt,
          recordCount: catRecords.length,
        },
      });
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Metadata transaction aborted'));
      tx.onerror = () => reject(tx.error ?? new Error('Metadata transaction failed'));
    });

    clearLastStoragePersistenceError();
    try {
      localStorage.setItem(COLLECTION_STORAGE_MODE_KEY, 'indexeddb_v2');
      localStorage.removeItem(COLLECTION_FALLBACK_SAVED_AT_KEY);
    } catch {
      // Ignore storage flag errors
    }
  } catch (err) {
    emitStoragePersistenceError(err, 'saving your collection to IndexedDB');
    if (!isQuotaExceededError(err)) {
      if (writeBoundedLocalStorageMirror(collection)) {
        try {
          localStorage.setItem(COLLECTION_FALLBACK_SAVED_AT_KEY, String(Date.now()));
        } catch {
          // Ignore storage flag errors
        }
      }
    }
    throw err;
  }
}

/**
 * Reads a bounded page of normalized per-deck categorization records directly from IndexedDB
 * without materializing the entire hierarchy into memory.
 */
export async function loadNormalizedCategorizationPage(
  limit: number,
  offset = 0,
): Promise<DeckCategorizationRecord[]> {
  const safeLimit = Math.max(1, Math.floor(limit));
  const safeOffset = Math.max(0, Math.floor(offset));
  const db = await openCollectionDb();
  return new Promise((resolve, reject) => {
    const results: DeckCategorizationRecord[] = [];
    const tx = db.transaction(STORE_DECK_CATEGORIZATION, 'readonly');
    const req = tx.objectStore(STORE_DECK_CATEGORIZATION).openCursor();
    let skipped = false;
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(results);
        return;
      }
      if (!skipped && safeOffset > 0) {
        skipped = true;
        cursor.advance(safeOffset);
        return;
      }
      results.push(cursor.value as DeckCategorizationRecord);
      if (results.length >= safeLimit) {
        resolve(results);
        return;
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Serialized latest-snapshot async write queue (P-02):
 * Guarantees at most one IndexedDB write runs at a time, coalesces intermediate rapid updates,
 * and allows lifecycle hooks (visibilitychange / pagehide) to flush pending writes cleanly.
 */
export function createSerializedSaveQueue<T>(
  writer: (snapshot: T) => Promise<void>,
  onError?: (err: unknown) => void,
) {
  let inFlight: Promise<void> | null = null;
  let queuedSnapshot: T | null = null;
  let hasQueued = false;

  const drain = (): Promise<void> => {
    if (inFlight) return inFlight;
    const run = async () => {
      while (hasQueued) {
        const next = queuedSnapshot as T;
        queuedSnapshot = null;
        hasQueued = false;
        try {
          await writer(next);
        } catch (err) {
          onError?.(err);
        }
      }
    };
    inFlight = run().finally(() => {
      inFlight = null;
      if (hasQueued) {
        void drain();
      }
    });
    return inFlight;
  };

  return {
    enqueue(snapshot: T): Promise<void> {
      queuedSnapshot = snapshot;
      hasQueued = true;
      return drain();
    },
    flush(): Promise<void> {
      if (hasQueued) {
        return drain();
      }
      return inFlight ?? Promise.resolve();
    },
    isBusy(): boolean {
      return inFlight !== null || hasQueued;
    },
  };
}

function writeBoundedLocalStorageMirror(collection: RushCollection): boolean {
  if (typeof localStorage === 'undefined') return false;
  // Keep lightweight localStorage mirror ONLY for small collections; large libraries live solely in IndexedDB
  if (collection.cards.length > 2500 || collection.decks.length > 400) {
    try {
      localStorage.removeItem(COLLECTION_KEY);
    } catch {
      // ignore
    }
    return false;
  }
  try {
    const serialized = JSON.stringify(collection);
    if (serialized.length <= MAX_LOCALSTORAGE_SNAPSHOT_CHARS) {
      localStorage.setItem(COLLECTION_KEY, serialized);
      return true;
    } else {
      localStorage.removeItem(COLLECTION_KEY);
      return false;
    }
  } catch {
    // Quota protection: IndexedDB holds the full normalized collection safely
    return false;
  }
}

const collectionSaveQueue = createSerializedSaveQueue<RushCollection>(
  (snapshot) => saveCollectionToIndexedDb(snapshot),
  () => {
    // Error has already been emitted via emitStoragePersistenceError inside saveCollectionToIndexedDb.
  },
);

let pendingIndexedDbWriteTimer: ReturnType<typeof setTimeout> | null = null;
let pendingDebouncedCollection: RushCollection | null = null;

export function saveCollectionToStorage(collection: RushCollection): void {
  // Schedule normalized IndexedDB persistence via the serialized write queue (coalescing rapid edits)
  pendingDebouncedCollection = collection;
  if (typeof indexedDB !== 'undefined') {
    if (pendingIndexedDbWriteTimer !== null) {
      clearTimeout(pendingIndexedDbWriteTimer);
    }
    pendingIndexedDbWriteTimer = setTimeout(() => {
      pendingIndexedDbWriteTimer = null;
      const snapshot = pendingDebouncedCollection;
      pendingDebouncedCollection = null;
      if (snapshot) {
        void collectionSaveQueue.enqueue(snapshot);
      }
    }, 120);
  }

  writeBoundedLocalStorageMirror(collection);
}

/**
 * Immediately flushes any debounced or queued IndexedDB writes (call on visibilitychange / pagehide).
 */
export async function flushPendingCollectionSaves(): Promise<void> {
  if (pendingIndexedDbWriteTimer !== null) {
    clearTimeout(pendingIndexedDbWriteTimer);
    pendingIndexedDbWriteTimer = null;
  }
  const snapshot = pendingDebouncedCollection;
  pendingDebouncedCollection = null;
  if (snapshot && typeof indexedDB !== 'undefined') {
    await collectionSaveQueue.enqueue(snapshot);
    return;
  }
  await collectionSaveQueue.flush();
}

/**
 * Durably persists a collection directly to IndexedDB (after cancelling any stale
 * debounced timer and flushing in-flight writes) and propagates storage/quota errors
 * to the caller so critical flows like `.rush`/`.apkg` import never silently claim success.
 */
export async function persistCollectionDurably(collection: RushCollection): Promise<void> {
  if (pendingIndexedDbWriteTimer !== null) {
    clearTimeout(pendingIndexedDbWriteTimer);
    pendingIndexedDbWriteTimer = null;
  }
  pendingDebouncedCollection = null;
  await collectionSaveQueue.flush();
  if (typeof indexedDB !== 'undefined') {
    await saveCollectionToIndexedDb(collection);
  }
  writeBoundedLocalStorageMirror(collection);
}

function areBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export interface ImportAttachmentTransactionResult {
  newlyWrittenFiles: string[];
  overwrittenOriginals: BinaryAttachmentRecord[];
  skippedUnchanged: number;
  rollback: () => Promise<void>;
}

/**
 * Persists imported binary attachments transactionally (IE-02 / Findings #13 & #17):
 * - Skips writes when an existing attachment is already byte-identical.
 * - Snapshots pre-existing attachments before overwriting them.
 * - On mid-import failure/cancellation OR when the caller invokes `rollback()` after
 *   a failed post-attachment collection commit, deletes newly created files AND restores
 *   overwritten originals byte-for-byte.
 */
export async function persistImportAttachmentsTransactionally(options: {
  attachments: readonly BinaryAttachmentRecord[];
  signal?: AbortSignal;
  onAborted?: () => Error;
  onProgress?: (written: number, total: number) => void;
  existsFn?: (fileName: string) => Promise<boolean>;
  readFn?: (fileName: string) => Promise<BinaryAttachmentRecord | null>;
  saveFn?: (record: BinaryAttachmentRecord) => Promise<void>;
  deleteFn?: (fileName: string) => Promise<void>;
}): Promise<ImportAttachmentTransactionResult> {
  const hasCustomExists = options.existsFn !== undefined;
  const existsFn = options.existsFn ?? attachmentExists;
  // Only default readFn to real IndexedDB when caller didn't inject a mock existsFn without readFn.
  const readFn = options.readFn ?? (hasCustomExists ? undefined : readAttachment);
  const saveFn = options.saveFn ?? saveAttachment;
  const deleteFn = options.deleteFn ?? deleteAttachment;
  const makeAbortError = options.onAborted ?? (() => new Error('Import cancelled'));

  const newlyWrittenFiles: string[] = [];
  const overwrittenOriginals: BinaryAttachmentRecord[] = [];
  const newlyWrittenSet = new Set<string>();
  const overwrittenSet = new Set<string>();
  let skippedUnchanged = 0;
  let rolledBack = false;

  const rollback = async (): Promise<void> => {
    if (rolledBack) return;
    rolledBack = true;
    // Restore overwritten originals first, then delete newly created keys.
    for (let i = overwrittenOriginals.length - 1; i >= 0; i--) {
      try {
        await saveFn(overwrittenOriginals[i]);
      } catch {
        // Best-effort rollback
      }
    }
    for (let i = newlyWrittenFiles.length - 1; i >= 0; i--) {
      try {
        await deleteFn(newlyWrittenFiles[i]);
      } catch {
        // Best-effort rollback
      }
    }
  };

  try {
    for (let i = 0; i < options.attachments.length; i++) {
      if (options.signal?.aborted) {
        throw makeAbortError();
      }
      const record = options.attachments[i];
      let existingRecord: BinaryAttachmentRecord | null = null;
      let alreadyExists = false;

      if (readFn) {
        existingRecord = await readFn(record.fileName);
        alreadyExists = existingRecord !== null;
      } else {
        alreadyExists = await existsFn(record.fileName);
      }

      if (options.signal?.aborted) {
        throw makeAbortError();
      }

      if (existingRecord && areBytesEqual(existingRecord.bytes, record.bytes)) {
        skippedUnchanged += 1;
        options.onProgress?.(i + 1, options.attachments.length);
        continue;
      }

      if (alreadyExists && existingRecord && !overwrittenSet.has(record.fileName) && !newlyWrittenSet.has(record.fileName)) {
        overwrittenOriginals.push({
          ...existingRecord,
          bytes: existingRecord.bytes.slice(),
        });
        overwrittenSet.add(record.fileName);
      }

      await saveFn(record);
      if (!alreadyExists && !newlyWrittenSet.has(record.fileName)) {
        newlyWrittenFiles.push(record.fileName);
        newlyWrittenSet.add(record.fileName);
      }
      options.onProgress?.(i + 1, options.attachments.length);
    }

    if (options.signal?.aborted) {
      throw makeAbortError();
    }

    return {
      newlyWrittenFiles,
      overwrittenOriginals,
      skippedUnchanged,
      rollback,
    };
  } catch (err) {
    await rollback();
    throw err;
  }
}

/**
 * Persists imported binary attachments with automatic rollback of newly created keys
 * (and overwritten originals when `readFn` is available) if the user cancels or any write fails mid-import (IE-02).
 */
export async function persistImportAttachmentsWithRollback(options: {
  attachments: readonly BinaryAttachmentRecord[];
  signal?: AbortSignal;
  onAborted?: () => Error;
  onProgress?: (written: number, total: number) => void;
  existsFn?: (fileName: string) => Promise<boolean>;
  readFn?: (fileName: string) => Promise<BinaryAttachmentRecord | null>;
  saveFn?: (record: BinaryAttachmentRecord) => Promise<void>;
  deleteFn?: (fileName: string) => Promise<void>;
}): Promise<string[]> {
  const result = await persistImportAttachmentsTransactionally(options);
  return result.newlyWrittenFiles;
}

export function triggerFileDownload(bytes: Uint8Array | string, fileName: string, mimeType: string): void {
  let blob: Blob;
  if (typeof bytes === 'string') {
    blob = new Blob([bytes], { type: mimeType });
  } else {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    blob = new Blob([copy.buffer], { type: mimeType });
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
