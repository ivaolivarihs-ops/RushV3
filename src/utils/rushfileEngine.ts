import JSZip from 'jszip';
import {
  HIERARCHY_METADATA_SCHEMA_VERSION,
  createDefaultFsrsParameterSet,
  normalizeCategoryLevel,
  normalizeFsrsParameterSets,
  normalizeHierarchyLevel,
  normalizeReviewType,
  type CardEntity,
  type CardImageEntity,
  type CategoryEntity,
  type CategoryLevel,
  type DeckCategorizationRecord,
  type DeckEntity,
  type DeckNoteEntity,
  type FsrsParameterSetEntity,
  type HierarchicalCategorizationMetadata,
  type ReviewHistoryEntity,
  type RushCollection,
  type TransferProgressState,
} from '../types/rush';
import { resolveDeckCategorizationIds } from './deckOrganizer';
import {
  reconcileCategorizationMetadata,
  remapCategorizationRecordForImport,
  syncDetectedCategoriesIntoCollection,
} from './hierarchyCategorizer';
import {
  computeNoteContentHash,
  decodeNoteDocument,
  extractAttachmentFileNames,
} from './noteCodec';
import { createUuid, sha256Hex } from './sha256';

export const RUSH_NATIVE_FORMAT_ID = 'RUSH_NATIVE_ARCHIVE';
export const LEGACY_RUSH_FULL_FORMAT_ID = 'RUSH_FULL_ARCHIVE';
export const LEGACY_RUSH_APKJ_FORMAT_ID = 'RUSH_APKJ_ARCHIVE';
export const SUPPORTED_RUSH_ARCHIVE_FORMATS = new Set<string>([
  RUSH_NATIVE_FORMAT_ID,
  LEGACY_RUSH_FULL_FORMAT_ID,
  LEGACY_RUSH_APKJ_FORMAT_ID,
]);
export const RUSHFILE_FORMAT_ID = RUSH_NATIVE_FORMAT_ID;
export const RUSHFILE_CURRENT_VERSION = 4;
/** Supports reading v1–v4 archives (including Android v4 Program/Course/Topic metadata) while rejecting v5+ */
export const RUSHFILE_MAX_SUPPORTED_READ_VERSION = 4;
export const RUSHFILE_EXTENSION = 'rush';
export const RUSHFILE_MANIFEST_ENTRY = 'manifest.json';
export const RUSHFILE_PAYLOAD_ENTRY = 'payload.json';
export const RUSHFILE_MEDIA_PREFIX = 'media/note_attachments/';
export const RUSHFILE_CARD_IMAGE_PREFIX = 'media/card_images/';
export const RUSHFILE_ICON_ENTRY = 'rush_apkg_icon.webp';

export const APKG_RUSH_CATEGORIES_ENTRY = 'rush_categories_meta.json';
export const APKG_RUSH_NOTES_ENTRY = 'rush_notes_meta.json';
export const APKG_RUSH_NOTES_MEDIA_PREFIX = 'rush_notes_media/';

export type RushFileErrorCode =
  | 'CORRUPTED_ARCHIVE'
  | 'MISSING_MANIFEST'
  | 'INVALID_MANIFEST'
  | 'UNSUPPORTED_FORMAT'
  | 'INCOMPATIBLE_VERSION'
  | 'MISSING_PAYLOAD'
  | 'INVALID_PAYLOAD'
  | 'CHECKSUM_MISMATCH'
  | 'MISSING_ATTACHMENT';

export class RushFileError extends Error {
  readonly code: RushFileErrorCode;
  constructor(code: RushFileErrorCode, message: string) {
    super(message);
    this.name = 'RushFileError';
    this.code = code;
  }
}

export class TransferCancelledError extends Error {
  constructor(message = 'Operation cancelled by user.') {
    super(message);
    this.name = 'TransferCancelledError';
  }
}

export interface TransferProgressOptions {
  onProgress?: (state: TransferProgressState) => void;
  signal?: AbortSignal;
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new TransferCancelledError();
  }
}

