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
const MAX_URL_CACHE = 24;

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
  attachmentsDbPromise = new Promise((resolve, reject) => {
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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open attachments IndexedDB'));
  });
  return attachmentsDbPromise;
}

function openCollectionDb(): Promise<IDBDatabase> {
  if (collectionDbPromise) return collectionDbPromise;
  collectionDbPromise = new Promise((resolve, reject) => {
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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open collection IndexedDB'));
  });
  return collectionDbPromise;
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

async function replaceStoreChunked<T>(
  db: IDBDatabase,
  storeName: string,
  items: readonly T[],
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  const chunks = chunkRecordsForPersistence(items, NORMALIZED_STORE_BATCH_SIZE);
  for (const chunk of chunks) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const item of chunk) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

export async function saveAttachment(record: BinaryAttachmentRecord): Promise<void> {
  // Always keep a bounded copy in memory only if IndexedDB fails; prefer IndexedDB for 4GB RAM safety.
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
      tx.onerror = () => reject(tx.error);
    });
  } catch {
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
    if (!metaMap.has('settings')) {
      const legacy = loadCollectionFromStorage();
      if (legacy) {
        await saveCollectionToIndexedDb(legacy);
        return legacy;
      }
      return null;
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
 * Persists a collection into normalized IndexedDB object stores using chunked transactions
 * so 100k+ cards and 100 MB+ of deck categorization records never exceed storage quotas
 * or serialize into a single monolithic database value.
 */
export async function saveCollectionToIndexedDb(collection: RushCollection): Promise<void> {
  try {
    const db = await openCollectionDb();
    const catRecords = Object.values(collection.categorizationMetadata?.records ?? {});

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      const store = tx.objectStore(STORE_META);
      store.put({ key: 'settings', value: collection.settings });
      store.put({ key: 'fsrsParameterSets', value: collection.fsrsParameterSets ?? [] });
      store.put({
        key: 'categorizationHeader',
        value: {
          schemaVersion:
            collection.categorizationMetadata?.schemaVersion ?? HIERARCHY_METADATA_SCHEMA_VERSION,
          generatedAt: collection.categorizationMetadata?.generatedAt ?? Date.now(),
          recordCount: catRecords.length,
        },
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    await replaceStoreChunked(db, STORE_CATEGORIES, collection.categories);
    await replaceStoreChunked(db, STORE_DECKS, collection.decks);
    await replaceStoreChunked(db, STORE_CARDS, collection.cards);
    await replaceStoreChunked(db, STORE_DECK_CATEGORIZATION, catRecords);
    await replaceStoreChunked(db, STORE_REVIEW_HISTORY, collection.reviewHistory);
    await replaceStoreChunked(db, STORE_DECK_NOTES, collection.deckNotes);
    await replaceStoreChunked(db, STORE_CARD_IMAGES, collection.cardImages);
    if (db.objectStoreNames.contains(STORE_CRAM_SESSIONS)) {
      await replaceStoreChunked(db, STORE_CRAM_SESSIONS, collection.cramSessions ?? []);
    }
    if (db.objectStoreNames.contains(STORE_CRAM_QUESTION_STATES)) {
      await replaceStoreChunked(db, STORE_CRAM_QUESTION_STATES, collection.cramQuestionStates ?? []);
    }
    if (db.objectStoreNames.contains(STORE_DIAGNOSTIC_ASSESSMENTS)) {
      await replaceStoreChunked(db, STORE_DIAGNOSTIC_ASSESSMENTS, collection.diagnosticAssessments ?? []);
    }
    if (db.objectStoreNames.contains(STORE_DIAGNOSTIC_QUESTION_RESULTS)) {
      await replaceStoreChunked(db, STORE_DIAGNOSTIC_QUESTION_RESULTS, collection.diagnosticQuestionResults ?? []);
    }
    if (db.objectStoreNames.contains(STORE_ACTIVITY_LOGS)) {
      await replaceStoreChunked(db, STORE_ACTIVITY_LOGS, collection.activityLogs ?? []);
    }

    try {
      localStorage.setItem(COLLECTION_STORAGE_MODE_KEY, 'indexeddb_v2');
    } catch {
      // Ignore storage flag errors
    }
  } catch {
    // Fallback to bounded localStorage only when IndexedDB is unavailable
    saveCollectionToStorage(collection);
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

let pendingIndexedDbWriteTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCollectionToWrite: RushCollection | null = null;

export function saveCollectionToStorage(collection: RushCollection): void {
  // Schedule normalized IndexedDB persistence asynchronously (coalescing rapid edits)
  pendingCollectionToWrite = collection;
  if (typeof indexedDB !== 'undefined') {
    if (pendingIndexedDbWriteTimer !== null) {
      clearTimeout(pendingIndexedDbWriteTimer);
    }
    pendingIndexedDbWriteTimer = setTimeout(() => {
      pendingIndexedDbWriteTimer = null;
      const snapshot = pendingCollectionToWrite;
      pendingCollectionToWrite = null;
      if (snapshot) {
        void saveCollectionToIndexedDb(snapshot);
      }
    }, 120);
  }

  // Keep lightweight localStorage mirror ONLY for small collections; large libraries live solely in IndexedDB
  if (collection.cards.length > 2500 || collection.decks.length > 400) {
    try {
      localStorage.removeItem(COLLECTION_KEY);
    } catch {
      // ignore
    }
    return;
  }
  try {
    const serialized = JSON.stringify(collection);
    if (serialized.length <= MAX_LOCALSTORAGE_SNAPSHOT_CHARS) {
      localStorage.setItem(COLLECTION_KEY, serialized);
    } else {
      localStorage.removeItem(COLLECTION_KEY);
    }
  } catch {
    // Quota protection: IndexedDB holds the full normalized collection safely
  }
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
