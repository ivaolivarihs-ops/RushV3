import JSZip from 'jszip';
import {
  DEFAULT_PARAMETER_SET_ID,
  HIERARCHY_METADATA_SCHEMA_VERSION,
  createDefaultFsrsParameterSet,
  normalizeCategoryLevel,
  normalizeFsrsParameterSets,
  normalizeHierarchyLevel,
  normalizeReviewType,
  type ActivityLogEntity,
  type CardEntity,
  type CardImageEntity,
  type CategoryEntity,
  type CategoryLevel,
  type CramQuestionStateEntity,
  type CramSessionEntity,
  type DeckCategorizationRecord,
  type DeckEntity,
  type DeckNoteEntity,
  type DiagnosticAssessmentEntity,
  type DiagnosticQuestionResultEntity,
  type FsrsParameterSetEntity,
  type HierarchicalCategorizationMetadata,
  type HierarchyLevel,
  type HierarchyNodeRef,
  type PortableSettingEntry,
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
  canonicalizeMcqTypeMetadataJson,
  computeNoteContentHash,
  decodeNoteDocument,
  extractAttachmentFileNames,
  stripMcqStudentEvidence,
} from './noteCodec';
import { mergeMcqStudentEvidencePreservingContent } from './mcqAdaptive';
import { sanitizeRecallSchedulingSettings } from './recallScheduler';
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
/** Canonical cross-platform archive directories shared with Android ApkjBackupManager */
export const RUSHFILE_MEDIA_PREFIX = 'note_attachments/';
export const RUSHFILE_CARD_IMAGE_PREFIX = 'images/';
/** Legacy Web v1–v4 prefixes accepted on import for backward compatibility */
export const LEGACY_WEB_MEDIA_PREFIX = 'media/note_attachments/';
export const LEGACY_WEB_CARD_IMAGE_PREFIX = 'media/card_images/';
export const RUSHFILE_ICON_ENTRY = 'rush_apkg_icon.webp';

/** Allowlisted portable user settings serialized in `.rush` (excludes all device-local/auth/cache keys). */
export const PORTABLE_SETTING_KEY_SCHEDULING = 'rush_scheduling_settings_v1';
export const LEGACY_PORTABLE_SETTING_KEY_SCHEDULING = 'scheduling_settings_v1';
export const PORTABLE_SETTING_KEY_SCHEDULING_UPDATED_AT = 'rush_scheduling_settings_updated_at';
export const LEGACY_PORTABLE_SETTING_KEY_SCHEDULING_UPDATED_AT = 'scheduling_settings_updated_at';
export const PORTABLE_SETTING_KEY_DIAGNOSTIC_LAST_AT = 'diagnostic_last_completed_at';
export const PORTABLE_SETTING_KEYS = new Set<string>([
  PORTABLE_SETTING_KEY_SCHEDULING,
  LEGACY_PORTABLE_SETTING_KEY_SCHEDULING,
  PORTABLE_SETTING_KEY_SCHEDULING_UPDATED_AT,
  LEGACY_PORTABLE_SETTING_KEY_SCHEDULING_UPDATED_AT,
  PORTABLE_SETTING_KEY_DIAGNOSTIC_LAST_AT,
]);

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
  /** Additive counts for Cram sessions and Diagnostics (optional for legacy readers) */
  cramSessionCount?: number;
  cramQuestionStateCount?: number;
  diagnosticAssessmentCount?: number;
  diagnosticQuestionResultCount?: number;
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
  /** Portable allowlisted user settings (never includes device-local theme/auth/cache keys) */
  settings?: PortableSettingEntry[];
  /** Additive Cram session and question progress records */
  cramSessions?: CramSessionEntity[];
  cramQuestionStates?: CramQuestionStateEntity[];
  /** Additive Diagnostic assessment records */
  diagnosticAssessments?: DiagnosticAssessmentEntity[];
  diagnosticQuestionResults?: DiagnosticQuestionResultEntity[];
  /** Additive persistent study activity logs */
  activityLogs?: ActivityLogEntity[];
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

/** Sanitizes an attachment filename against path traversal while preserving spaces & normal characters. */
export function sanitizeArchiveFileName(rawName: string): string {
  const normalized = rawName.replace(/\\/g, '/').trim();
  const base = normalized.split('/').pop() ?? '';
  // Strip control characters and null bytes, block pure dot-segments
  const cleaned = base.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `attachment_${Date.now()}`;
  }
  return cleaned;
}

function buildPortableSettingsForExport(
  collection: RushCollection,
  includeProgress: boolean,
): PortableSettingEntry[] {
  const entries: PortableSettingEntry[] = [];
  const scheduling = sanitizeRecallSchedulingSettings(collection.settings.schedulingSettings);
  entries.push({
    key: PORTABLE_SETTING_KEY_SCHEDULING,
    value: JSON.stringify(scheduling),
  });
  if (
    typeof collection.settings.schedulingSettingsUpdatedAt === 'number' &&
    Number.isFinite(collection.settings.schedulingSettingsUpdatedAt)
  ) {
    entries.push({
      key: PORTABLE_SETTING_KEY_SCHEDULING_UPDATED_AT,
      value: String(collection.settings.schedulingSettingsUpdatedAt),
    });
  }
  if (
    includeProgress &&
    typeof collection.settings.lastDiagnosticAt === 'number' &&
    Number.isFinite(collection.settings.lastDiagnosticAt)
  ) {
    entries.push({
      key: PORTABLE_SETTING_KEY_DIAGNOSTIC_LAST_AT,
      value: String(collection.settings.lastDiagnosticAt),
    });
  }
  return entries;
}

function buildAndroidCompatHierarchyMap(
  rec: DeckCategorizationRecord,
): Record<string, { id: string; level: string; name: string; label: string; categoryId: string | null }> {
  const map: Record<
    string,
    { id: string; level: string; name: string; label: string; categoryId: string | null }
  > = {};
  const entries: Array<[string, HierarchyNodeRef | null | undefined]> = [
    ['PROGRAM', rec.program],
    ['COURSE', rec.course],
    ['MAJOR_TOPIC', rec.majorTopic],
    ['SUBTOPIC', rec.subtopic],
    ['SPECIFIC_LEARNING_AREA', rec.specificLearningArea],
  ];
  for (const [levelKey, node] of entries) {
    if (node && node.label) {
      map[levelKey] = {
        id: node.id,
        level: node.level,
        name: node.label,
        label: node.label,
        categoryId: node.categoryId ?? null,
      };
    }
  }
  return map;
}