function emitProgress(
  onProgress: ((state: TransferProgressState) => void) | undefined,
  phase: TransferProgressState['phase'],
  percent: number,
  detail: string,
): void {
  if (!onProgress) return;
  onProgress({
    phase,
    percent: Math.max(0, Math.min(100, Math.round(percent))),
    detail,
  });
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export interface RushFileAttachmentManifest {
  fileName: string;
  archivePath: string;
  displayName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  kind: 'NOTE_ATTACHMENT' | 'CARD_IMAGE';
}

export interface RushFileManifest {
  format: string;
  formatVersion: number;
  minReaderVersion: number;
  appName: 'RUSH';
  appVersion: string;
  exportedAt: number;
  scope: 'FULL' | 'SELECTED_DECKS';
  includeProgress?: boolean;
  deckCount: number;
  cardCount: number;
  cardTypeBreakdown: {
    basic: number;
    cloze: number;
    multipleChoice: number;
  };
  categoryCount: number;
  categorizedDeckCount?: number;
  programCount?: number;
  courseCount?: number;
  topicCount?: number;
  noteCount: number;
  attachmentCount: number;
  reviewHistoryCount: number;
  /** Android v3/v4 manifest alias for reviewHistoryCount */
  historyCount?: number;
  /** Additive count of exported FSRS parameter sets (optional for legacy readers) */
  parameterSetCount?: number;
  /** Additive hierarchical categorization metadata summary (optional for legacy readers) */
  categorizationSchemaVersion?: number;
  classifiedDeckCount?: number;
  manualOverrideCount?: number;
  payloadSha256: string;
  attachments: RushFileAttachmentManifest[];
}

export interface RushFilePayload {
  schemaVersion: number;
  categories: CategoryEntity[];
  decks: DeckEntity[];
  cards: CardEntity[];
  cardImages: CardImageEntity[];
  reviewHistory: ReviewHistoryEntity[];
  deckNotes: DeckNoteEntity[];
  /** Additive FSRS-6 parameter-set storage (optional for backward compatibility) */
  fsrsParameterSets?: FsrsParameterSetEntity[];
  /** Additive 5-tier hierarchical categorization metadata (portable across Android & desktop/web) */
  categorizationMetadata?: HierarchicalCategorizationMetadata;
}

export interface BinaryAttachmentRecord {
  fileName: string;
  displayName: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface RushFileInspectResult {
  manifest: RushFileManifest;
  payload: RushFilePayload;
  attachments: Map<string, BinaryAttachmentRecord>;
  warnings: string[];
}

export interface ApkgInspectResult {
  format: 'APKG';
  deckCount: number;
  cardCount: number;
  noteCount: number;
  categoryCount: number;
  hasCategorizationMetadata: boolean;
  hasNotesMetadata: boolean;
  hasProgress: boolean;
  payload: RushFilePayload;
  attachments: Map<string, BinaryAttachmentRecord>;
  warnings: string[];
}

export type DuplicateStrategy = 'SKIP' | 'MERGE' | 'KEEP_BOTH';

export interface ImportSummary {
  decksAdded: number;
  decksSkipped: number;
  decksMerged: number;
  cardsAdded: number;
  cardsSkipped: number;
  categoriesAdded: number;
  notesAdded: number;
  notesSkipped: number;
  attachmentsRestored: number;
  historyRestored: number;
}

export function buildStandardRushFilename(
  extension: 'rush' | 'apkg' | 'rushfile' = 'rush',
  timestamp = Date.now(),
): string {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  let hours = d.getHours();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(hours)}-${pad(d.getMinutes())}-${pad(d.getSeconds())} ${ampm} RUSH.${extension}`;
}

export async function detectRushPackageType(
  data: Uint8Array | ArrayBuffer,
): Promise<'RUSH' | 'APKG' | 'UNKNOWN'> {
  try {
    const zip = await JSZip.loadAsync(data);
    if (zip.file(RUSHFILE_MANIFEST_ENTRY) && zip.file(RUSHFILE_PAYLOAD_ENTRY)) {
      return 'RUSH';
    }
    if (
      zip.file('collection.anki2.json') ||
      zip.file('collection.anki21b') ||
      zip.file('collection.anki21') ||
      zip.file('collection.anki2')
    ) {
      return 'APKG';
    }
    return 'UNKNOWN';
  } catch {
    return 'UNKNOWN';
  }
}

function selectScopedData(
  collection: RushCollection,
  deckIds: Set<string> | null,
  includeProgress: boolean,
): RushFilePayload {
  const activeDecks = collection.decks.filter((d) => !d.deletedAt);
  const rawScopedDecks = deckIds ? activeDecks.filter((d) => deckIds.has(d.id)) : activeDecks;
  const scopedDeckIds = new Set(rawScopedDecks.map((d) => d.id));

  const activeCategories = collection.categories
    .filter((cat) => !cat.deletedAt)
    .map((cat) => ({
      ...cat,
      level: normalizeCategoryLevel(cat.level),
    }));
  const categoryMap = new Map(activeCategories.map((c) => [c.id, c]));

  // Preserve & normalize Program/Course/Topic categorization on every exported deck
  const scopedDecks = rawScopedDecks.map((d) => {
    const resolved = resolveDeckCategorizationIds(d, categoryMap);
    return {
      ...d,
      categoryId: d.categoryId ?? resolved.categoryId,
      programCategoryId: d.programCategoryId ?? resolved.programCategoryId,
      courseCategoryId: d.courseCategoryId ?? resolved.courseCategoryId,
      topicCategoryId: d.topicCategoryId ?? resolved.topicCategoryId,
    };
  });

  const cards = collection.cards
    .filter((c) => !c.deletedAt && scopedDeckIds.has(c.deckId))
    .map((c) =>
      includeProgress
        ? c
        : {
            ...c,
            status: 'NEW' as const,
            stability: 0,
            intervalDays: 0,
            previousIntervalDays: 0,
            learningStepIndex: 0,
            reviewCount: 0,
            correctCount: 0,
            lapses: 0,
            lastReviewedAt: null,
            dueAt: null,
          },
    );
  const cardIdSet = new Set(cards.map((c) => c.id));
  const cardImages = collection.cardImages.filter((img) => cardIdSet.has(img.cardId));

  const usedCategoryIds = new Set<string>();
  for (const d of scopedDecks) {
    if (d.categoryId) usedCategoryIds.add(d.categoryId);
    if (d.programCategoryId) usedCategoryIds.add(d.programCategoryId);
    if (d.courseCategoryId) usedCategoryIds.add(d.courseCategoryId);
    if (d.topicCategoryId) usedCategoryIds.add(d.topicCategoryId);
  }
  for (const c of cards) if (c.categoryId) usedCategoryIds.add(c.categoryId);

  // Preserve full parent chain for included categories (Program -> Course -> Topic)
  const includedCategoryIds = new Set<string>();
  for (const cid of usedCategoryIds) {
    let cur: string | null = cid;
    let depth = 0;
    while (cur && depth < 16) {
      if (includedCategoryIds.has(cur)) break;
      const cat = categoryMap.get(cur);
      if (!cat) break;
      includedCategoryIds.add(cur);
      cur = cat.parentCategoryId;
      depth++;
    }
  }
  const categories = deckIds
    ? activeCategories.filter((c) => includedCategoryIds.has(c.id))
    : activeCategories;

  const deckNotes = collection.deckNotes.filter((n) => !n.deletedAt && scopedDeckIds.has(n.deckId));
  const reviewHistory = includeProgress
    ? collection.reviewHistory.filter((h) => !h.deletedAt && scopedDeckIds.has(h.deckId) && cardIdSet.has(h.cardId))
    : [];

  const fsrsParameterSets: FsrsParameterSetEntity[] =
    Array.isArray(collection.fsrsParameterSets) && collection.fsrsParameterSets.length > 0
      ? collection.fsrsParameterSets.map((p) => ({ ...p, parameters: [...p.parameters] }))
      : [createDefaultFsrsParameterSet()];

  // Include scoped hierarchical categorization metadata (preserving manual overrides & stable IDs)
  const reconciledCategorization = reconcileCategorizationMetadata(collection);
  const scopedCatRecords: Record<string, DeckCategorizationRecord> = {};
  for (const deck of scopedDecks) {
    const rec = reconciledCategorization.records[deck.id];
    if (rec) {
      scopedCatRecords[deck.id] = {
        ...rec,
        categoryIds: { ...rec.categoryIds },
      };
    }
  }
  const categorizationMetadata: HierarchicalCategorizationMetadata = {
    schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
    generatedAt: reconciledCategorization.generatedAt,
    records: scopedCatRecords,
  };

  return {
    schemaVersion: RUSHFILE_CURRENT_VERSION,
    categories,
    decks: scopedDecks,
    cards,
    cardImages,
    reviewHistory,
    deckNotes,
    fsrsParameterSets,
    categorizationMetadata,
  };
}

/**
 * Builds a complete, versioned, SHA-256 verified `.rushfile` ZIP archive preserving
 * every RUSH-specific entity, card type (BASIC/CLOZE/MCQ), category hierarchy, rich note,
 * original PDF/DOC/DOCX binary, and card/note image.
 */
export async function buildRushFileArchive(params: {
  collection: RushCollection;
  deckIds: Set<string> | null;
  includeProgress?: boolean;
  readAttachment: (fileName: string) => Promise<BinaryAttachmentRecord | null>;
  iconBytes?: Uint8Array | null;
  exportedAt?: number;
  onProgress?: (state: TransferProgressState) => void;
  signal?: AbortSignal;
}): Promise<{ blobBytes: Uint8Array; manifest: RushFileManifest; payload: RushFilePayload }> {
  const {
    collection,
    deckIds,
    includeProgress = true,
    readAttachment,
    iconBytes = null,
    exportedAt = Date.now(),
    onProgress,
    signal,
  } = params;

  checkAborted(signal);
  emitProgress(onProgress, 'READING', 4, 'Collecting decks, cards, categories, and notes...');
  const payload = selectScopedData(collection, deckIds, includeProgress);
  const zip = new JSZip();

  // Embed exact RUSH export icon inside the archive
  if (iconBytes && iconBytes.byteLength > 0) {
    zip.file(RUSHFILE_ICON_ENTRY, iconBytes, { compression: 'STORE' });
  }

  checkAborted(signal);
  emitProgress(
    onProgress,
    'PROCESSING',
    12,
    `Preparing ${payload.decks.length} deck(s) and ${payload.cards.length} card(s)...`,
  );

  // Collect referenced note attachments and card images (deduplicated by fileName to save storage & RAM)
  const noteAttachmentQueue: string[] = [];
  const seenQueued = new Set<string>();
  for (const note of payload.deckNotes) {
    const doc = decodeNoteDocument(note.contentJson);
    for (const fileName of extractAttachmentFileNames(doc)) {
      if (!seenQueued.has(fileName)) {
        seenQueued.add(fileName);
        noteAttachmentQueue.push(fileName);
      }
    }
  }
  const cardImageQueue = payload.cardImages.filter((img) => {
    if (seenQueued.has(img.fileName)) return false;
    seenQueued.add(img.fileName);
    return true;
  });

  const totalMediaSteps = noteAttachmentQueue.length + cardImageQueue.length;
  let processedMedia = 0;
  const attachmentManifests: RushFileAttachmentManifest[] = [];
  const addedFileNames = new Set<string>();

  for (const fileName of noteAttachmentQueue) {
    checkAborted(signal);
    const archivePath = `${RUSHFILE_MEDIA_PREFIX}${fileName}`;
    const record = await readAttachment(fileName);
    processedMedia++;
    if (record) {
      const digest = await sha256Hex(record.bytes);
      zip.file(archivePath, record.bytes, { compression: 'DEFLATE' });
      addedFileNames.add(fileName);
      attachmentManifests.push({
        fileName,
        archivePath,
        displayName: record.displayName || fileName,
        mimeType: record.mimeType || 'application/octet-stream',
        sizeBytes: record.bytes.byteLength,
        sha256: digest,
        kind: 'NOTE_ATTACHMENT',
      });
    }
    if (totalMediaSteps > 0) {
      const pct = 12 + (processedMedia / totalMediaSteps) * 34;
      emitProgress(
        onProgress,
        'PROCESSING',
        pct,
        `Hashing attachment ${processedMedia}/${totalMediaSteps}...`,
      );
    }
  }

  for (const img of cardImageQueue) {
    checkAborted(signal);
    const archivePath = `${RUSHFILE_CARD_IMAGE_PREFIX}${img.fileName}`;
    const record = await readAttachment(img.fileName);
    processedMedia++;
    if (record) {
      const digest = await sha256Hex(record.bytes);
      zip.file(archivePath, record.bytes, { compression: 'STORE' });
      addedFileNames.add(img.fileName);
      attachmentManifests.push({
        fileName: img.fileName,
        archivePath,
        displayName: record.displayName || img.fileName,
        mimeType: img.mimeType || record.mimeType || 'image/png',
        sizeBytes: record.bytes.byteLength,
        sha256: digest,
        kind: 'CARD_IMAGE',
      });
    }
    if (totalMediaSteps > 0) {
      const pct = 12 + (processedMedia / totalMediaSteps) * 34;
      emitProgress(
        onProgress,
        'PROCESSING',
        pct,
        `Hashing media ${processedMedia}/${totalMediaSteps}...`,
      );
    }
  }

  checkAborted(signal);
  emitProgress(onProgress, 'PROCESSING', 48, 'Encoding and verifying payload SHA-256...');
  const payloadJson = JSON.stringify(payload);
  const payloadSha256 = await sha256Hex(payloadJson);
  zip.file(RUSHFILE_PAYLOAD_ENTRY, payloadJson, { compression: 'DEFLATE' });

  const cardTypeBreakdown = {
    basic: payload.cards.filter((c) => c.cardType === 'BASIC').length,
    cloze: payload.cards.filter((c) => c.cardType === 'CLOZE').length,
    multipleChoice: payload.cards.filter((c) => c.cardType === 'MULTIPLE_CHOICE').length,
  };

  const activeExportedCategories = payload.categories.filter((c) => !c.deletedAt);
  const manifest: RushFileManifest = {
    format: RUSH_NATIVE_FORMAT_ID,
    formatVersion: RUSHFILE_CURRENT_VERSION,
    minReaderVersion: 1,
    appName: 'RUSH',
    appVersion: '2.2.0',
    exportedAt,
    scope: deckIds ? 'SELECTED_DECKS' : 'FULL',
    includeProgress,
    deckCount: payload.decks.length,
    cardCount: payload.cards.length,
    cardTypeBreakdown,
    categoryCount: activeExportedCategories.length,
    categorizedDeckCount: payload.decks.filter(
      (d) =>
        !d.deletedAt &&
        Boolean(d.categoryId || d.programCategoryId || d.courseCategoryId || d.topicCategoryId),
    ).length,
    programCount: activeExportedCategories.filter((c) => normalizeCategoryLevel(c.level) === 'PROGRAM').length,
    courseCount: activeExportedCategories.filter((c) => normalizeCategoryLevel(c.level) === 'COURSE').length,
    topicCount: activeExportedCategories.filter((c) => normalizeCategoryLevel(c.level) === 'TOPIC').length,
    noteCount: payload.deckNotes.length,
    attachmentCount: attachmentManifests.length,
    reviewHistoryCount: payload.reviewHistory.length,
    historyCount: payload.reviewHistory.length,
    parameterSetCount: payload.fsrsParameterSets?.length ?? 0,
    categorizationSchemaVersion:
      payload.categorizationMetadata?.schemaVersion ?? HIERARCHY_METADATA_SCHEMA_VERSION,
    classifiedDeckCount: Object.keys(payload.categorizationMetadata?.records ?? {}).length,
    manualOverrideCount: Object.values(payload.categorizationMetadata?.records ?? {}).filter(
      (r) => r.isManualOverride || r.source === 'MANUAL',
    ).length,
    payloadSha256,
    attachments: attachmentManifests,
  };

  zip.file(RUSHFILE_MANIFEST_ENTRY, JSON.stringify(manifest, null, 2), { compression: 'DEFLATE' });

  checkAborted(signal);
  emitProgress(onProgress, 'EXPORTING', 52, 'Compressing .rush archive...');
  const blobBytes = await zip.generateAsync(
    { type: 'uint8array', compression: 'DEFLATE' },
    (metadata) => {
      if (signal?.aborted) return;
      const pct = 52 + (metadata.percent / 100) * 44;
      emitProgress(
        onProgress,
        'EXPORTING',
        pct,
        metadata.currentFile
          ? `Compressing ${metadata.currentFile}...`
          : `Compressing archive (${Math.round(metadata.percent)}%)...`,
      );
    },
  );
  checkAborted(signal);
  emitProgress(onProgress, 'FINALIZING', 98, 'Finalizing .rush package...');
  emitProgress(onProgress, 'COMPLETED', 100, 'Export complete.');
  return { blobBytes, manifest, payload };
}

/**
 * Strictly validates and inspects a `.rushfile` archive, verifying ZIP integrity,
 * format identifier, version compatibility, payload SHA-256 digest, attachment SHA-256
 * digests, and required entity structure.
 */
export async function inspectRushFileArchive(
  data: Uint8Array | ArrayBuffer,
  options?: TransferProgressOptions,
): Promise<RushFileInspectResult> {
  const onProgress = options?.onProgress;
  const signal = options?.signal;
  checkAborted(signal);
  emitProgress(onProgress, 'READING', 8, 'Reading file...');

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new RushFileError(
      'CORRUPTED_ARCHIVE',
      'This file is not a valid .rush archive or it is corrupted/incomplete.',
    );
  }

  checkAborted(signal);
  emitProgress(onProgress, 'READING', 18, 'Validating data...');
  const manifestEntry = zip.file(RUSHFILE_MANIFEST_ENTRY);
  if (!manifestEntry) {
    throw new RushFileError(
      'MISSING_MANIFEST',
      'Missing manifest.json inside the .rush archive. The file may be incomplete or from an unsupported format.',
    );
  }

  let manifest: RushFileManifest;
  try {
    const raw = await manifestEntry.async('text');
    manifest = JSON.parse(raw) as RushFileManifest;
  } catch {
    throw new RushFileError(
      'INVALID_MANIFEST',
      'Could not parse manifest.json. The .rush metadata is corrupted.',
    );
  }

  if (!manifest.format || !SUPPORTED_RUSH_ARCHIVE_FORMATS.has(manifest.format)) {
    throw new RushFileError(
      'UNSUPPORTED_FORMAT',
      `Unsupported archive format "${String(manifest.format ?? 'unknown')}". Expected "${RUSH_NATIVE_FORMAT_ID}".`,
    );
  }

  if (
    typeof manifest.formatVersion !== 'number' ||
    !Number.isInteger(manifest.formatVersion) ||
    manifest.formatVersion < 1 ||
    (typeof manifest.minReaderVersion === 'number' &&
      manifest.minReaderVersion > RUSHFILE_MAX_SUPPORTED_READ_VERSION) ||
    manifest.formatVersion > RUSHFILE_MAX_SUPPORTED_READ_VERSION
  ) {
    throw new RushFileError(
      'INCOMPATIBLE_VERSION',
      `Incompatible .rush version (v${manifest.formatVersion}). This version of RUSH supports v1–v${RUSHFILE_MAX_SUPPORTED_READ_VERSION}.`,
    );
  }

  const payloadEntry = zip.file(RUSHFILE_PAYLOAD_ENTRY);
  if (!payloadEntry) {
    throw new RushFileError(
      'MISSING_PAYLOAD',
      'Missing payload.json inside the .rush archive. The backup appears truncated.',
    );
  }

  checkAborted(signal);
  emitProgress(onProgress, 'PROCESSING', 32, 'Extracting and verifying payload.json...');
  const payloadRaw = await payloadEntry.async('text');
  const computedPayloadSha = await sha256Hex(payloadRaw);
  if (manifest.payloadSha256 && computedPayloadSha !== manifest.payloadSha256) {
    throw new RushFileError(
      'CHECKSUM_MISMATCH',
      'Integrity check failed: payload.json checksum does not match manifest.json. The file may be corrupted or modified.',
    );
  }

  emitProgress(onProgress, 'PROCESSING', 50, 'Parsing decks, cards, and categories...');
  let payload: RushFilePayload;
  try {
    payload = JSON.parse(payloadRaw) as RushFilePayload;
  } catch {
    throw new RushFileError(
      'INVALID_PAYLOAD',
      'Could not parse payload.json. The deck data inside this .rush archive is corrupted.',
    );
  }

  if (
    !payload ||
    !Array.isArray(payload.decks) ||
    !Array.isArray(payload.cards)
  ) {
    throw new RushFileError(
      'INVALID_PAYLOAD',
      'Invalid .rush schema: missing required decks or cards arrays.',
    );
  }
  if (!Array.isArray(payload.categories)) {
    payload.categories = [];
  }
  if (!Array.isArray(payload.deckNotes)) {
    payload.deckNotes = [];
  }

  // Validate and extract every attachment listed in the manifest
  const attachments = new Map<string, BinaryAttachmentRecord>();
  const warnings: string[] = [];
  const list = Array.isArray(manifest.attachments) ? manifest.attachments : [];

  for (let i = 0; i < list.length; i++) {
    checkAborted(signal);
    const meta = list[i];
    const entry = zip.file(meta.archivePath);
    if (!entry) {
      throw new RushFileError(
        'MISSING_ATTACHMENT',
        `Archive is incomplete: missing embedded attachment "${meta.displayName || meta.fileName}".`,
      );
    }
    const bytes = await entry.async('uint8array');
    const actualSha = await sha256Hex(bytes);
    if (meta.sha256 && actualSha !== meta.sha256) {
      throw new RushFileError(
        'CHECKSUM_MISMATCH',
        `Integrity check failed for attachment "${meta.displayName || meta.fileName}".`,
      );
    }
    attachments.set(meta.fileName, {
      fileName: meta.fileName,
      displayName: meta.displayName || meta.fileName,
      mimeType: meta.mimeType || guessMimeFromName(meta.fileName),
      bytes,
    });
    const pct = 50 + ((i + 1) / list.length) * 44;
    emitProgress(
      onProgress,
      'PROCESSING',
      pct,
      `Verified attachment ${i + 1}/${list.length}...`,
    );
  }

  emitProgress(onProgress, 'FINALIZING', 96, 'Finalizing archive inspection...');
  if (manifest.deckCount !== payload.decks.length) {
    warnings.push(`Manifest lists ${manifest.deckCount} deck(s) but payload contains ${payload.decks.length}.`);
  }
  if (manifest.cardCount !== payload.cards.length) {
    warnings.push(`Manifest lists ${manifest.cardCount} card(s) but payload contains ${payload.cards.length}.`);
  }

  const normalizedCategories = payload.categories.map((cat) =>
    cat.level !== undefined ? { ...cat, level: normalizeCategoryLevel(cat.level) } : cat,
  );

  const normalizedReviewHistory = Array.isArray(payload.reviewHistory)
    ? payload.reviewHistory.map((h) =>
        h && typeof h.reviewType === 'string'
          ? { ...h, reviewType: normalizeReviewType(h.reviewType) }
          : h,
      )
    : [];
  const normalizedManifest: RushFileManifest = {
    ...manifest,
    reviewHistoryCount:
      typeof manifest.reviewHistoryCount === 'number'
        ? manifest.reviewHistoryCount
        : typeof manifest.historyCount === 'number'
          ? manifest.historyCount
          : normalizedReviewHistory.length,
  };

  let normalizedCategorizationMetadata: HierarchicalCategorizationMetadata | undefined;
  if (
    payload.categorizationMetadata &&
    typeof payload.categorizationMetadata === 'object' &&
    payload.categorizationMetadata.records &&
    typeof payload.categorizationMetadata.records === 'object'
  ) {
    const cleanRecords: Record<string, DeckCategorizationRecord> = {};
    for (const [key, rawRec] of Object.entries(payload.categorizationMetadata.records)) {
      if (!rawRec || typeof rawRec !== 'object') continue;
      const deckId = typeof rawRec.deckId === 'string' && rawRec.deckId ? rawRec.deckId : key;
      cleanRecords[deckId] = {
        ...rawRec,
        deckId,
        assignedLevel: normalizeHierarchyLevel(rawRec.assignedLevel),
        parentDeckId: rawRec.parentDeckId ?? null,
        source:
          rawRec.source === 'MANUAL' || rawRec.source === 'CONFIRMED' ? rawRec.source : 'AUTO',
        isManualOverride: Boolean(rawRec.isManualOverride || rawRec.source === 'MANUAL'),
        confidence: typeof rawRec.confidence === 'number' ? rawRec.confidence : 0.8,
        reason: typeof rawRec.reason === 'string' ? rawRec.reason : '',
        program: rawRec.program ?? null,
        course: rawRec.course ?? null,
        majorTopic: rawRec.majorTopic ?? null,
        subtopic: rawRec.subtopic ?? null,
        specificLearningArea: rawRec.specificLearningArea ?? null,
        categoryIds: {
          categoryId: rawRec.categoryIds?.categoryId ?? null,
          programCategoryId: rawRec.categoryIds?.programCategoryId ?? null,
          courseCategoryId: rawRec.categoryIds?.courseCategoryId ?? null,
          topicCategoryId: rawRec.categoryIds?.topicCategoryId ?? null,
        },
        updatedAt: typeof rawRec.updatedAt === 'number' ? rawRec.updatedAt : Date.now(),
      };
    }
    normalizedCategorizationMetadata = {
      schemaVersion:
        typeof payload.categorizationMetadata.schemaVersion === 'number'
          ? payload.categorizationMetadata.schemaVersion
          : HIERARCHY_METADATA_SCHEMA_VERSION,
      generatedAt:
        typeof payload.categorizationMetadata.generatedAt === 'number'
          ? payload.categorizationMetadata.generatedAt
          : Date.now(),
      records: cleanRecords,
    };
  }

  emitProgress(onProgress, 'COMPLETED', 100, 'Archive verified.');
  return {
    manifest: normalizedManifest,
    payload: {
      ...payload,
      categories: normalizedCategories,
      cardImages: Array.isArray(payload.cardImages) ? payload.cardImages : [],
      reviewHistory: normalizedReviewHistory,
      fsrsParameterSets: Array.isArray(payload.fsrsParameterSets) ? payload.fsrsParameterSets : [],
      ...(normalizedCategorizationMetadata
        ? { categorizationMetadata: normalizedCategorizationMetadata }
        : {}),
    },
    attachments,
    warnings,
  };
}

/**
 * Builds an Anki-interoperable `.apkg` archive preserving APKG compatibility
 * while automatically embedding RUSH categorization metadata, deck notes,
 * note media, and the exact RUSH APKG icon asset.
 */
export async function buildApkgArchive(params: {
  collection: RushCollection;
  deckIds: Set<string> | null;
  includeProgress: boolean;
  readAttachment: (fileName: string) => Promise<BinaryAttachmentRecord | null>;
  iconBytes?: Uint8Array | null;
  exportedAt?: number;
  onProgress?: (state: TransferProgressState) => void;
  signal?: AbortSignal;
}): Promise<{ blobBytes: Uint8Array; payload: RushFilePayload }> {
  const {
    collection,
    deckIds,
    includeProgress,
    readAttachment,
    iconBytes = null,
    exportedAt = Date.now(),
    onProgress,
    signal,
  } = params;

  checkAborted(signal);
  emitProgress(onProgress, 'READING', 6, 'Collecting decks and cards for .apkg...');
  const payload = selectScopedData(collection, deckIds, includeProgress);
  const zip = new JSZip();

  if (iconBytes && iconBytes.byteLength > 0) {
    zip.file(RUSHFILE_ICON_ENTRY, iconBytes, { compression: 'STORE' });
  }

  // Standard APKG collection marker + portable deck/card snapshot
  const ankiMediaMap: Record<string, string> = {};
  let mediaIndex = 0;

  const totalImages = payload.cardImages.length;
  for (let i = 0; i < totalImages; i++) {
    checkAborted(signal);
    const img = payload.cardImages[i];
    const rec = await readAttachment(img.fileName);
    if (rec) {
      const key = String(mediaIndex++);
      ankiMediaMap[key] = img.fileName;
      zip.file(key, rec.bytes, { compression: 'STORE' });
    }
    emitProgress(
      onProgress,
      'PROCESSING',
      10 + ((i + 1) / totalImages) * 25,
      `Packaging image ${i + 1}/${totalImages}...`,
    );
  }

  checkAborted(signal);
  emitProgress(onProgress, 'PROCESSING', 38, 'Writing collection and RUSH metadata...');
  // Embed portable Anki-style collection payload
  zip.file(
    'collection.anki2.json',
    JSON.stringify({
      format: 'ANKI_APKG_COMPAT',
      exportedAt,
      includeProgress,
      decks: payload.decks,
      cards: payload.cards,
      reviewHistory: payload.reviewHistory,
      cardImages: payload.cardImages,
      fsrsParameterSets: payload.fsrsParameterSets ?? [],
    }),
    { compression: 'DEFLATE' },
  );
  zip.file('media', JSON.stringify(ankiMediaMap), { compression: 'DEFLATE' });

  // Automatic RUSH categorization metadata (mirrors ApkgPackageManager)
  zip.file(
    APKG_RUSH_CATEGORIES_ENTRY,
    JSON.stringify({
      version: 2,
      categories: payload.categories,
      deckAssignments: Object.fromEntries(
        payload.decks.filter((d) => d.categoryId).map((d) => [d.id, d.categoryId]),
      ),
      programAssignments: Object.fromEntries(
        payload.decks.filter((d) => d.programCategoryId).map((d) => [d.id, d.programCategoryId]),
      ),
      courseAssignments: Object.fromEntries(
        payload.decks.filter((d) => d.courseCategoryId).map((d) => [d.id, d.courseCategoryId]),
      ),
      topicAssignments: Object.fromEntries(
        payload.decks.filter((d) => d.topicCategoryId).map((d) => [d.id, d.topicCategoryId]),
      ),
      cardAssignments: Object.fromEntries(
        payload.cards.filter((c) => c.categoryId).map((c) => [c.id, c.categoryId]),
      ),
    }),
    { compression: 'DEFLATE' },
  );

  // Automatic deck-scoped notes + note media
  zip.file(
    APKG_RUSH_NOTES_ENTRY,
    JSON.stringify({
      version: 1,
      deckNotes: payload.deckNotes,
    }),
    { compression: 'DEFLATE' },
  );

  const noteFiles: string[] = [];
  const addedMedia = new Set<string>();
  for (const note of payload.deckNotes) {
    const doc = decodeNoteDocument(note.contentJson);
    for (const fileName of extractAttachmentFileNames(doc)) {
      if (!addedMedia.has(fileName)) {
        addedMedia.add(fileName);
        noteFiles.push(fileName);
      }
    }
  }
  for (let i = 0; i < noteFiles.length; i++) {
    checkAborted(signal);
    const fileName = noteFiles[i];
    const rec = await readAttachment(fileName);
    if (rec) {
      zip.file(`${APKG_RUSH_NOTES_MEDIA_PREFIX}${fileName}`, rec.bytes, { compression: 'DEFLATE' });
    }
    emitProgress(
      onProgress,
      'PROCESSING',
      40 + ((i + 1) / noteFiles.length) * 14,
      `Packaging note attachment ${i + 1}/${noteFiles.length}...`,
    );
  }

  checkAborted(signal);
  emitProgress(onProgress, 'EXPORTING', 55, 'Compressing .apkg archive...');
  const blobBytes = await zip.generateAsync(
    { type: 'uint8array', compression: 'DEFLATE' },
    (metadata) => {
      if (signal?.aborted) return;
      const pct = 55 + (metadata.percent / 100) * 41;
      emitProgress(
        onProgress,
        'EXPORTING',
        pct,
        `Compressing .apkg (${Math.round(metadata.percent)}%)...`,
      );
    },
  );
  checkAborted(signal);
  emitProgress(onProgress, 'FINALIZING', 98, 'Finalizing .apkg package...');
  emitProgress(onProgress, 'COMPLETED', 100, 'Export complete.');
  return { blobBytes, payload };
}

export async function inspectApkgArchive(
  data: Uint8Array | ArrayBuffer,
  options?: TransferProgressOptions,
): Promise<ApkgInspectResult> {
  const onProgress = options?.onProgress;
  const signal = options?.signal;
  checkAborted(signal);
  emitProgress(onProgress, 'READING', 10, 'Opening .apkg archive...');
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new RushFileError(
      'CORRUPTED_ARCHIVE',
      'This file is not a valid .apkg package or it is corrupted.',
    );
  }

  checkAborted(signal);
  emitProgress(onProgress, 'PROCESSING', 25, 'Reading collection metadata...');
  const compatEntry = zip.file('collection.anki2.json');
  const warnings: string[] = [];
  if (!compatEntry) {
    if (zip.file('collection.anki2') || zip.file('collection.anki21b') || zip.file('collection.anki21')) {
      throw new RushFileError(
        'UNSUPPORTED_FORMAT',
        'SQLite-based Anki .apkg files require the native Android RUSH app. This web preview imports RUSH-exported .apkg and .rushfile archives.',
      );
    }
    throw new RushFileError('MISSING_PAYLOAD', 'No Anki collection data found inside this .apkg archive.');
  }

  let base: {
    includeProgress?: boolean;
    decks?: DeckEntity[];
    cards?: CardEntity[];
    reviewHistory?: ReviewHistoryEntity[];
    cardImages?: CardImageEntity[];
    fsrsParameterSets?: FsrsParameterSetEntity[];
  };
  try {
    base = JSON.parse(await compatEntry.async('text'));
  } catch {
    throw new RushFileError('INVALID_PAYLOAD', 'Could not read Anki collection metadata from .apkg.');
  }

  let categories: CategoryEntity[] = [];
  let apkgDeckAssignments: Record<string, string> = {};
  let apkgProgramAssignments: Record<string, string> = {};
  let apkgCourseAssignments: Record<string, string> = {};
  let apkgTopicAssignments: Record<string, string> = {};
  const catEntry = zip.file(APKG_RUSH_CATEGORIES_ENTRY);
  const hasCategorizationMetadata = Boolean(catEntry);
  if (catEntry) {
    try {
      const catJson = JSON.parse(await catEntry.async('text')) as {
        categories?: CategoryEntity[];
        deckAssignments?: Record<string, string>;
        programAssignments?: Record<string, string>;
        courseAssignments?: Record<string, string>;
        topicAssignments?: Record<string, string>;
      };
      categories = Array.isArray(catJson.categories) ? catJson.categories : [];
      apkgDeckAssignments = catJson.deckAssignments ?? {};
      apkgProgramAssignments = catJson.programAssignments ?? {};
      apkgCourseAssignments = catJson.courseAssignments ?? {};
      apkgTopicAssignments = catJson.topicAssignments ?? {};
    } catch {
      warnings.push('Could not read embedded RUSH categorization metadata.');
    }
  }

  let deckNotes: DeckNoteEntity[] = [];
  const notesEntry = zip.file(APKG_RUSH_NOTES_ENTRY);
  const hasNotesMetadata = Boolean(notesEntry);
  if (notesEntry) {
    try {
      const notesJson = JSON.parse(await notesEntry.async('text')) as { deckNotes?: DeckNoteEntity[] };
      deckNotes = Array.isArray(notesJson.deckNotes) ? notesJson.deckNotes : [];
    } catch {
      warnings.push('Could not read embedded RUSH deck notes.');
    }
  }

  const attachments = new Map<string, BinaryAttachmentRecord>();
  const mediaKeys = Object.keys(zip.files).filter((k) => k.startsWith(APKG_RUSH_NOTES_MEDIA_PREFIX));
  for (let i = 0; i < mediaKeys.length; i++) {
    checkAborted(signal);
    const key = mediaKeys[i];
    const entry = zip.file(key);
    if (!entry || entry.dir) continue;
    const fileName = key.slice(APKG_RUSH_NOTES_MEDIA_PREFIX.length);
    const bytes = await entry.async('uint8array');
    attachments.set(fileName, {
      fileName,
      displayName: fileName,
      mimeType: guessMimeFromName(fileName),
      bytes,
    });
    emitProgress(
      onProgress,
      'PROCESSING',
      55 + ((i + 1) / mediaKeys.length) * 20,
      `Extracting note media ${i + 1}/${mediaKeys.length}...`,
    );
  }

  const mediaEntry = zip.file('media');
  if (mediaEntry) {
    try {
      const mediaMap = JSON.parse(await mediaEntry.async('text')) as Record<string, string>;
      const entries = Object.entries(mediaMap);
      for (let i = 0; i < entries.length; i++) {
        checkAborted(signal);
        const [idxKey, fileName] = entries[i];
        const entry = zip.file(idxKey);
        if (!entry) continue;
        const bytes = await entry.async('uint8array');
        attachments.set(fileName, {
          fileName,
          displayName: fileName,
          mimeType: guessMimeFromName(fileName),
          bytes,
        });
        emitProgress(
          onProgress,
          'PROCESSING',
          75 + ((i + 1) / entries.length) * 20,
          `Extracting card media ${i + 1}/${entries.length}...`,
        );
      }
    } catch {
      warnings.push('Could not read media manifest from .apkg.');
    }
  }

  emitProgress(onProgress, 'FINALIZING', 96, 'Finalizing .apkg inspection...');
  const rawDecks = Array.isArray(base.decks) ? base.decks : [];
  const decks = rawDecks.map((d) => ({
    ...d,
    categoryId: d.categoryId ?? apkgDeckAssignments[d.id] ?? null,
    programCategoryId: d.programCategoryId ?? apkgProgramAssignments[d.id] ?? null,
    courseCategoryId: d.courseCategoryId ?? apkgCourseAssignments[d.id] ?? null,
    topicCategoryId: d.topicCategoryId ?? apkgTopicAssignments[d.id] ?? null,
  }));
  const cards = Array.isArray(base.cards) ? base.cards : [];
  const reviewHistory = Array.isArray(base.reviewHistory) ? base.reviewHistory : [];
  const cardImages = Array.isArray(base.cardImages) ? base.cardImages : [];
  const fsrsParameterSets = Array.isArray(base.fsrsParameterSets) ? base.fsrsParameterSets : [];

  emitProgress(onProgress, 'COMPLETED', 100, 'Package ready.');
  return {
    format: 'APKG',
    deckCount: decks.length,
    cardCount: cards.length,
    noteCount: deckNotes.length,
    categoryCount: categories.length,
    hasCategorizationMetadata,
    hasNotesMetadata,
    hasProgress: Boolean(base.includeProgress || reviewHistory.length > 0),
    payload: {
      schemaVersion: 1,
      categories,
      decks,
      cards,
      cardImages,
      reviewHistory,
      deckNotes,
      fsrsParameterSets,
    },
    attachments,
    warnings,
  };
}

function guessMimeFromName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}

/**
 * Pure collection merger for restoring `.rushfile` or `.apkg` payloads with
 * duplicate strategies, case-insensitive category matching, and note hash deduplication.
 */
export async function applyImportPayloadToCollection(params: {
  existing: RushCollection;
  payload: RushFilePayload;
  strategy: DuplicateStrategy;
  includeCategorization: boolean;
  attachmentCount: number;
  onProgress?: (state: TransferProgressState) => void;
  signal?: AbortSignal;
}): Promise<{ nextCollection: RushCollection; summary: ImportSummary }> {
  const { existing, payload, strategy, includeCategorization, attachmentCount, onProgress, signal } = params;
  checkAborted(signal);
  emitProgress(onProgress, 'IMPORTING', 5, 'Saving categories...');

  const categories = [...existing.categories];
  const decks = [...existing.decks];
  const cards = [...existing.cards];
  const cardImages = [...existing.cardImages];
  const deckNotes = [...existing.deckNotes];
  const reviewHistory = existing.reviewHistory.map((h) =>
    typeof h.reviewType === 'string' ? { ...h, reviewType: normalizeReviewType(h.reviewType) } : h,
  );
  const categoryIndexById = new Map<string, number>();
  for (let i = 0; i < categories.length; i++) categoryIndexById.set(categories[i].id, i);
  const deckIndexById = new Map<string, number>();
  for (let i = 0; i < decks.length; i++) deckIndexById.set(decks[i].id, i);

  const summary: ImportSummary = {
    decksAdded: 0,
    decksSkipped: 0,
    decksMerged: 0,
    cardsAdded: 0,
    cardsSkipped: 0,
    categoriesAdded: 0,
    notesAdded: 0,
    notesSkipped: 0,
    attachmentsRestored: attachmentCount,
    historyRestored: 0,
  };

  // Map imported category IDs with topological parent-first resolution, preserving Program/Course/Topic level & avoiding duplicates
  const categoryIdMap = new Map<string, string>();
  if (includeCategorization) {
    const activeIncomingCats = payload.categories.filter((c) => !c.deletedAt);
    const incomingCatById = new Map(activeIncomingCats.map((c) => [c.id, c]));
    const referencedCatIds = new Set<string>();
    const markWithAncestors = (catId: string | null | undefined) => {
      let cur = catId;
      const visited = new Set<string>();
      while (cur && !visited.has(cur)) {
        visited.add(cur);
        referencedCatIds.add(cur);
        cur = incomingCatById.get(cur)?.parentCategoryId ?? null;
      }
    };
    for (const d of payload.decks) {
      if (!d.deletedAt) {
        markWithAncestors(d.categoryId);
        markWithAncestors(d.programCategoryId);
        markWithAncestors(d.courseCategoryId);
        markWithAncestors(d.topicCategoryId);
      }
    }
    for (const c of payload.cards) {
      if (!c.deletedAt) markWithAncestors(c.categoryId);
    }

    const byId = new Map(categories.map((c) => [c.id, c]));
    const activeByParentLevelAndName = new Map<string, CategoryEntity>();
    const activeByParentAndNameFallback = new Map<string, CategoryEntity>();
    const makeLevelKey = (
      parentId: string | null | undefined,
      level: CategoryLevel,
      name: string,
    ) => `${parentId ?? ''}::${level}::${name.trim().toLowerCase()}`;
    const makeNameKey = (parentId: string | null | undefined, name: string) =>
      `${parentId ?? ''}::${name.trim().toLowerCase()}`;

    const indexActiveCategory = (c: CategoryEntity) => {
      const lvl = normalizeCategoryLevel(c.level);
      activeByParentLevelAndName.set(makeLevelKey(c.parentCategoryId, lvl, c.name), c);
      activeByParentAndNameFallback.set(makeNameKey(c.parentCategoryId, c.name), c);
    };
    for (const c of categories) {
      if (!c.deletedAt) indexActiveCategory(c);
    }

    // Topological sort (parents before children, cycle-safe)
    const orderedCats: CategoryEntity[] = [];
    const remaining = new Map(activeIncomingCats.map((c) => [c.id, c]));
    while (remaining.size > 0) {
      const ready: CategoryEntity[] = [];
      for (const c of remaining.values()) {
        if (!c.parentCategoryId || !remaining.has(c.parentCategoryId)) {
          ready.push(c);
        }
      }
      if (ready.length === 0) {
        orderedCats.push(...remaining.values());
        remaining.clear();
      } else {
        orderedCats.push(...ready);
        for (const c of ready) remaining.delete(c.id);
      }
    }

    for (let catIdx = 0; catIdx < orderedCats.length; catIdx++) {
      const cat = orderedCats[catIdx];
      if (catIdx > 0 && catIdx % 500 === 0) {
        checkAborted(signal);
        emitProgress(
          onProgress,
          'IMPORTING',
          5 + (catIdx / orderedCats.length) * 12,
          `Saving categories (${catIdx}/${orderedCats.length})...`,
        );
        await yieldToMainThread();
      }
      const cleanName = cat.name.trim();
      if (!cleanName) continue;
      const incomingLevel = normalizeCategoryLevel(cat.level);
      const resolvedParentId = cat.parentCategoryId
        ? categoryIdMap.get(cat.parentCategoryId) ??
          (byId.get(cat.parentCategoryId) && !byId.get(cat.parentCategoryId)!.deletedAt
            ? cat.parentCategoryId
            : null)
        : null;
      const levelKey = makeLevelKey(resolvedParentId, incomingLevel, cleanName);
      const nameKey = makeNameKey(resolvedParentId, cleanName);

      const existingById = byId.get(cat.id);
      if (existingById && !existingById.deletedAt) {
        categoryIdMap.set(cat.id, existingById.id);
        const existingLevel = normalizeCategoryLevel(existingById.level);
        const upgradedLevel: CategoryLevel =
          cat.level !== undefined
            ? incomingLevel
            : existingLevel;
        if (cat.updatedAt > existingById.updatedAt || (existingById.level === undefined && cat.level !== undefined)) {
          const idx = categoryIndexById.get(existingById.id) ?? -1;
          if (idx >= 0) {
            const updated: CategoryEntity = {
              ...existingById,
              name: cleanName,
              parentCategoryId: resolvedParentId,
              level: upgradedLevel,
              description: cat.description || existingById.description,
              colorHex: cat.colorHex || existingById.colorHex,
              sortOrder: cat.sortOrder ?? existingById.sortOrder,
              isPinned: Boolean(existingById.isPinned || cat.isPinned),
              updatedAt: Math.max(cat.updatedAt, existingById.updatedAt),
            };
            activeByParentLevelAndName.delete(
              makeLevelKey(existingById.parentCategoryId, existingLevel, existingById.name),
            );
            activeByParentAndNameFallback.delete(
              makeNameKey(existingById.parentCategoryId, existingById.name),
            );
            categories[idx] = updated;
            byId.set(updated.id, updated);
            indexActiveCategory(updated);
          }
        } else if (cat.isPinned && !existingById.isPinned) {
          const idx = categoryIndexById.get(existingById.id) ?? -1;
          if (idx >= 0) {
            const pinnedCat: CategoryEntity = { ...existingById, isPinned: true };
            categories[idx] = pinnedCat;
            byId.set(pinnedCat.id, pinnedCat);
            indexActiveCategory(pinnedCat);
          }
        }
        continue;
      }

      // Match exact (parent, level, name), or match legacy/untyped category under same (parent, name)
      const exactMatch = activeByParentLevelAndName.get(levelKey);
      const untypedFallbackMatch = (() => {
        const candidate = activeByParentAndNameFallback.get(nameKey);
        if (!candidate) return undefined;
        const candLevel = normalizeCategoryLevel(candidate.level);
        if (cat.level === undefined || candLevel === 'GENERAL' || incomingLevel === 'GENERAL') {
          return candidate;
        }
        return undefined;
      })();
      const existingByName = exactMatch ?? untypedFallbackMatch;

      if (existingByName) {
        const needsLevelUpgrade =
          cat.level !== undefined &&
          normalizeCategoryLevel(existingByName.level) === 'GENERAL' &&
          incomingLevel !== 'GENERAL';
        const needsPinUpgrade = Boolean(cat.isPinned) && !existingByName.isPinned;
        if (needsLevelUpgrade || needsPinUpgrade) {
          const idx = categoryIndexById.get(existingByName.id) ?? -1;
          if (idx >= 0) {
            const upgraded: CategoryEntity = {
              ...existingByName,
              level: needsLevelUpgrade ? incomingLevel : existingByName.level,
              isPinned: Boolean(existingByName.isPinned || cat.isPinned),
            };
            if (needsLevelUpgrade) {
              activeByParentLevelAndName.delete(
                makeLevelKey(existingByName.parentCategoryId, 'GENERAL', existingByName.name),
              );
            }
            categories[idx] = upgraded;
            byId.set(upgraded.id, upgraded);
            indexActiveCategory(upgraded);
          }
        }
        categoryIdMap.set(cat.id, existingByName.id);
        continue;
      }

      if (existingById && existingById.deletedAt) {
        if (referencedCatIds.has(cat.id) || cat.updatedAt > existingById.updatedAt) {
          const idx = categoryIndexById.get(existingById.id) ?? -1;
          const restored: CategoryEntity = {
            ...existingById,
            name: cleanName,
            parentCategoryId: resolvedParentId,
            level: cat.level !== undefined ? incomingLevel : normalizeCategoryLevel(existingById.level),
            description: cat.description || existingById.description,
            colorHex: cat.colorHex || existingById.colorHex,
            sortOrder: cat.sortOrder ?? existingById.sortOrder,
            isPinned: Boolean(cat.isPinned),
            updatedAt: Math.max(cat.updatedAt, Date.now()),
            deletedAt: null,
          };
          if (idx >= 0) {
            categories[idx] = restored;
          } else {
            categoryIndexById.set(restored.id, categories.length);
            categories.push(restored);
          }
          byId.set(restored.id, restored);
          indexActiveCategory(restored);
          categoryIdMap.set(cat.id, restored.id);
          summary.categoriesAdded++;
        } else {
          categoryIdMap.set(cat.id, existingById.id);
        }
        continue;
      }

      const nextCat: CategoryEntity = {
        ...cat,
        name: cleanName,
        parentCategoryId: resolvedParentId,
        level: cat.level !== undefined ? incomingLevel : 'GENERAL',
        isPinned: Boolean(cat.isPinned),
        deletedAt: null,
      };
      categoryIndexById.set(nextCat.id, categories.length);
      categories.push(nextCat);
      byId.set(nextCat.id, nextCat);
      indexActiveCategory(nextCat);
      categoryIdMap.set(cat.id, nextCat.id);
      summary.categoriesAdded++;
    }
  }

  // Topologically order incoming decks so parent decks precede subdecks (cycle-safe)
  const activeIncomingDecks = payload.decks.filter((d) => !d.deletedAt);
  const orderedIncomingDecks: DeckEntity[] = [];
  const remainingDecks = new Map(activeIncomingDecks.map((d) => [d.id, d]));
  while (remainingDecks.size > 0) {
    const ready: DeckEntity[] = [];
    for (const d of remainingDecks.values()) {
      if (!d.parentDeckId || !remainingDecks.has(d.parentDeckId)) {
        ready.push(d);
      }
    }
    if (ready.length === 0) {
      orderedIncomingDecks.push(...remainingDecks.values());
      remainingDecks.clear();
    } else {
      orderedIncomingDecks.push(...ready);
      for (const d of ready) remainingDecks.delete(d.id);
    }
  }

  // Build active category lookup for inferring any missing Program/Course/Topic tiers from categoryId chains
  const resolvedCategoryById = new Map(
    categories.filter((c) => !c.deletedAt).map((c) => [c.id, c]),
  );

  // Merge decks
  const deckIdMap = new Map<string, string>();
  const activeDecksById = new Map(decks.filter((d) => !d.deletedAt).map((d) => [d.id, d]));
  const makeDeckTitleKey = (parentId: string | null | undefined, title: string) =>
    `${parentId ?? ''}::${title.trim().toLowerCase()}`;
  const activeDecksByParentAndTitle = new Map(
    decks.filter((d) => !d.deletedAt).map((d) => [makeDeckTitleKey(d.parentDeckId, d.title), d]),
  );

  checkAborted(signal);
  emitProgress(onProgress, 'IMPORTING', 18, `Processing decks (0/${orderedIncomingDecks.length})...`);
  for (let dIdx = 0; dIdx < orderedIncomingDecks.length; dIdx++) {
    if (dIdx > 0 && dIdx % 100 === 0) {
      checkAborted(signal);
      emitProgress(
        onProgress,
        'IMPORTING',
        18 + (dIdx / orderedIncomingDecks.length) * 14,
        `Processing decks (${dIdx}/${orderedIncomingDecks.length})...`,
      );
      await yieldToMainThread();
    }
    const incomingDeck = orderedIncomingDecks[dIdx];
    const resolvedParentId = incomingDeck.parentDeckId
      ? deckIdMap.get(incomingDeck.parentDeckId) ??
        (activeDecksById.has(incomingDeck.parentDeckId) ? incomingDeck.parentDeckId : null)
      : null;

    const rawMappedCatId =
      includeCategorization && incomingDeck.categoryId
        ? categoryIdMap.get(incomingDeck.categoryId) ?? null
        : null;
    const rawMappedProgramId =
      includeCategorization && incomingDeck.programCategoryId
        ? categoryIdMap.get(incomingDeck.programCategoryId) ?? null
        : null;
    const rawMappedCourseId =
      includeCategorization && incomingDeck.courseCategoryId
        ? categoryIdMap.get(incomingDeck.courseCategoryId) ?? null
        : null;
    const rawMappedTopicId =
      includeCategorization && incomingDeck.topicCategoryId
        ? categoryIdMap.get(incomingDeck.topicCategoryId) ?? null
        : null;

    const inferredFromChain = includeCategorization
      ? resolveDeckCategorizationIds(
          {
            categoryId: rawMappedCatId,
            programCategoryId: rawMappedProgramId,
            courseCategoryId: rawMappedCourseId,
            topicCategoryId: rawMappedTopicId,
          },
          resolvedCategoryById,
        )
      : {
          categoryId: null,
          programCategoryId: null,
          courseCategoryId: null,
          topicCategoryId: null,
        };

    const mappedProgramId = rawMappedProgramId ?? inferredFromChain.programCategoryId;
    const mappedCourseId = rawMappedCourseId ?? inferredFromChain.courseCategoryId;
    const mappedTopicId = rawMappedTopicId ?? inferredFromChain.topicCategoryId;
    const mappedCatId =
      rawMappedCatId ?? mappedTopicId ?? mappedCourseId ?? mappedProgramId ?? null;

    const dup =
      activeDecksById.get(incomingDeck.id) ??
      activeDecksByParentAndTitle.get(makeDeckTitleKey(resolvedParentId, incomingDeck.title));

    if (dup && strategy === 'SKIP') {
      if (includeCategorization) {
        const nextCatId = dup.categoryId ?? mappedCatId;
        const nextProgId = dup.programCategoryId ?? mappedProgramId;
        const nextCourseId = dup.courseCategoryId ?? mappedCourseId;
        const nextTopicId = dup.topicCategoryId ?? mappedTopicId;
        const nextPinned = Boolean(dup.isPinned || incomingDeck.isPinned);
        if (
          nextCatId !== dup.categoryId ||
          nextProgId !== dup.programCategoryId ||
          nextCourseId !== dup.courseCategoryId ||
          nextTopicId !== dup.topicCategoryId ||
          nextPinned !== Boolean(dup.isPinned)
        ) {
          const idx = deckIndexById.get(dup.id) ?? -1;
          if (idx >= 0) {
            const updatedDup: DeckEntity = {
              ...dup,
              categoryId: nextCatId,
              programCategoryId: nextProgId,
              courseCategoryId: nextCourseId,
              topicCategoryId: nextTopicId,
              isPinned: nextPinned,
            };
            decks[idx] = updatedDup;
            activeDecksById.set(updatedDup.id, updatedDup);
          }
        }
      }
      deckIdMap.set(incomingDeck.id, dup.id);
      summary.decksSkipped++;
      continue;
    }

    if (dup && strategy === 'MERGE') {
      deckIdMap.set(incomingDeck.id, dup.id);
      const idx = deckIndexById.get(dup.id) ?? -1;
      if (idx >= 0) {
        const mergedDeck: DeckEntity = {
          ...dup,
          description: incomingDeck.description || dup.description,
          categoryId: mappedCatId ?? dup.categoryId,
          programCategoryId: mappedProgramId ?? dup.programCategoryId ?? null,
          courseCategoryId: mappedCourseId ?? dup.courseCategoryId ?? null,
          topicCategoryId: mappedTopicId ?? dup.topicCategoryId ?? null,
          parentDeckId: dup.parentDeckId ?? resolvedParentId,
          isMainDeck: dup.isMainDeck || incomingDeck.isMainDeck,
          isPinned: Boolean(dup.isPinned || incomingDeck.isPinned),
          updatedAt: Math.max(dup.updatedAt, incomingDeck.updatedAt),
        };
        decks[idx] = mergedDeck;
        activeDecksById.set(mergedDeck.id, mergedDeck);
      }
      summary.decksMerged++;
      continue;
    }

    const newDeckId = dup && strategy === 'KEEP_BOTH' ? createUuid() : incomingDeck.id;
    const newTitle =
      dup && strategy === 'KEEP_BOTH' ? `${incomingDeck.title} (Imported)` : incomingDeck.title;
    const nextDeck: DeckEntity = {
      ...incomingDeck,
      id: newDeckId,
      title: newTitle,
      parentDeckId: resolvedParentId,
      categoryId: mappedCatId,
      programCategoryId: mappedProgramId,
      courseCategoryId: mappedCourseId,
      topicCategoryId: mappedTopicId,
      isPinned: Boolean(incomingDeck.isPinned),
      isFavorite: false,
      deletedAt: null,
    };
    deckIndexById.set(nextDeck.id, decks.length);
    decks.push(nextDeck);
    activeDecksById.set(nextDeck.id, nextDeck);
    activeDecksByParentAndTitle.set(makeDeckTitleKey(nextDeck.parentDeckId, nextDeck.title), nextDeck);
    deckIdMap.set(incomingDeck.id, newDeckId);
    summary.decksAdded++;
  }

  // Merge cards using O(1) index maps so 100k+ card imports stay linear
  const cardIdMap = new Map<string, string>();
  const existingCardKeys = new Set<string>();
  const cardIndexById = new Map<string, number>();
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (c.deletedAt) continue;
    cardIndexById.set(c.id, i);
    existingCardKeys.add(`${c.deckId}::${c.front.trim().toLowerCase()}::${c.back.trim().toLowerCase()}`);
  }

  const totalIncomingCards = payload.cards.length;
  emitProgress(onProgress, 'IMPORTING', 34, `Processing cards (0/${totalIncomingCards})...`);

  for (let cIdx = 0; cIdx < totalIncomingCards; cIdx++) {
    const incomingCard = payload.cards[cIdx];
    if (cIdx > 0 && cIdx % 500 === 0) {
      checkAborted(signal);
      emitProgress(
        onProgress,
        'IMPORTING',
        34 + (cIdx / totalIncomingCards) * 38,
        `Processing cards (${cIdx}/${totalIncomingCards})...`,
      );
      await yieldToMainThread();
    }
    const targetDeckId = deckIdMap.get(incomingCard.deckId);
    if (!targetDeckId) continue;

    const dupKey = `${targetDeckId}::${incomingCard.front.trim().toLowerCase()}::${incomingCard.back.trim().toLowerCase()}`;
    const existingIdx = cardIndexById.get(incomingCard.id);
    const isDup = existingIdx !== undefined || existingCardKeys.has(dupKey);

    if (isDup && strategy !== 'KEEP_BOTH') {
      cardIdMap.set(incomingCard.id, incomingCard.id);
      if (strategy === 'MERGE' && existingIdx !== undefined) {
        const prevCard = cards[existingIdx];
        cards[existingIdx] = {
          ...prevCard,
          ...incomingCard,
          id: prevCard.id,
          deckId: targetDeckId,
          categoryId:
            includeCategorization && incomingCard.categoryId
              ? categoryIdMap.get(incomingCard.categoryId) ?? prevCard.categoryId
              : prevCard.categoryId,
          deletedAt: null,
        };
      }
      summary.cardsSkipped++;
      continue;
    }

    const newCardId = existingIdx !== undefined ? createUuid() : incomingCard.id;
    const nextCard: CardEntity = {
      ...incomingCard,
      id: newCardId,
      deckId: targetDeckId,
      categoryId:
        includeCategorization && incomingCard.categoryId
          ? categoryIdMap.get(incomingCard.categoryId) ?? null
          : null,
      deletedAt: null,
    };
    cardIndexById.set(newCardId, cards.length);
    cards.push(nextCard);
    existingCardKeys.add(dupKey);
    cardIdMap.set(incomingCard.id, newCardId);
    summary.cardsAdded++;
  }

  // Merge card images
  const existingImgIds = new Set(cardImages.map((img) => img.id));
  for (const img of payload.cardImages) {
    const targetCardId = cardIdMap.get(img.cardId);
    if (!targetCardId) continue;
    const nextId = existingImgIds.has(img.id) ? createUuid() : img.id;
    if (strategy === 'SKIP' && existingImgIds.has(img.id)) continue;
    cardImages.push({ ...img, id: nextId, cardId: targetCardId });
    existingImgIds.add(nextId);
  }

  // Merge deck notes with canonical SHA-256 contentHash deduplication
  const existingNoteHashesByDeck = new Map<string, Set<string>>();
  for (const n of deckNotes) {
    if (n.deletedAt) continue;
    if (!existingNoteHashesByDeck.has(n.deckId)) {
      existingNoteHashesByDeck.set(n.deckId, new Set());
    }
    if (n.contentHash) existingNoteHashesByDeck.get(n.deckId)!.add(n.contentHash);
  }
  const existingNoteIds = new Set(deckNotes.map((n) => n.id));

  for (const incomingNote of payload.deckNotes) {
    const targetDeckId = deckIdMap.get(incomingNote.deckId);
    if (!targetDeckId) continue;
    const doc = decodeNoteDocument(incomingNote.contentJson);
    const hash = incomingNote.contentHash || (await computeNoteContentHash(incomingNote.title, doc));
    const deckHashes = existingNoteHashesByDeck.get(targetDeckId) ?? new Set<string>();
    if ((deckHashes.has(hash) || existingNoteIds.has(incomingNote.id)) && strategy !== 'KEEP_BOTH') {
      summary.notesSkipped++;
      continue;
    }
    const newNoteId = existingNoteIds.has(incomingNote.id) ? createUuid() : incomingNote.id;
    deckNotes.push({
      ...incomingNote,
      id: newNoteId,
      deckId: targetDeckId,
      contentHash: hash,
      deletedAt: null,
    });
    existingNoteIds.add(newNoteId);
    deckHashes.add(hash);
    existingNoteHashesByDeck.set(targetDeckId, deckHashes);
    summary.notesAdded++;
  }

  // Merge review history (preserving existing fields and mapping legacy RECALL -> SCHEDULED)
  const existingHistoryIds = new Set(reviewHistory.map((h) => h.id));
  for (const h of payload.reviewHistory) {
    const targetDeckId = deckIdMap.get(h.deckId);
    const targetCardId = cardIdMap.get(h.cardId);
    if (!targetDeckId || !targetCardId || existingHistoryIds.has(h.id)) continue;
    reviewHistory.push({
      ...h,
      deckId: targetDeckId,
      cardId: targetCardId,
      ...(typeof h.reviewType === 'string' ? { reviewType: normalizeReviewType(h.reviewType) } : {}),
    });
    existingHistoryIds.add(h.id);
    summary.historyRestored++;
  }

  // Merge FSRS parameter sets non-destructively (never overwrite historical sets, single active set)
  const mergedCandidates: FsrsParameterSetEntity[] =
    Array.isArray(existing.fsrsParameterSets) && existing.fsrsParameterSets.length > 0
      ? existing.fsrsParameterSets.map((p) => ({ ...p, parameters: [...p.parameters] }))
      : [];
  const existingParamSetIds = new Set(mergedCandidates.map((p) => p.parameterSetId));
  let hasActiveParamSet = mergedCandidates.some((p) => p.isActive);
  if (Array.isArray(payload.fsrsParameterSets)) {
    const incomingActiveWinner = payload.fsrsParameterSets
      .filter((s) => s?.parameterSetId && !existingParamSetIds.has(s.parameterSetId) && Boolean(s.isActive))
      .reduce<FsrsParameterSetEntity | null>((best, cur) => {
        if (!best) return cur;
        const bestTime = best.activatedAt ?? best.createdAt ?? 0;
        const curTime = cur.activatedAt ?? cur.createdAt ?? 0;
        return curTime > bestTime ? cur : best;
      }, null);
    for (const incomingSet of payload.fsrsParameterSets) {
      if (!incomingSet?.parameterSetId || existingParamSetIds.has(incomingSet.parameterSetId)) {
        continue;
      }
      const nextIsActive =
        !hasActiveParamSet && incomingActiveWinner?.parameterSetId === incomingSet.parameterSetId;
      mergedCandidates.push({
        ...incomingSet,
        parameters: Array.isArray(incomingSet.parameters) ? [...incomingSet.parameters] : [],
        isActive: nextIsActive,
      });
      existingParamSetIds.add(incomingSet.parameterSetId);
      if (nextIsActive) hasActiveParamSet = true;
    }
  }
  const fsrsParameterSets = normalizeFsrsParameterSets(mergedCandidates);

  // Restore saved hierarchical categorization metadata by stable deck/category IDs,
  // prioritizing saved metadata & manual overrides over recalculation, and auto-detecting
  // only when incoming categorization metadata is missing or incomplete.
  const mergedCatRecords: Record<string, DeckCategorizationRecord> = {
    ...(existing.categorizationMetadata?.records ?? {}),
  };
  if (includeCategorization && payload.categorizationMetadata?.records) {
    for (const incomingRec of Object.values(payload.categorizationMetadata.records)) {
      const remapped = remapCategorizationRecordForImport(incomingRec, deckIdMap, categoryIdMap);
      if (!remapped) continue;
      const existingRec = mergedCatRecords[remapped.deckId];
      if (!existingRec) {
        mergedCatRecords[remapped.deckId] = remapped;
        continue;
      }
      const existingLocked = existingRec.isManualOverride || existingRec.source === 'MANUAL';
      const incomingLocked = remapped.isManualOverride || remapped.source === 'MANUAL';
      if (strategy === 'MERGE') {
        if (incomingLocked || !existingLocked || remapped.updatedAt >= existingRec.updatedAt) {
          mergedCatRecords[remapped.deckId] = remapped;
        }
      } else if (strategy === 'SKIP') {
        if (!existingLocked && (incomingLocked || remapped.source === 'CONFIRMED')) {
          mergedCatRecords[remapped.deckId] = remapped;
        }
      } else {
        // KEEP_BOTH produces a fresh deckId; if collision occurred, prefer incoming
        mergedCatRecords[remapped.deckId] = remapped;
      }
    }
  }

  // Any imported deck without valid incoming RUSH categorization metadata or category assignment
  // stays uncategorized (never auto-promoted from its deck name).
  const uncategorizedImportedIds: string[] = [];
  const existingDeckIdSet = new Set(existing.decks.map((d) => d.id));
  for (const deck of decks) {
    if (deck.deletedAt || existingDeckIdSet.has(deck.id)) continue;
    const rec = mergedCatRecords[deck.id];
    const hasValidMeta = Boolean(
      rec &&
        rec.assignedLevel !== 'UNCLASSIFIED' &&
        rec.source !== 'UNCATEGORIZED' &&
        rec.source !== 'NORMAL',
    );
    const hasValidCat = Boolean(
      includeCategorization &&
        (deck.categoryId ||
          deck.programCategoryId ||
          deck.courseCategoryId ||
          deck.topicCategoryId),
    );
    if (!hasValidMeta && !hasValidCat) {
      uncategorizedImportedIds.push(deck.id);
    }
  }
  const nowImportMs = Date.now();
  for (const deckId of uncategorizedImportedIds) {
    const idx = deckIndexById.get(deckId);
    const deck = idx !== undefined ? decks[idx] : undefined;
    if (!deck) continue;
    mergedCatRecords[deckId] = {
      deckId,
      assignedLevel: 'UNCLASSIFIED',
      parentDeckId: deck.parentDeckId ?? null,
      source: 'UNCATEGORIZED',
      isManualOverride: false,
      confidence: 1.0,
      reason: 'No category assigned',
      program: null,
      course: null,
      majorTopic: null,
      subtopic: null,
      specificLearningArea: null,
      categoryIds: {
        categoryId: null,
        programCategoryId: null,
        courseCategoryId: null,
        topicCategoryId: null,
      },
      updatedAt: nowImportMs,
    };
  }

  const preReconciledCollection: RushCollection = {
    ...existing,
    categories,
    decks,
    cards,
    cardImages,
    deckNotes,
    reviewHistory,
    fsrsParameterSets,
    categorizationMetadata: {
      schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
      generatedAt: nowImportMs,
      records: mergedCatRecords,
    },
  };

  checkAborted(signal);
  emitProgress(onProgress, 'FINALIZING', 92, 'Finalizing import...');
  const syncedCollection = syncDetectedCategoriesIntoCollection(preReconciledCollection);

  emitProgress(onProgress, 'COMPLETED', 100, 'Import complete.');
  return {
    nextCollection: syncedCollection,
    summary,
  };
}

export async function buildTextExportAsync(
  format: 'CSV' | 'TSV' | 'TXT' | 'JSON',
  decks: DeckEntity[],
  cards: CardEntity[],
  options?: TransferProgressOptions,
): Promise<{ content: string; mimeType: string; extension: string }> {
  const onProgress = options?.onProgress;
  const signal = options?.signal;
  checkAborted(signal);
  emitProgress(onProgress, 'READING', 10, `Reading ${decks.length} deck(s)...`);
  const cardsByDeck = new Map<string, CardEntity[]>();
  let totalCards = 0;
  for (const c of cards) {
    if (c.deletedAt) continue;
    if (!cardsByDeck.has(c.deckId)) cardsByDeck.set(c.deckId, []);
    cardsByDeck.get(c.deckId)!.push(c);
    totalCards++;
  }
  const csvEsc = (v: string) =>
    v.includes(',') || v.includes('"') || v.includes('\n') || v.includes('\r')
      ? `"${v.replace(/"/g, '""')}"`
      : v;
  const tsvEsc = (v: string) => v.replace(/\t/g, '    ').replace(/\r?\n/g, '\\n');

  emitProgress(onProgress, 'EXPORTING', 25, `Formatting ${totalCards} card(s) as ${format}...`);
  let processed = 0;

  if (format === 'CSV' || format === 'TSV' || format === 'TXT') {
    const lines: string[] = [];
    if (format === 'CSV') lines.push('Front,Back,Notes,CardType,Deck');
    if (format === 'TSV') lines.push('Front\tBack\tNotes\tCardType\tDeck');
    for (let dIdx = 0; dIdx < decks.length; dIdx++) {
      const d = decks[dIdx];
      if (format === 'TXT' && decks.length > 1) {
        if (dIdx > 0) lines.push('');
        lines.push(`# Deck: ${d.title}`);
      }
      for (const c of cardsByDeck.get(d.id) ?? []) {
        if (format === 'CSV') {
          lines.push([csvEsc(c.front), csvEsc(c.back), csvEsc(c.notes), c.cardType, csvEsc(d.title)].join(','));
        } else if (format === 'TSV') {
          lines.push([tsvEsc(c.front), tsvEsc(c.back), tsvEsc(c.notes), c.cardType, tsvEsc(d.title)].join('\t'));
        } else {
          lines.push(`${c.front.replace(/[\t\n]/g, ' ')}\t${c.back.replace(/[\t\n]/g, ' ')}`);
        }
        processed++;
        if (totalCards > 0 && processed % 400 === 0) {
          checkAborted(signal);
          emitProgress(onProgress, 'EXPORTING', 25 + (processed / totalCards) * 70, `Exported ${processed}/${totalCards} cards...`);
          await yieldToMainThread();
        }
      }
    }
    emitProgress(onProgress, 'FINALIZING', 97, `Finalizing ${format} file...`);
    emitProgress(onProgress, 'COMPLETED', 100, 'Export complete.');
    return {
      content: lines.join('\n'),
      mimeType: format === 'CSV' ? 'text/csv' : format === 'TSV' ? 'text/tab-separated-values' : 'text/plain',
      extension: format.toLowerCase(),
    };
  }

  const exported: Array<{
    deck: string;
    front: string;
    back: string;
    notes: string;
    cardType: CardEntity['cardType'];
    typeMetadataJson: string | null;
    isFavorite: boolean;
  }> = [];
  for (const d of decks) {
    for (const c of cardsByDeck.get(d.id) ?? []) {
      exported.push({
        deck: d.title,
        front: c.front,
        back: c.back,
        notes: c.notes,
        cardType: c.cardType,
        typeMetadataJson: c.typeMetadataJson,
        isFavorite: c.isFavorite,
      });
      processed++;
      if (totalCards > 0 && processed % 400 === 0) {
        checkAborted(signal);
        emitProgress(onProgress, 'EXPORTING', 25 + (processed / totalCards) * 65, `Exported ${processed}/${totalCards} cards...`);
        await yieldToMainThread();
      }
    }
  }
  emitProgress(onProgress, 'FINALIZING', 95, 'Serializing JSON...');
  const content = JSON.stringify(exported, null, 2);
  emitProgress(onProgress, 'COMPLETED', 100, 'Export complete.');
  return { content, mimeType: 'application/json', extension: 'json' };
}

export function buildTextExport(
  format: 'CSV' | 'TSV' | 'TXT' | 'JSON',
  decks: DeckEntity[],
  cards: CardEntity[],
): { content: string; mimeType: string; extension: string } {
  const cardsByDeck = new Map<string, CardEntity[]>();
  for (const c of cards) {
    if (c.deletedAt) continue;
    if (!cardsByDeck.has(c.deckId)) cardsByDeck.set(c.deckId, []);
    cardsByDeck.get(c.deckId)!.push(c);
  }
  const csvEsc = (v: string) =>
    v.includes(',') || v.includes('"') || v.includes('\n') || v.includes('\r')
      ? `"${v.replace(/"/g, '""')}"`
      : v;
  const tsvEsc = (v: string) => v.replace(/\t/g, '    ').replace(/\r?\n/g, '\\n');

  if (format === 'CSV') {
    const lines = ['Front,Back,Notes,CardType,Deck'];
    for (const d of decks) {
      for (const c of cardsByDeck.get(d.id) ?? []) {
        lines.push([csvEsc(c.front), csvEsc(c.back), csvEsc(c.notes), c.cardType, csvEsc(d.title)].join(','));
      }
    }
    return { content: lines.join('\n'), mimeType: 'text/csv', extension: 'csv' };
  }
  if (format === 'TSV') {
    const lines = ['Front\tBack\tNotes\tCardType\tDeck'];
    for (const d of decks) {
      for (const c of cardsByDeck.get(d.id) ?? []) {
        lines.push([tsvEsc(c.front), tsvEsc(c.back), tsvEsc(c.notes), c.cardType, tsvEsc(d.title)].join('\t'));
      }
    }
    return { content: lines.join('\n'), mimeType: 'text/tab-separated-values', extension: 'tsv' };
  }
  if (format === 'TXT') {
    const lines: string[] = [];
    decks.forEach((d, idx) => {
      if (decks.length > 1) {
        if (idx > 0) lines.push('');
        lines.push(`# Deck: ${d.title}`);
      }
      for (const c of cardsByDeck.get(d.id) ?? []) {
        lines.push(`${c.front.replace(/[\t\n]/g, ' ')}\t${c.back.replace(/[\t\n]/g, ' ')}`);
      }
    });
    return { content: lines.join('\n'), mimeType: 'text/plain', extension: 'txt' };
  }
  const exported = decks.flatMap((d) =>
    (cardsByDeck.get(d.id) ?? []).map((c) => ({
      deck: d.title,
      front: c.front,
      back: c.back,
      notes: c.notes,
      cardType: c.cardType,
      typeMetadataJson: c.typeMetadataJson,
      isFavorite: c.isFavorite,
    })),
  );
  return { content: JSON.stringify(exported, null, 2), mimeType: 'application/json', extension: 'json' };
}