function selectScopedData(
  collection: RushCollection,
  deckIds: Set<string> | null,
  includeProgress: boolean,
): RushFilePayload {
  const isFullBackup = deckIds === null;
  const candidateDecks = isFullBackup
    ? collection.decks
    : collection.decks.filter((d) => !d.deletedAt);
  const rawScopedDecks = deckIds ? candidateDecks.filter((d) => deckIds.has(d.id)) : candidateDecks;
  const scopedDeckIds = new Set(rawScopedDecks.map((d) => d.id));

  const candidateCategories = (
    isFullBackup ? collection.categories : collection.categories.filter((cat) => !cat.deletedAt)
  ).map((cat) => ({
    ...cat,
    level: normalizeCategoryLevel(cat.level),
  }));
  const categoryMap = new Map(candidateCategories.map((c) => [c.id, c]));

  // Preserve & normalize Program/Course/Topic categorization on every exported deck
  const scopedDecks = rawScopedDecks.map((d) => {
    const resolved = resolveDeckCategorizationIds(d, categoryMap);
    return {
      ...d,
      lastStudiedAt: includeProgress ? d.lastStudiedAt : null,
      categoryId: d.categoryId ?? resolved.categoryId,
      programCategoryId: d.programCategoryId ?? resolved.programCategoryId,
      courseCategoryId: d.courseCategoryId ?? resolved.courseCategoryId,
      topicCategoryId: d.topicCategoryId ?? resolved.topicCategoryId,
    };
  });

  const cards = collection.cards
    .filter((c) => (isFullBackup || !c.deletedAt) && scopedDeckIds.has(c.deckId))
    .map((c) => {
      const canonicalMeta = canonicalizeMcqTypeMetadataJson(c.typeMetadataJson, c.front);
      if (includeProgress) {
        return {
          ...c,
          typeMetadataJson: canonicalMeta,
        };
      }
      return {
        ...c,
        typeMetadataJson: stripMcqStudentEvidence(canonicalMeta),
        status: 'NEW' as const,
        difficulty: 5.0,
        stability: 0,
        intervalDays: 0,
        previousIntervalDays: 0,
        learningStepIndex: 0,
        reviewCount: 0,
        correctCount: 0,
        lapses: 0,
        lastReviewedAt: null,
        dueAt: null,
        fsrsStateUpdatedAt: 0,
        cramDifficulty: 'NONE' as const,
        cramReviewCount: 0,
        lastCramStudiedAt: null,
      };
    });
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
    ? candidateCategories.filter((c) => includedCategoryIds.has(c.id))
    : candidateCategories;

  const deckNotes = collection.deckNotes.filter(
    (n) => (isFullBackup || !n.deletedAt) && scopedDeckIds.has(n.deckId),
  );
  // Preserve both active review records AND soft-deleted tombstones (`deletedAt != null`) when includeProgress=true
  // so undo/revert deletions synchronize reliably across devices and repeated exports.
  const reviewHistory = includeProgress
    ? collection.reviewHistory.filter((h) => scopedDeckIds.has(h.deckId) && cardIdSet.has(h.cardId))
    : [];

  const cramSessions = includeProgress
    ? (collection.cramSessions ?? []).filter((s) => scopedDeckIds.has(s.deckId))
    : [];
  const cramSessionIdSet = new Set(cramSessions.map((s) => s.id));
  const cramQuestionStates = includeProgress
    ? (collection.cramQuestionStates ?? []).filter(
        (q) => cramSessionIdSet.has(q.sessionId) && cardIdSet.has(q.cardId),
      )
    : [];

  const diagnosticAssessments = includeProgress
    ? (collection.diagnosticAssessments ?? []).filter((a) => !a.deletedAt)
    : [];
  const diagnosticAssessmentIdSet = new Set(diagnosticAssessments.map((a) => a.id));
  const diagnosticQuestionResults = includeProgress
    ? (collection.diagnosticQuestionResults ?? [])
        .filter((r) => {
          const resolvedDeckId = r.sourceDeckId ?? r.deckId ?? null;
          return (
            diagnosticAssessmentIdSet.has(r.assessmentId) &&
            (!deckIds || !resolvedDeckId || scopedDeckIds.has(resolvedDeckId))
          );
        })
        .map((r) => {
          const resolvedDeckId = r.sourceDeckId ?? r.deckId ?? null;
          return {
            ...r,
            sourceDeckId: resolvedDeckId,
          };
        })
    : [];
  const activityLogs = includeProgress
    ? (collection.activityLogs ?? []).filter((l) => !deckIds || !l.deckId || scopedDeckIds.has(l.deckId))
    : [];

  const settings = buildPortableSettingsForExport(collection, includeProgress);

  const fsrsParameterSets: FsrsParameterSetEntity[] =
    Array.isArray(collection.fsrsParameterSets) && collection.fsrsParameterSets.length > 0
      ? collection.fsrsParameterSets.map((p) => ({ ...p, parameters: [...p.parameters] }))
      : [createDefaultFsrsParameterSet()];

  // Include scoped hierarchical categorization metadata (with both Web flat fields AND Android hierarchy map)
  const reconciledCategorization = reconcileCategorizationMetadata(collection);
  const scopedCatRecords: Record<string, DeckCategorizationRecord> = {};
  for (const deck of scopedDecks) {
    const rec = reconciledCategorization.records[deck.id];
    if (rec) {
      scopedCatRecords[deck.id] = {
        ...rec,
        categoryIds: { ...rec.categoryIds },
        ...( { hierarchy: buildAndroidCompatHierarchyMap(rec) } as Record<string, unknown> ),
      };
    }
  }
  const categorizationMetadata: HierarchicalCategorizationMetadata & { updatedAt?: number } = {
    schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
    generatedAt: reconciledCategorization.generatedAt,
    updatedAt: reconciledCategorization.generatedAt,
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
    settings,
    cramSessions,
    cramQuestionStates,
    diagnosticAssessments,
    diagnosticQuestionResults,
    activityLogs,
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

  // Collect referenced note attachments and card images, namespaced by ZIP directory
  // so matching filenames in `note_attachments/` and `images/` never collide (M-04).
  const noteAttachmentQueue: string[] = [];
  const seenArchivePaths = new Set<string>();
  for (const note of payload.deckNotes) {
    const doc = decodeNoteDocument(note.contentJson);
    for (const fileName of extractAttachmentFileNames(doc)) {
      const archiveKey = `${RUSHFILE_MEDIA_PREFIX}${sanitizeArchiveFileName(fileName)}`;
      if (!seenArchivePaths.has(archiveKey)) {
        seenArchivePaths.add(archiveKey);
        noteAttachmentQueue.push(fileName);
      }
    }
  }
  const cardImageQueue = payload.cardImages.filter((img) => {
    const archiveKey = `${RUSHFILE_CARD_IMAGE_PREFIX}${sanitizeArchiveFileName(img.fileName)}`;
    if (seenArchivePaths.has(archiveKey)) return false;
    seenArchivePaths.add(archiveKey);
    return true;
  });

  const totalMediaSteps = noteAttachmentQueue.length + cardImageQueue.length;
  let processedMedia = 0;
  const attachmentManifests: RushFileAttachmentManifest[] = [];
  const addedArchivePaths = new Set<string>();

  for (const fileName of noteAttachmentQueue) {
    checkAborted(signal);
    const safeName = sanitizeArchiveFileName(fileName);
    const archivePath = `${RUSHFILE_MEDIA_PREFIX}${safeName}`;
    const record = await readAttachment(fileName);
    processedMedia++;
    if (record) {
      const digest = await sha256Hex(record.bytes);
      zip.file(archivePath, record.bytes, { compression: 'DEFLATE' });
      addedArchivePaths.add(archivePath);
      attachmentManifests.push({
        fileName: safeName,
        archivePath,
        displayName: record.displayName || safeName,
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
    const safeName = sanitizeArchiveFileName(img.fileName);
    const archivePath = `${RUSHFILE_CARD_IMAGE_PREFIX}${safeName}`;
    const record = await readAttachment(img.fileName);
    processedMedia++;
    if (record) {
      const digest = await sha256Hex(record.bytes);
      zip.file(archivePath, record.bytes, { compression: 'STORE' });
      addedArchivePaths.add(archivePath);
      attachmentManifests.push({
        fileName: safeName,
        archivePath,
        displayName: record.displayName || safeName,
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

  const activeExportedDecks = payload.decks.filter((d) => !d.deletedAt);
  const activeExportedCards = payload.cards.filter((c) => !c.deletedAt);
  const activeExportedNotes = payload.deckNotes.filter((n) => !n.deletedAt);
  const cardTypeBreakdown = {
    basic: activeExportedCards.filter((c) => c.cardType === 'BASIC').length,
    cloze: activeExportedCards.filter((c) => c.cardType === 'CLOZE').length,
    multipleChoice: activeExportedCards.filter((c) => c.cardType === 'MULTIPLE_CHOICE').length,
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
    deckCount: activeExportedDecks.length,
    cardCount: activeExportedCards.length,
    cardTypeBreakdown,
    categoryCount: activeExportedCategories.length,
    categorizedDeckCount: activeExportedDecks.filter(
      (d) => Boolean(d.categoryId || d.programCategoryId || d.courseCategoryId || d.topicCategoryId),
    ).length,
    programCount: activeExportedCategories.filter((c) => normalizeCategoryLevel(c.level) === 'PROGRAM').length,
    courseCount: activeExportedCategories.filter((c) => normalizeCategoryLevel(c.level) === 'COURSE').length,
    topicCount: activeExportedCategories.filter((c) => normalizeCategoryLevel(c.level) === 'TOPIC').length,
    noteCount: activeExportedNotes.length,
    attachmentCount: attachmentManifests.length,
    reviewHistoryCount: payload.reviewHistory.length,
    historyCount: payload.reviewHistory.length,
    parameterSetCount: payload.fsrsParameterSets?.length ?? 0,
    cramSessionCount: payload.cramSessions?.length ?? 0,
    cramQuestionStateCount: payload.cramQuestionStates?.length ?? 0,
    diagnosticAssessmentCount: payload.diagnosticAssessments?.length ?? 0,
    diagnosticQuestionResultCount: payload.diagnosticQuestionResults?.length ?? 0,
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

  // Validate and extract every attachment listed in the manifest, accepting BOTH canonical
  // (`images/`, `note_attachments/`) and legacy Web (`media/card_images/`, `media/note_attachments/`) paths.
  const attachments = new Map<string, BinaryAttachmentRecord>();
  const consumedZipPaths = new Set<string>();
  const warnings: string[] = [];
  const list = Array.isArray(manifest.attachments) ? manifest.attachments : [];

  const findAttachmentEntry = (
    archivePath: string | undefined,
    fileName: string,
  ): { path: string; entry: JSZip.JSZipObject } | null => {
    const cleanFileName = sanitizeArchiveFileName(fileName);
    const candidates: string[] = [];
    if (archivePath) candidates.push(archivePath);
    candidates.push(
      `${RUSHFILE_CARD_IMAGE_PREFIX}${fileName}`,
      `${RUSHFILE_MEDIA_PREFIX}${fileName}`,
      `${LEGACY_WEB_CARD_IMAGE_PREFIX}${fileName}`,
      `${LEGACY_WEB_MEDIA_PREFIX}${fileName}`,
      `${RUSHFILE_CARD_IMAGE_PREFIX}${cleanFileName}`,
      `${RUSHFILE_MEDIA_PREFIX}${cleanFileName}`,
      `${LEGACY_WEB_CARD_IMAGE_PREFIX}${cleanFileName}`,
      `${LEGACY_WEB_MEDIA_PREFIX}${cleanFileName}`,
    );
    for (const p of candidates) {
      const e = zip.file(p);
      if (e && !e.dir) return { path: p, entry: e };
    }
    return null;
  };

  for (let i = 0; i < list.length; i++) {
    checkAborted(signal);
    const meta = list[i];
    const resolvedName =
      meta.fileName ||
      sanitizeArchiveFileName(meta.archivePath || `attachment_${i}`);
    const found = findAttachmentEntry(meta.archivePath, resolvedName);
    if (!found) {
      throw new RushFileError(
        'MISSING_ATTACHMENT',
        `Archive is incomplete: missing embedded attachment "${meta.displayName || resolvedName}".`,
      );
    }
    const bytes = await found.entry.async('uint8array');
    const actualSha = await sha256Hex(bytes);
    if (meta.sha256 && actualSha !== meta.sha256) {
      throw new RushFileError(
        'CHECKSUM_MISMATCH',
        `Integrity check failed for attachment "${meta.displayName || resolvedName}".`,
      );
    }
    consumedZipPaths.add(found.path);
    attachments.set(resolvedName, {
      fileName: resolvedName,
      displayName: meta.displayName || resolvedName,
      mimeType: meta.mimeType || guessMimeFromName(resolvedName),
      bytes,
    });
    const pct = 50 + ((i + 1) / Math.max(1, list.length)) * 38;
    emitProgress(
      onProgress,
      'PROCESSING',
      pct,
      `Verified attachment ${i + 1}/${list.length}...`,
    );
  }

  // Also extract any unlisted media stored directly under canonical or legacy media directories
  // (e.g., Android archives whose manifest.attachments omitted card images or note attachments).
  const mediaPrefixes = [
    RUSHFILE_CARD_IMAGE_PREFIX,
    RUSHFILE_MEDIA_PREFIX,
    LEGACY_WEB_CARD_IMAGE_PREFIX,
    LEGACY_WEB_MEDIA_PREFIX,
  ];
  const unlistedMediaPaths = Object.keys(zip.files).filter((zipPath) => {
    if (consumedZipPaths.has(zipPath)) return false;
    const zEntry = zip.files[zipPath];
    if (!zEntry || zEntry.dir) return false;
    return mediaPrefixes.some((prefix) => zipPath.startsWith(prefix) && zipPath.length > prefix.length);
  });
  const cardImageShaByName = new Map<string, string>();
  if (Array.isArray(payload.cardImages)) {
    for (const img of payload.cardImages) {
      if (img?.fileName && img.sha256) {
        cardImageShaByName.set(img.fileName, img.sha256);
      }
    }
  }
  for (const zipPath of unlistedMediaPaths) {
    checkAborted(signal);
    const zEntry = zip.file(zipPath);
    if (!zEntry || zEntry.dir) continue;
    const prefix = mediaPrefixes.find((p) => zipPath.startsWith(p)) ?? '';
    const fileName = sanitizeArchiveFileName(zipPath.slice(prefix.length));
    if (attachments.has(fileName)) continue;
    const bytes = await zEntry.async('uint8array');
    const expectedSha = cardImageShaByName.get(fileName);
    if (expectedSha) {
      const actualSha = await sha256Hex(bytes);
      if (actualSha !== expectedSha) {
        throw new RushFileError(
          'CHECKSUM_MISMATCH',
          `Integrity check failed for embedded image "${fileName}".`,
        );
      }
    }
    attachments.set(fileName, {
      fileName,
      displayName: fileName,
      mimeType: guessMimeFromName(fileName),
      bytes,
    });
  }

  emitProgress(onProgress, 'FINALIZING', 96, 'Finalizing archive inspection...');
  const activePayloadDeckCount = payload.decks.filter((d) => !d.deletedAt).length;
  const activePayloadCardCount = payload.cards.filter((c) => !c.deletedAt).length;
  if (
    typeof manifest.deckCount === 'number' &&
    manifest.deckCount !== activePayloadDeckCount &&
    manifest.deckCount !== payload.decks.length
  ) {
    warnings.push(
      `Manifest lists ${manifest.deckCount} deck(s) but payload contains ${activePayloadDeckCount} active (${payload.decks.length} total).`,
    );
  }
  if (
    typeof manifest.cardCount === 'number' &&
    manifest.cardCount !== activePayloadCardCount &&
    manifest.cardCount !== payload.cards.length
  ) {
    warnings.push(
      `Manifest lists ${manifest.cardCount} card(s) but payload contains ${activePayloadCardCount} active (${payload.cards.length} total).`,
    );
  }

  const normalizedCategories = payload.categories.map((cat) =>
    cat.level !== undefined ? { ...cat, level: normalizeCategoryLevel(cat.level) } : cat,
  );

  // Canonicalize MCQ metadata on imported cards so Android `correctAnswer` and Web `correctLabel` stay aligned
  const normalizedCards = payload.cards.map((card) =>
    card && card.typeMetadataJson
      ? { ...card, typeMetadataJson: canonicalizeMcqTypeMetadataJson(card.typeMetadataJson, card.front) }
      : card,
  );

  const normalizedReviewHistory = Array.isArray(payload.reviewHistory)
    ? payload.reviewHistory.map((h) =>
        h && typeof h.reviewType === 'string'
          ? { ...h, reviewType: normalizeReviewType(h.reviewType) }
          : h,
      )
    : [];

  const computedBreakdown = {
    basic: normalizedCards.filter((c) => c.cardType === 'BASIC' || !c.cardType).length,
    cloze: normalizedCards.filter((c) => c.cardType === 'CLOZE').length,
    multipleChoice: normalizedCards.filter((c) => c.cardType === 'MULTIPLE_CHOICE').length,
  };
  const rawBreakdown = (manifest as Partial<RushFileManifest>).cardTypeBreakdown;
  const normalizedBreakdown =
    rawBreakdown &&
    typeof rawBreakdown === 'object' &&
    typeof rawBreakdown.basic === 'number' &&
    typeof rawBreakdown.cloze === 'number' &&
    typeof rawBreakdown.multipleChoice === 'number'
      ? rawBreakdown
      : computedBreakdown;

  const normalizedManifest: RushFileManifest = {
    ...manifest,
    deckCount: typeof manifest.deckCount === 'number' ? manifest.deckCount : payload.decks.length,
    cardCount: typeof manifest.cardCount === 'number' ? manifest.cardCount : normalizedCards.length,
    categoryCount:
      typeof manifest.categoryCount === 'number' ? manifest.categoryCount : normalizedCategories.length,
    noteCount: typeof manifest.noteCount === 'number' ? manifest.noteCount : payload.deckNotes.length,
    attachmentCount:
      typeof manifest.attachmentCount === 'number' ? manifest.attachmentCount : attachments.size,
    cardTypeBreakdown: normalizedBreakdown,
    reviewHistoryCount:
      typeof manifest.reviewHistoryCount === 'number'
        ? manifest.reviewHistoryCount
        : typeof manifest.historyCount === 'number'
          ? manifest.historyCount
          : normalizedReviewHistory.length,
  };

  // Normalize BOTH Web flat categorizationMetadata AND Android `hierarchy` map format
  const normalizeNodeRef = (
    rawNode: unknown,
    fallbackLevel: Exclude<HierarchyLevel, 'UNCLASSIFIED'>,
  ): HierarchyNodeRef | null => {
    if (!rawNode || typeof rawNode !== 'object') return null;
    const obj = rawNode as Record<string, unknown>;
    const label =
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim()
        : typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : '';
    if (!label) return null;
    const rawNormalized = normalizeHierarchyLevel(
      typeof obj.level === 'string' ? obj.level : fallbackLevel,
    );
    const level: Exclude<HierarchyLevel, 'UNCLASSIFIED'> =
      rawNormalized === 'UNCLASSIFIED' ? fallbackLevel : rawNormalized;
    const id =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : `${level.toLowerCase()}:${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const categoryId =
      typeof obj.categoryId === 'string' && obj.categoryId.trim() ? obj.categoryId.trim() : null;
    return { id, label, level, categoryId };
  };

  let normalizedCategorizationMetadata: HierarchicalCategorizationMetadata | undefined;
  const rawCatMeta = payload.categorizationMetadata as
    | (Partial<HierarchicalCategorizationMetadata> & { updatedAt?: number; records?: Record<string, Record<string, unknown>> })
    | undefined;
  if (rawCatMeta && typeof rawCatMeta === 'object' && rawCatMeta.records && typeof rawCatMeta.records === 'object') {
    const cleanRecords: Record<string, DeckCategorizationRecord> = {};
    for (const [key, rawRec] of Object.entries(rawCatMeta.records)) {
      if (!rawRec || typeof rawRec !== 'object') continue;
      const deckId = typeof rawRec.deckId === 'string' && rawRec.deckId ? rawRec.deckId : key;
      const rawHierarchy =
        rawRec.hierarchy && typeof rawRec.hierarchy === 'object'
          ? (rawRec.hierarchy as Record<string, unknown>)
          : undefined;

      const program =
        normalizeNodeRef(rawRec.program, 'PROGRAM') ??
        normalizeNodeRef(rawHierarchy?.PROGRAM, 'PROGRAM');
      const course =
        normalizeNodeRef(rawRec.course, 'COURSE') ??
        normalizeNodeRef(rawHierarchy?.COURSE, 'COURSE');
      const majorTopic =
        normalizeNodeRef(rawRec.majorTopic, 'MAJOR_TOPIC') ??
        normalizeNodeRef(rawHierarchy?.MAJOR_TOPIC, 'MAJOR_TOPIC');
      const subtopic =
        normalizeNodeRef(rawRec.subtopic, 'SUBTOPIC') ??
        normalizeNodeRef(rawHierarchy?.SUBTOPIC, 'SUBTOPIC');
      const specificLearningArea =
        normalizeNodeRef(rawRec.specificLearningArea, 'SPECIFIC_LEARNING_AREA') ??
        normalizeNodeRef(rawHierarchy?.SPECIFIC_LEARNING_AREA, 'SPECIFIC_LEARNING_AREA');

      const rawCatIds =
        rawRec.categoryIds && typeof rawRec.categoryIds === 'object'
          ? (rawRec.categoryIds as Record<string, unknown>)
          : undefined;
      const programCategoryId =
        (typeof rawCatIds?.programCategoryId === 'string' ? rawCatIds.programCategoryId : null) ??
        program?.categoryId ??
        null;
      const courseCategoryId =
        (typeof rawCatIds?.courseCategoryId === 'string' ? rawCatIds.courseCategoryId : null) ??
        course?.categoryId ??
        null;
      const topicCategoryId =
        (typeof rawCatIds?.topicCategoryId === 'string' ? rawCatIds.topicCategoryId : null) ??
        majorTopic?.categoryId ??
        subtopic?.categoryId ??
        specificLearningArea?.categoryId ??
        null;
      const categoryId =
        (typeof rawCatIds?.categoryId === 'string' ? rawCatIds.categoryId : null) ??
        topicCategoryId ??
        courseCategoryId ??
        programCategoryId ??
        null;

      const rawSource = typeof rawRec.source === 'string' ? rawRec.source.toUpperCase() : 'AUTO';
      const source: DeckCategorizationRecord['source'] =
        rawSource === 'MANUAL' ||
        rawSource === 'CONFIRMED' ||
        rawSource === 'UNCATEGORIZED' ||
        rawSource === 'NORMAL'
          ? rawSource
          : 'AUTO';

      cleanRecords[deckId] = {
        deckId,
        assignedLevel: normalizeHierarchyLevel(
          typeof rawRec.assignedLevel === 'string' ? rawRec.assignedLevel : undefined,
        ),
        parentDeckId: typeof rawRec.parentDeckId === 'string' ? rawRec.parentDeckId : null,
        source,
        isManualOverride: Boolean(rawRec.isManualOverride || source === 'MANUAL'),
        confidence: typeof rawRec.confidence === 'number' ? rawRec.confidence : 0.8,
        reason: typeof rawRec.reason === 'string' ? rawRec.reason : '',
        program,
        course,
        majorTopic,
        subtopic,
        specificLearningArea,
        categoryIds: {
          categoryId,
          programCategoryId,
          courseCategoryId,
          topicCategoryId,
        },
        updatedAt:
          typeof rawRec.updatedAt === 'number'
            ? rawRec.updatedAt
            : typeof rawCatMeta.updatedAt === 'number'
              ? rawCatMeta.updatedAt
              : Date.now(),
      };
    }
    normalizedCategorizationMetadata = {
      schemaVersion:
        typeof rawCatMeta.schemaVersion === 'number'
          ? rawCatMeta.schemaVersion
          : HIERARCHY_METADATA_SCHEMA_VERSION,
      generatedAt:
        typeof rawCatMeta.generatedAt === 'number'
          ? rawCatMeta.generatedAt
          : typeof rawCatMeta.updatedAt === 'number'
            ? rawCatMeta.updatedAt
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
      cards: normalizedCards,
      cardImages: Array.isArray(payload.cardImages) ? payload.cardImages : [],
      reviewHistory: normalizedReviewHistory,
      settings: Array.isArray(payload.settings) ? payload.settings : [],
      cramSessions: Array.isArray(payload.cramSessions) ? payload.cramSessions : [],
      cramQuestionStates: Array.isArray(payload.cramQuestionStates) ? payload.cramQuestionStates : [],
      diagnosticAssessments: Array.isArray(payload.diagnosticAssessments) ? payload.diagnosticAssessments : [],
      diagnosticQuestionResults: Array.isArray(payload.diagnosticQuestionResults)
        ? payload.diagnosticQuestionResults
        : [],
      activityLogs: Array.isArray(payload.activityLogs) ? payload.activityLogs : [],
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
        'Standard SQLite Anki .apkg files require the native Android RUSH app. On Web, use .rush backups for full Android ↔ Web transfer or import Web-exported RUSH .apkg packages.',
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

    // Propagate category tombstones & preserve trashed categories on MERGE
    if (strategy === 'MERGE') {
      for (const cat of payload.categories) {
        if (!cat.deletedAt) continue;
        const existingById = byId.get(cat.id);
        if (existingById) {
          categoryIdMap.set(cat.id, existingById.id);
          const localTs = Math.max(existingById.updatedAt ?? 0, existingById.deletedAt ?? 0);
          const incTs = Math.max(cat.updatedAt ?? 0, cat.deletedAt ?? 0);
          if (incTs > localTs) {
            const idx = categoryIndexById.get(existingById.id) ?? -1;
            if (idx >= 0) {
              const tombstoned: CategoryEntity = {
                ...existingById,
                deletedAt: cat.deletedAt,
                updatedAt: Math.max(existingById.updatedAt, cat.updatedAt, cat.deletedAt),
              };
              categories[idx] = tombstoned;
              byId.set(tombstoned.id, tombstoned);
            }
          }
        } else {
          const trashedCat: CategoryEntity = {
            ...cat,
            level: normalizeCategoryLevel(cat.level),
            isPinned: Boolean(cat.isPinned),
            deletedAt: cat.deletedAt,
          };
          categoryIndexById.set(trashedCat.id, categories.length);
          categories.push(trashedCat);
          byId.set(trashedCat.id, trashedCat);
          categoryIdMap.set(cat.id, trashedCat.id);
        }
      }
    }
  }

  // Topologically order incoming decks so parent decks precede subdecks (cycle-safe).
  // On MERGE, include soft-deleted decks so Trash items and deletion tombstones sync across devices.
  const incomingDecksToProcess =
    strategy === 'MERGE' ? payload.decks : payload.decks.filter((d) => !d.deletedAt);
  const orderedIncomingDecks: DeckEntity[] = [];
  const remainingDecks = new Map(incomingDecksToProcess.map((d) => [d.id, d]));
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
  const allDecksById = new Map(decks.map((d) => [d.id, d]));
  const activeDecksById = new Map(decks.filter((d) => !d.deletedAt).map((d) => [d.id, d]));
  const makeDeckTitleKey = (parentId: string | null | undefined, title: string) =>
    `${parentId ?? ''}::${title.trim().toLowerCase()}`;
  const activeDecksByParentAndTitle = new Map(
    decks.filter((d) => !d.deletedAt).map((d) => [makeDeckTitleKey(d.parentDeckId, d.title), d]),
  );

  checkAborted(signal);
  emitProgress(onProgress, 'IMPORTING', 18, `Processing decks (0/${orderedIncomingDecks.length})...`);
  const explicitlyClearedCategoryDeckIds = new Set<string>();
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
        (allDecksById.has(incomingDeck.parentDeckId) ? incomingDeck.parentDeckId : null)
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
      allDecksById.get(incomingDeck.id) ??
      (!incomingDeck.deletedAt
        ? activeDecksByParentAndTitle.get(makeDeckTitleKey(resolvedParentId, incomingDeck.title))
        : undefined);

    if (dup && strategy === 'SKIP') {
      if (includeCategorization && !dup.deletedAt) {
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
            allDecksById.set(updatedDup.id, updatedDup);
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
        const localLifeTs = Math.max(dup.updatedAt ?? 0, dup.deletedAt ?? 0);
        const incLifeTs = Math.max(incomingDeck.updatedAt ?? 0, incomingDeck.deletedAt ?? 0);
        const incomingDeckNewer = (incomingDeck.updatedAt ?? 0) > (dup.updatedAt ?? 0);
        const sameDeckUpdatedAt = (incomingDeck.updatedAt ?? 0) === (dup.updatedAt ?? 0);
        const nextDeletedAt =
          incLifeTs > localLifeTs
            ? (incomingDeck.deletedAt ?? null)
            : incLifeTs < localLifeTs
              ? (dup.deletedAt ?? null)
              : (incomingDeck.deletedAt ?? dup.deletedAt ?? null);
        const nextIsArchived =
          incLifeTs > localLifeTs ? Boolean(incomingDeck.isArchived) : Boolean(dup.isArchived);

        const nextTitle = incomingDeckNewer ? incomingDeck.title : dup.title;
        const nextDescription = incomingDeckNewer
          ? (incomingDeck.description ?? '')
          : sameDeckUpdatedAt
            ? (incomingDeck.description || dup.description)
            : dup.description;
        const nextParentDeckId = incomingDeckNewer
          ? resolvedParentId
          : (dup.parentDeckId ?? resolvedParentId);
        const nextIsPinned = incomingDeckNewer
          ? Boolean(incomingDeck.isPinned)
          : sameDeckUpdatedAt
            ? Boolean(dup.isPinned || incomingDeck.isPinned)
            : Boolean(dup.isPinned);
        const nextIsFavorite = incomingDeckNewer
          ? Boolean(incomingDeck.isFavorite)
          : sameDeckUpdatedAt
            ? Boolean(dup.isFavorite || incomingDeck.isFavorite)
            : Boolean(dup.isFavorite);
        const nextCategoryId = incomingDeckNewer
          ? (incomingDeck.categoryId == null ? null : (mappedCatId ?? dup.categoryId))
          : (dup.categoryId ?? mappedCatId);
        const nextProgramCategoryId = incomingDeckNewer
          ? (incomingDeck.programCategoryId == null ? null : (mappedProgramId ?? dup.programCategoryId ?? null))
          : (dup.programCategoryId ?? mappedProgramId ?? null);
        const nextCourseCategoryId = incomingDeckNewer
          ? (incomingDeck.courseCategoryId == null ? null : (mappedCourseId ?? dup.courseCategoryId ?? null))
          : (dup.courseCategoryId ?? mappedCourseId ?? null);
        const nextTopicCategoryId = incomingDeckNewer
          ? (incomingDeck.topicCategoryId == null ? null : (mappedTopicId ?? dup.topicCategoryId ?? null))
          : (dup.topicCategoryId ?? mappedTopicId ?? null);

        const mergedDeck: DeckEntity = {
          ...dup,
          title: nextTitle,
          description: nextDescription,
          categoryId: nextCategoryId,
          programCategoryId: nextProgramCategoryId,
          courseCategoryId: nextCourseCategoryId,
          topicCategoryId: nextTopicCategoryId,
          parentDeckId: nextParentDeckId,
          isMainDeck: incomingDeckNewer ? (nextParentDeckId === null) : (dup.isMainDeck || incomingDeck.isMainDeck),
          isPinned: nextIsPinned,
          isFavorite: nextIsFavorite,
          isArchived: nextIsArchived,
          lastStudiedAt:
            dup.lastStudiedAt != null && incomingDeck.lastStudiedAt != null
              ? Math.max(dup.lastStudiedAt, incomingDeck.lastStudiedAt)
              : dup.lastStudiedAt ?? incomingDeck.lastStudiedAt ?? null,
          updatedAt: Math.max(dup.updatedAt, incomingDeck.updatedAt, nextDeletedAt ?? 0),
          deletedAt: nextDeletedAt,
        };
        decks[idx] = mergedDeck;
        if (
          incomingDeckNewer &&
          !mergedDeck.categoryId &&
          !mergedDeck.programCategoryId &&
          !mergedDeck.courseCategoryId &&
          !mergedDeck.topicCategoryId
        ) {
          explicitlyClearedCategoryDeckIds.add(mergedDeck.id);
        }
        allDecksById.set(mergedDeck.id, mergedDeck);
        if (mergedDeck.deletedAt) {
          activeDecksById.delete(mergedDeck.id);
        } else {
          activeDecksById.set(mergedDeck.id, mergedDeck);
        }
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
      isFavorite: Boolean(incomingDeck.isFavorite),
      deletedAt: strategy === 'MERGE' ? (incomingDeck.deletedAt ?? null) : null,
    };
    deckIndexById.set(nextDeck.id, decks.length);
    decks.push(nextDeck);
    allDecksById.set(nextDeck.id, nextDeck);
    if (!nextDeck.deletedAt) {
      activeDecksById.set(nextDeck.id, nextDeck);
      activeDecksByParentAndTitle.set(makeDeckTitleKey(nextDeck.parentDeckId, nextDeck.title), nextDeck);
    }
    deckIdMap.set(incomingDeck.id, newDeckId);
    summary.decksAdded++;
  }

  // Merge cards using O(1) index maps so 100k+ card imports stay linear.
  // Index ALL existing cards by ID (including soft-deleted ones) so MERGE propagates tombstones/restores.
  const cardIdMap = new Map<string, string>();
  const existingCardIndexByKey = new Map<string, number>();
  const cardIndexById = new Map<string, number>();
  const contentWinningCardIds = new Set<string>();
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    cardIndexById.set(c.id, i);
    if (c.deletedAt) continue;
    const key = `${c.deckId}::${c.front.trim().toLowerCase()}::${c.back.trim().toLowerCase()}`;
    if (!existingCardIndexByKey.has(key)) {
      existingCardIndexByKey.set(key, i);
    }
  }

  const totalIncomingCards = payload.cards.length;
  emitProgress(onProgress, 'IMPORTING', 34, `Processing cards (0/${totalIncomingCards})...`);

  for (let cIdx = 0; cIdx < totalIncomingCards; cIdx++) {
    const rawIncomingCard = payload.cards[cIdx];
    const incomingCard: CardEntity = rawIncomingCard.typeMetadataJson
      ? {
          ...rawIncomingCard,
          typeMetadataJson: canonicalizeMcqTypeMetadataJson(
            rawIncomingCard.typeMetadataJson,
            rawIncomingCard.front,
          ),
        }
      : rawIncomingCard;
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
    const existingKeyIdx = !incomingCard.deletedAt ? existingCardIndexByKey.get(dupKey) : undefined;
    const matchedIdx = existingIdx !== undefined ? existingIdx : existingKeyIdx;
    const isDup = matchedIdx !== undefined;

    if (isDup && strategy !== 'KEEP_BOTH') {
      const prevCard = cards[matchedIdx];
      if (strategy === 'SKIP') {
        summary.cardsSkipped++;
        continue;
      }
      // Map incoming card ID to the retained local card ID (fixes broken FK remapping on content-matched duplicates)
      cardIdMap.set(incomingCard.id, prevCard.id);
      if (strategy === 'MERGE') {
        // Non-destructive deterministic merge: compare content, FSRS (including Undo/Revert), Cram, and MCQ studentEvidence independently (M-05, S-01)
        const prevFsrsTs =
          prevCard.fsrsStateUpdatedAt && prevCard.fsrsStateUpdatedAt > 0
            ? prevCard.fsrsStateUpdatedAt
            : (prevCard.lastReviewedAt ?? 0);
        const incFsrsTs =
          incomingCard.fsrsStateUpdatedAt && incomingCard.fsrsStateUpdatedAt > 0
            ? incomingCard.fsrsStateUpdatedAt
            : (incomingCard.lastReviewedAt ?? 0);
        const prevHasFsrs =
          prevFsrsTs > 0 || prevCard.reviewCount > 0 || prevCard.lastReviewedAt != null || prevCard.status !== 'NEW';
        const incHasFsrs =
          incFsrsTs > 0 || incomingCard.reviewCount > 0 || incomingCard.lastReviewedAt != null || incomingCard.status !== 'NEW';
        const useIncomingFsrs =
          incHasFsrs &&
          (!prevHasFsrs ||
            incFsrsTs > prevFsrsTs ||
            (incFsrsTs === prevFsrsTs && incomingCard.reviewCount > prevCard.reviewCount));

        const prevCramTs = prevCard.lastCramStudiedAt ?? 0;
        const incCramTs = incomingCard.lastCramStudiedAt ?? 0;
        const prevHasCram = prevCard.cramReviewCount > 0 || prevCard.lastCramStudiedAt != null || prevCard.cramDifficulty !== 'NONE';
        const incHasCram = incomingCard.cramReviewCount > 0 || incomingCard.lastCramStudiedAt != null || incomingCard.cramDifficulty !== 'NONE';
        const useIncomingCram =
          incHasCram &&
          (!prevHasCram ||
            incCramTs > prevCramTs ||
            (incCramTs === prevCramTs && incomingCard.cramReviewCount > prevCard.cramReviewCount));

        const prevContentTs =
          prevCard.contentUpdatedAt && prevCard.contentUpdatedAt > 0
            ? prevCard.contentUpdatedAt
            : (prevCard.updatedAt ?? 0);
        const incContentTs =
          incomingCard.contentUpdatedAt && incomingCard.contentUpdatedAt > 0
            ? incomingCard.contentUpdatedAt
            : (incomingCard.updatedAt ?? 0);
        const useIncomingContent = incContentTs > prevContentTs;
        if (useIncomingContent) {
          contentWinningCardIds.add(prevCard.id);
        }

        const mergedTypeMetadataJson = useIncomingContent
          ? mergeMcqStudentEvidencePreservingContent(
              incomingCard.typeMetadataJson,
              prevCard.typeMetadataJson,
            )
          : mergeMcqStudentEvidencePreservingContent(
              prevCard.typeMetadataJson,
              incomingCard.typeMetadataJson,
            );

        const prevLifeTs = Math.max(prevCard.updatedAt ?? 0, prevCard.deletedAt ?? 0);
        const incLifeTs = Math.max(incomingCard.updatedAt ?? 0, incomingCard.deletedAt ?? 0);
        const nextDeletedAt =
          incLifeTs > prevLifeTs
            ? (incomingCard.deletedAt ?? null)
            : incLifeTs < prevLifeTs
              ? (prevCard.deletedAt ?? null)
              : (incomingCard.deletedAt ?? prevCard.deletedAt ?? null);

        const nextLastReviewedAt = useIncomingFsrs ? incomingCard.lastReviewedAt : prevCard.lastReviewedAt;
        const nextLastCramStudiedAt = useIncomingCram ? incomingCard.lastCramStudiedAt : prevCard.lastCramStudiedAt;
        const nextContentUpdatedAt = Math.max(prevContentTs, useIncomingContent ? incContentTs : prevContentTs);
        const nextFsrsStateUpdatedAt = Math.max(prevFsrsTs, useIncomingFsrs ? incFsrsTs : prevFsrsTs);

        cards[matchedIdx] = {
          ...prevCard,
          ...(useIncomingContent
            ? {
                front: incomingCard.front,
                back: incomingCard.back,
                notes: incomingCard.notes,
                cardType: incomingCard.cardType,
              }
            : {}),
          typeMetadataJson: mergedTypeMetadataJson,
          ...(useIncomingFsrs
            ? {
                status: incomingCard.status,
                difficulty: incomingCard.difficulty,
                stability: incomingCard.stability,
                intervalDays: incomingCard.intervalDays,
                previousIntervalDays: incomingCard.previousIntervalDays,
                learningStepIndex: incomingCard.learningStepIndex,
                reviewCount: incomingCard.reviewCount,
                correctCount: incomingCard.correctCount,
                lapses: incomingCard.lapses,
                lastReviewedAt: incomingCard.lastReviewedAt,
                dueAt: incomingCard.dueAt,
              }
            : {}),
          ...(useIncomingCram
            ? {
                cramDifficulty: incomingCard.cramDifficulty,
                cramReviewCount: incomingCard.cramReviewCount,
                lastCramStudiedAt: incomingCard.lastCramStudiedAt,
              }
            : {}),
          id: prevCard.id,
          deckId: targetDeckId,
          isFavorite: Boolean(prevCard.isFavorite || incomingCard.isFavorite),
          categoryId:
            includeCategorization && incomingCard.categoryId
              ? categoryIdMap.get(incomingCard.categoryId) ?? prevCard.categoryId
              : prevCard.categoryId,
          contentUpdatedAt: nextContentUpdatedAt,
          fsrsStateUpdatedAt: nextFsrsStateUpdatedAt,
          updatedAt: Math.max(
            prevCard.updatedAt ?? 0,
            incomingCard.updatedAt ?? 0,
            nextContentUpdatedAt,
            nextFsrsStateUpdatedAt,
            nextLastReviewedAt ?? 0,
            nextLastCramStudiedAt ?? 0,
            nextDeletedAt ?? 0,
          ),
          deletedAt: nextDeletedAt,
        };
      }
      summary.cardsSkipped++;
      continue;
    }

    const targetDeckDeletedAt = allDecksById.get(targetDeckId)?.deletedAt ?? null;
    if (incomingCard.deletedAt != null && strategy !== 'MERGE') {
      continue;
    }
    if (targetDeckDeletedAt != null && strategy !== 'MERGE') {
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
      deletedAt:
        strategy === 'MERGE'
          ? (incomingCard.deletedAt ?? targetDeckDeletedAt ?? null)
          : null,
    };
    const nextIdx = cards.length;
    cardIndexById.set(newCardId, nextIdx);
    cards.push(nextCard);
    if (!nextCard.deletedAt && !existingCardIndexByKey.has(dupKey)) {
      existingCardIndexByKey.set(dupKey, nextIdx);
    }
    cardIdMap.set(incomingCard.id, newCardId);
    summary.cardsAdded++;
  }

  // Reconcile card images: when an incoming card won contentUpdatedAt during MERGE,
  // remove stale local images for that card first so image deletions (including removing
  // the last image) propagate cleanly across devices.
  if (strategy === 'MERGE' && contentWinningCardIds.size > 0) {
    let writeIdx = 0;
    for (let i = 0; i < cardImages.length; i++) {
      if (!contentWinningCardIds.has(cardImages[i].cardId)) {
        cardImages[writeIdx++] = cardImages[i];
      }
    }
    cardImages.length = writeIdx;
  }

  // Merge card images idempotently by ID and composite key (cardId, side, fileName) so repeated MERGEs never duplicate rows (M-04)
  const existingImgIds = new Set(cardImages.map((img) => img.id));
  const existingImgCompositeKeys = new Set(
    cardImages.map((img) => `${img.cardId}::${img.side}::${img.fileName}`),
  );
  for (const img of payload.cardImages) {
    const targetCardId = cardIdMap.get(img.cardId);
    if (!targetCardId) continue;
    const compositeKey = `${targetCardId}::${img.side}::${img.fileName}`;
    if (strategy !== 'KEEP_BOTH' && (existingImgIds.has(img.id) || existingImgCompositeKeys.has(compositeKey))) {
      continue;
    }
    const nextId = existingImgIds.has(img.id) ? createUuid() : img.id;
    cardImages.push({ ...img, id: nextId, cardId: targetCardId });
    existingImgIds.add(nextId);
    existingImgCompositeKeys.add(compositeKey);
  }

  // Merge deck notes with canonical SHA-256 contentHash deduplication and MERGE tombstone propagation
  const existingNoteHashesByDeck = new Map<string, Set<string>>();
  const noteIndexById = new Map<string, number>();
  for (let i = 0; i < deckNotes.length; i++) {
    const n = deckNotes[i];
    noteIndexById.set(n.id, i);
    if (n.deletedAt) continue;
    if (!existingNoteHashesByDeck.has(n.deckId)) {
      existingNoteHashesByDeck.set(n.deckId, new Set());
    }
    if (n.contentHash) existingNoteHashesByDeck.get(n.deckId)!.add(n.contentHash);
  }

  for (const incomingNote of payload.deckNotes) {
    const targetDeckId = deckIdMap.get(incomingNote.deckId);
    if (!targetDeckId) continue;
    const doc = decodeNoteDocument(incomingNote.contentJson);
    const hash = incomingNote.contentHash || (await computeNoteContentHash(incomingNote.title, doc));
    const deckHashes = existingNoteHashesByDeck.get(targetDeckId) ?? new Set<string>();
    const existingNoteIdx = noteIndexById.get(incomingNote.id);

    if (existingNoteIdx !== undefined && strategy !== 'KEEP_BOTH') {
      if (strategy === 'MERGE') {
        const existingNote = deckNotes[existingNoteIdx];
        const localTs = Math.max(existingNote.updatedAt ?? 0, existingNote.deletedAt ?? 0);
        const incTs = Math.max(incomingNote.updatedAt ?? 0, incomingNote.deletedAt ?? 0);
        if (incTs > localTs || (incTs === localTs && incomingNote.deletedAt != null && existingNote.deletedAt == null)) {
          deckNotes[existingNoteIdx] = {
            ...existingNote,
            ...incomingNote,
            id: existingNote.id,
            deckId: targetDeckId,
            contentHash: hash,
            updatedAt: Math.max(existingNote.updatedAt, incomingNote.updatedAt, incomingNote.deletedAt ?? 0),
            deletedAt: incomingNote.deletedAt ?? null,
          };
          if (!incomingNote.deletedAt) {
            deckHashes.add(hash);
            existingNoteHashesByDeck.set(targetDeckId, deckHashes);
          }
        }
      }
      summary.notesSkipped++;
      continue;
    }

    if (!incomingNote.deletedAt && deckHashes.has(hash) && strategy !== 'KEEP_BOTH') {
      summary.notesSkipped++;
      continue;
    }
    const targetDeckDeletedAt = allDecksById.get(targetDeckId)?.deletedAt ?? null;
    if (incomingNote.deletedAt != null && strategy !== 'MERGE') {
      continue;
    }
    if (targetDeckDeletedAt != null && strategy !== 'MERGE') {
      summary.notesSkipped++;
      continue;
    }
    const effectiveNoteDeletedAt =
      strategy === 'MERGE' ? (incomingNote.deletedAt ?? targetDeckDeletedAt ?? null) : null;
    const newNoteId = existingNoteIdx !== undefined ? createUuid() : incomingNote.id;
    noteIndexById.set(newNoteId, deckNotes.length);
    deckNotes.push({
      ...incomingNote,
      id: newNoteId,
      deckId: targetDeckId,
      contentHash: hash,
      deletedAt: effectiveNoteDeletedAt,
    });
    if (!effectiveNoteDeletedAt) {
      deckHashes.add(hash);
      existingNoteHashesByDeck.set(targetDeckId, deckHashes);
    }
    summary.notesAdded++;
  }

  // Merge review history with stable ID preservation and deterministic tombstone (`deletedAt`) propagation.
  // Policy: for an immutable review event ID, deletion tombstones propagate monotonically (deletedAt != null wins)
  // so reverted reviews never resurrect on sync/re-import and repeated imports remain idempotent.
  const existingHistoryIndexById = new Map<string, number>();
  for (let i = 0; i < reviewHistory.length; i++) {
    existingHistoryIndexById.set(reviewHistory[i].id, i);
  }
  for (const h of payload.reviewHistory) {
    const targetDeckId = deckIdMap.get(h.deckId);
    const targetCardId = cardIdMap.get(h.cardId);
    if (!targetDeckId || !targetCardId) continue;

    const existingIdx = existingHistoryIndexById.get(h.id);
    if (existingIdx !== undefined) {
      const existingRow = reviewHistory[existingIdx];
      if (strategy === 'KEEP_BOTH' && existingRow.cardId !== targetCardId) {
        const clonedId = createUuid();
        existingHistoryIndexById.set(clonedId, reviewHistory.length);
        reviewHistory.push({
          ...h,
          id: clonedId,
          deckId: targetDeckId,
          cardId: targetCardId,
          ...(typeof h.reviewType === 'string' ? { reviewType: normalizeReviewType(h.reviewType) } : {}),
        });
        if (h.deletedAt == null) {
          summary.historyRestored++;
        }
        continue;
      }
      // Propagate tombstone if incoming carries a deletion timestamp and existing is still active (or older tombstone)
      if (
        h.deletedAt != null &&
        (existingRow.deletedAt == null || h.deletedAt > existingRow.deletedAt)
      ) {
        reviewHistory[existingIdx] = {
          ...existingRow,
          deletedAt: h.deletedAt,
        };
      }
      // Backfill additive reviewedLocalDate if missing on existing row
      if (!existingRow.reviewedLocalDate && h.reviewedLocalDate) {
        reviewHistory[existingIdx] = {
          ...reviewHistory[existingIdx],
          reviewedLocalDate: h.reviewedLocalDate,
        };
      }
      continue;
    }

    existingHistoryIndexById.set(h.id, reviewHistory.length);
    reviewHistory.push({
      ...h,
      deckId: targetDeckId,
      cardId: targetCardId,
      ...(typeof h.reviewType === 'string' ? { reviewType: normalizeReviewType(h.reviewType) } : {}),
    });
    if (h.deletedAt == null) {
      summary.historyRestored++;
    }
  }

  // Merge Cram sessions & question states with ID remapping (deduplicated by ID, newer updatedAt wins;
  // KEEP_BOTH mints fresh UUIDs for colliding sessions and question states so duplicate copies retain Cram data).
  const cramSessions: CramSessionEntity[] = [...(existing.cramSessions ?? [])];
  const cramSessionIdxById = new Map<string, number>();
  for (let i = 0; i < cramSessions.length; i++) cramSessionIdxById.set(cramSessions[i].id, i);
  const cramSessionIdMap = new Map<string, string>();
  const remapCardOrderJson = (raw: string | undefined): string | undefined => {
    if (!raw) return raw;
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return raw;
      return JSON.stringify(parsed.map((cid) => (typeof cid === 'string' ? (cardIdMap.get(cid) ?? cid) : cid)));
    } catch {
      return raw;
    }
  };
  for (const incomingSession of payload.cramSessions ?? []) {
    const targetDeckId = deckIdMap.get(incomingSession.deckId);
    if (!targetDeckId) continue;
    const existingIdx = cramSessionIdxById.get(incomingSession.id);
    if (existingIdx !== undefined) {
      if (strategy === 'KEEP_BOTH') {
        const nextId = createUuid();
        cramSessionIdxById.set(nextId, cramSessions.length);
        cramSessions.push({
          ...incomingSession,
          id: nextId,
          deckId: targetDeckId,
          cardIdsOrderJson: remapCardOrderJson(incomingSession.cardIdsOrderJson),
        });
        cramSessionIdMap.set(incomingSession.id, nextId);
        continue;
      }
      cramSessionIdMap.set(incomingSession.id, cramSessions[existingIdx].id);
      if (
        strategy === 'MERGE' &&
        (incomingSession.updatedAt ?? 0) > (cramSessions[existingIdx].updatedAt ?? 0)
      ) {
        cramSessions[existingIdx] = {
          ...incomingSession,
          id: cramSessions[existingIdx].id,
          deckId: targetDeckId,
          cardIdsOrderJson: remapCardOrderJson(incomingSession.cardIdsOrderJson),
        };
      }
      continue;
    }
    const nextId = incomingSession.id;
    cramSessionIdxById.set(nextId, cramSessions.length);
    cramSessions.push({
      ...incomingSession,
      id: nextId,
      deckId: targetDeckId,
      cardIdsOrderJson: remapCardOrderJson(incomingSession.cardIdsOrderJson),
    });
    cramSessionIdMap.set(incomingSession.id, nextId);
  }

  const cramQuestionStates: CramQuestionStateEntity[] = [...(existing.cramQuestionStates ?? [])];
  const cramStateIdxById = new Map<string, number>();
  const cramStateIdxByCompositeKey = new Map<string, number>();
  for (let i = 0; i < cramQuestionStates.length; i++) {
    const qs = cramQuestionStates[i];
    cramStateIdxById.set(qs.id, i);
    cramStateIdxByCompositeKey.set(`${qs.sessionId}::${qs.cardId}`, i);
  }
  for (const incomingState of payload.cramQuestionStates ?? []) {
    const targetSessionId =
      cramSessionIdMap.get(incomingState.sessionId) ??
      (cramSessionIdxById.has(incomingState.sessionId) ? incomingState.sessionId : null);
    const targetCardId = cardIdMap.get(incomingState.cardId);
    if (!targetSessionId || !targetCardId) continue;
    const legacyRecord = incomingState as CramQuestionStateEntity & { deckId?: unknown };
    const rawSourceDeckId: string | null =
      typeof incomingState.sourceDeckId === 'string' && incomingState.sourceDeckId.length > 0
        ? incomingState.sourceDeckId
        : typeof legacyRecord.deckId === 'string' && legacyRecord.deckId.length > 0
          ? legacyRecord.deckId
          : null;
    const mappedSourceDeckId = rawSourceDeckId ? (deckIdMap.get(rawSourceDeckId) ?? rawSourceDeckId) : null;
    const normalizedState: CramQuestionStateEntity = {
      ...incomingState,
      sessionId: targetSessionId,
      cardId: targetCardId,
      sourceDeckId: mappedSourceDeckId ?? undefined,
    };
    const compositeKey = `${targetSessionId}::${targetCardId}`;
    const existingByIdIdx = cramStateIdxById.get(incomingState.id);
    const existingByCompositeIdx = cramStateIdxByCompositeKey.get(compositeKey);
    const existingIdx = existingByIdIdx !== undefined ? existingByIdIdx : existingByCompositeIdx;
    if (existingIdx !== undefined) {
      if (strategy === 'KEEP_BOTH' && existingByCompositeIdx === undefined) {
        const nextStateId = createUuid();
        const nextPos = cramQuestionStates.length;
        cramStateIdxById.set(nextStateId, nextPos);
        cramStateIdxByCompositeKey.set(compositeKey, nextPos);
        cramQuestionStates.push({ ...normalizedState, id: nextStateId });
        continue;
      }
      if (
        strategy === 'MERGE' &&
        (incomingState.updatedAt ?? 0) > (cramQuestionStates[existingIdx].updatedAt ?? 0)
      ) {
        cramQuestionStates[existingIdx] = {
          ...normalizedState,
          id: cramQuestionStates[existingIdx].id,
        };
      }
      continue;
    }
    const nextPos = cramQuestionStates.length;
    cramStateIdxById.set(incomingState.id, nextPos);
    cramStateIdxByCompositeKey.set(compositeKey, nextPos);
    cramQuestionStates.push(normalizedState);
  }

  // Merge Diagnostic assessments & question results (deduplicated by ID)
  const diagnosticAssessments: DiagnosticAssessmentEntity[] = [...(existing.diagnosticAssessments ?? [])];
  const diagAssessmentIdxById = new Map<string, number>();
  for (let i = 0; i < diagnosticAssessments.length; i++) {
    diagAssessmentIdxById.set(diagnosticAssessments[i].id, i);
  }
  for (const incomingDiag of payload.diagnosticAssessments ?? []) {
    const existingIdx = diagAssessmentIdxById.get(incomingDiag.id);
    if (existingIdx !== undefined) {
      if (
        strategy === 'MERGE' &&
        (incomingDiag.updatedAt ?? incomingDiag.completedAt ?? 0) >
          (diagnosticAssessments[existingIdx].updatedAt ?? diagnosticAssessments[existingIdx].completedAt ?? 0)
      ) {
        diagnosticAssessments[existingIdx] = { ...incomingDiag };
      }
      continue;
    }
    diagAssessmentIdxById.set(incomingDiag.id, diagnosticAssessments.length);
    diagnosticAssessments.push({ ...incomingDiag });
  }

  const diagnosticQuestionResults: DiagnosticQuestionResultEntity[] = [
    ...(existing.diagnosticQuestionResults ?? []),
  ];
  const diagResultIds = new Set(diagnosticQuestionResults.map((r) => r.id));
  for (const incomingRes of payload.diagnosticQuestionResults ?? []) {
    if (diagResultIds.has(incomingRes.id)) continue;
    const rawDeckId = incomingRes.sourceDeckId ?? incomingRes.deckId ?? null;
    const mappedDeckId = rawDeckId ? (deckIdMap.get(rawDeckId) ?? rawDeckId) : null;
    const mappedCardId = cardIdMap.get(incomingRes.cardId) ?? incomingRes.cardId;
    const rawCatSnap =
      typeof incomingRes.categoryIdSnapshot === 'string' ? incomingRes.categoryIdSnapshot : null;
    const mappedCatSnap = rawCatSnap ? (categoryIdMap.get(rawCatSnap) ?? rawCatSnap) : null;
    diagnosticQuestionResults.push({
      ...incomingRes,
      sourceDeckId: mappedDeckId,
      ...(incomingRes.deckId !== undefined ? { deckId: mappedDeckId } : {}),
      ...(rawCatSnap !== null ? { categoryIdSnapshot: mappedCatSnap } : {}),
      cardId: mappedCardId,
    });
    diagResultIds.add(incomingRes.id);
  }

  // Merge persistent Activity logs (deduplicated by ID)
  const activityLogs: ActivityLogEntity[] = [...(existing.activityLogs ?? [])];
  const activityLogIds = new Set(activityLogs.map((l) => l.id));
  for (const incomingLog of payload.activityLogs ?? []) {
    if (activityLogIds.has(incomingLog.id)) continue;
    activityLogs.push({
      ...incomingLog,
      deckId: incomingLog.deckId ? (deckIdMap.get(incomingLog.deckId) ?? incomingLog.deckId) : null,
    });
    activityLogIds.add(incomingLog.id);
  }

  // Merge ONLY allowlisted portable settings (never overwriting receiving device's theme/textScale/timer/local config)
  let nextSettings = { ...existing.settings };
  if (Array.isArray(payload.settings) && payload.settings.length > 0) {
    const incomingSettingsMap = new Map<string, string>();
    for (const entry of payload.settings) {
      if (entry && PORTABLE_SETTING_KEYS.has(entry.key) && typeof entry.value === 'string') {
        const canonicalKey =
          entry.key === LEGACY_PORTABLE_SETTING_KEY_SCHEDULING
            ? PORTABLE_SETTING_KEY_SCHEDULING
            : entry.key === LEGACY_PORTABLE_SETTING_KEY_SCHEDULING_UPDATED_AT
              ? PORTABLE_SETTING_KEY_SCHEDULING_UPDATED_AT
              : entry.key;
        if (!incomingSettingsMap.has(canonicalKey) || entry.key === canonicalKey) {
          incomingSettingsMap.set(canonicalKey, entry.value);
        }
      }
    }
    const rawSched = incomingSettingsMap.get(PORTABLE_SETTING_KEY_SCHEDULING);
    if (rawSched) {
      try {
        const parsedSched = sanitizeRecallSchedulingSettings(JSON.parse(rawSched));
        const incomingSchedUpdatedAt = Number(
          incomingSettingsMap.get(PORTABLE_SETTING_KEY_SCHEDULING_UPDATED_AT) ?? 0,
        );
        const existingSchedUpdatedAt = existing.settings.schedulingSettingsUpdatedAt ?? 0;
        const shouldAdoptScheduling =
          !existing.settings.schedulingSettings ||
          (strategy === 'MERGE' && incomingSchedUpdatedAt >= existingSchedUpdatedAt) ||
          (existingSchedUpdatedAt === 0 && incomingSchedUpdatedAt > 0);
        if (shouldAdoptScheduling) {
          nextSettings = {
            ...nextSettings,
            schedulingSettings: parsedSched,
            schedulingSettingsUpdatedAt: Math.max(
              existingSchedUpdatedAt,
              Number.isFinite(incomingSchedUpdatedAt) ? incomingSchedUpdatedAt : 0,
            ),
          };
        }
      } catch {
        // Ignore malformed incoming scheduling JSON
      }
    }
    const rawDiagAt = incomingSettingsMap.get(PORTABLE_SETTING_KEY_DIAGNOSTIC_LAST_AT);
    if (rawDiagAt) {
      const parsedDiagAt = Number(rawDiagAt);
      if (Number.isFinite(parsedDiagAt) && parsedDiagAt > (nextSettings.lastDiagnosticAt ?? 0)) {
        nextSettings = { ...nextSettings, lastDiagnosticAt: parsedDiagAt };
      }
    }
  }

  // Merge FSRS parameter sets non-destructively (preserve historical sets, single active set,
  // and activate incoming active custom/newer parameter sets so optimized FSRS-6 weights sync across devices).
  const mergedCandidates: FsrsParameterSetEntity[] =
    Array.isArray(existing.fsrsParameterSets) && existing.fsrsParameterSets.length > 0
      ? existing.fsrsParameterSets.map((p) => ({ ...p, parameters: [...p.parameters] }))
      : [];
  const existingParamSetIdxById = new Map<string, number>();
  for (let i = 0; i < mergedCandidates.length; i++) {
    existingParamSetIdxById.set(mergedCandidates[i].parameterSetId, i);
  }
  if (Array.isArray(payload.fsrsParameterSets)) {
    const localActive = mergedCandidates.find((p) => p.isActive) ?? null;
    const incomingActiveWinner = payload.fsrsParameterSets
      .filter((s) => s?.parameterSetId && Boolean(s.isActive))
      .reduce<FsrsParameterSetEntity | null>((best, cur) => {
        if (!best) return cur;
        const bestTime = best.activatedAt ?? best.createdAt ?? 0;
        const curTime = cur.activatedAt ?? cur.createdAt ?? 0;
        return curTime > bestTime ? cur : best;
      }, null);

    for (const incomingSet of payload.fsrsParameterSets) {
      if (!incomingSet?.parameterSetId || existingParamSetIdxById.has(incomingSet.parameterSetId)) {
        continue;
      }
      existingParamSetIdxById.set(incomingSet.parameterSetId, mergedCandidates.length);
      mergedCandidates.push({
        ...incomingSet,
        parameters: Array.isArray(incomingSet.parameters) ? [...incomingSet.parameters] : [],
        isActive: false,
      });
    }

    if (incomingActiveWinner) {
      const localActiveTs = localActive ? (localActive.activatedAt ?? localActive.createdAt ?? 0) : -1;
      const incomingActiveTs =
        incomingActiveWinner.activatedAt ?? incomingActiveWinner.createdAt ?? 0;
      const shouldActivateIncoming =
        !localActive ||
        (strategy === 'MERGE' &&
          ((localActive.parameterSetId === DEFAULT_PARAMETER_SET_ID &&
            incomingActiveWinner.parameterSetId !== DEFAULT_PARAMETER_SET_ID) ||
            incomingActiveTs > localActiveTs));

      if (shouldActivateIncoming) {
        for (let i = 0; i < mergedCandidates.length; i++) {
          const isWinner =
            mergedCandidates[i].parameterSetId === incomingActiveWinner.parameterSetId;
          mergedCandidates[i] = {
            ...mergedCandidates[i],
            isActive: isWinner,
            ...(isWinner
              ? {
                  activatedAt: Math.max(
                    mergedCandidates[i].activatedAt ?? 0,
                    incomingActiveTs,
                  ),
                }
              : {}),
          };
        }
      }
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
    if (deck.deletedAt) continue;
    const isExplicitlyClearedMerged = explicitlyClearedCategoryDeckIds.has(deck.id);
    if (existingDeckIdSet.has(deck.id) && !isExplicitlyClearedMerged) continue;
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
    if (isExplicitlyClearedMerged || (!hasValidMeta && !hasValidCat)) {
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
    settings: nextSettings,
    categories,
    decks,
    cards,
    cardImages,
    deckNotes,
    reviewHistory,
    cramSessions,
    cramQuestionStates,
    diagnosticAssessments,
    diagnosticQuestionResults,
    activityLogs,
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
