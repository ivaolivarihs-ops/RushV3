export type RushThemeKey =
  | 'soft_apricot'
  | 'light_glossy_pink'
  | 'platinum_slate'
  | 'deep_burgundy'
  | 'muted_violet'
  | 'dark_amethyst'
  | 'dark_glassy_gloss';

export type CardType = 'BASIC' | 'CLOZE' | 'MULTIPLE_CHOICE';
export type StudyCardFilter = 'FLASHCARDS' | 'MCQ';
export type CardStatus = 'NEW' | 'LEARNING' | 'REVIEW' | 'RELEARNING';
export type CramDifficulty = 'NONE' | 'EASY' | 'MODERATE' | 'DIFFICULT';
export type ReviewRating = 'AGAIN' | 'HARD' | 'GOOD' | 'EASY';
export type DeckSourceType = 'LOCAL' | 'QUIZLET' | 'BACKUP';
export type CategoryLevel = 'GENERAL' | 'PROGRAM' | 'COURSE' | 'TOPIC';

export function normalizeCategoryLevel(raw: unknown): CategoryLevel {
  if (typeof raw !== 'string') return 'GENERAL';
  const upper = raw.trim().toUpperCase();
  if (upper === 'PROGRAM') return 'PROGRAM';
  if (upper === 'COURSE') return 'COURSE';
  if (upper === 'TOPIC') return 'TOPIC';
  return 'GENERAL';
}

export type HierarchyLevel =
  | 'PROGRAM'
  | 'COURSE'
  | 'MAJOR_TOPIC'
  | 'SUBTOPIC'
  | 'SPECIFIC_LEARNING_AREA'
  | 'UNCLASSIFIED';

export type CategorizationSource = 'AUTO' | 'MANUAL' | 'CONFIRMED' | 'UNCATEGORIZED' | 'NORMAL';

export const HIERARCHY_METADATA_SCHEMA_VERSION = 2;

export const HIERARCHY_LEVEL_ORDER: readonly Exclude<HierarchyLevel, 'UNCLASSIFIED'>[] = [
  'PROGRAM',
  'COURSE',
  'MAJOR_TOPIC',
  'SUBTOPIC',
  'SPECIFIC_LEARNING_AREA',
];

export const HIERARCHY_LEVEL_LABELS: Record<HierarchyLevel, string> = {
  PROGRAM: 'Program',
  COURSE: 'Course',
  MAJOR_TOPIC: 'Major Topic',
  SUBTOPIC: 'Subtopic',
  SPECIFIC_LEARNING_AREA: 'Specific Learning Area',
  UNCLASSIFIED: 'Unclassified',
};

export function normalizeHierarchyLevel(raw: unknown): HierarchyLevel {
  if (typeof raw !== 'string') return 'UNCLASSIFIED';
  const upper = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (upper === 'PROGRAM') return 'PROGRAM';
  if (upper === 'COURSE') return 'COURSE';
  if (upper === 'MAJOR_TOPIC' || upper === 'TOPIC') return 'MAJOR_TOPIC';
  if (upper === 'SUBTOPIC') return 'SUBTOPIC';
  if (upper === 'SPECIFIC_LEARNING_AREA' || upper === 'LEARNING_AREA') {
    return 'SPECIFIC_LEARNING_AREA';
  }
  return 'UNCLASSIFIED';
}

export interface HierarchyNodeRef {
  id: string;
  label: string;
  level: Exclude<HierarchyLevel, 'UNCLASSIFIED'>;
  categoryId?: string | null;
}

export interface DeckCategorizationRecord {
  deckId: string;
  assignedLevel: HierarchyLevel;
  parentDeckId: string | null;
  source: CategorizationSource;
  isManualOverride: boolean;
  confidence: number;
  reason: string;
  program: HierarchyNodeRef | null;
  course: HierarchyNodeRef | null;
  majorTopic: HierarchyNodeRef | null;
  subtopic: HierarchyNodeRef | null;
  specificLearningArea: HierarchyNodeRef | null;
  categoryIds: {
    categoryId: string | null;
    programCategoryId: string | null;
    courseCategoryId: string | null;
    topicCategoryId: string | null;
  };
  updatedAt: number;
  confirmedAt?: number | null;
}

export interface HierarchicalCategorizationMetadata {
  schemaVersion: number;
  generatedAt: number;
  records: Record<string, DeckCategorizationRecord>;
}

export type NoteBlockType =
  | 'HEADING'
  | 'PARAGRAPH'
  | 'BULLET_LIST'
  | 'NUMBERED_LIST'
  | 'BLOCKQUOTE'
  | 'CODE_BLOCK'
  | 'DIVIDER'
  | 'TABLE'
  | 'IMAGE'
  | 'DOCUMENT';

export type NoteTextAlign = 'LEFT' | 'CENTER' | 'RIGHT';

export type AnswerProvenance =
  | 'IMPORTED_KEY'
  | 'MANUALLY_VERIFIED'
  | 'STUDENT_EVIDENCE'
  | 'UNRESOLVED'
  | 'CONFLICTING';

export interface ChoiceEvidenceRecord {
  choiceId: string;
  fingerprint: string;
  rightCount: number;
  wrongCount: number;
  lastMarkedAt: number;
  lastOutcome: 'RIGHT' | 'WRONG';
}

export interface ComboEvidenceRecord {
  comboKey: string;
  choiceIds: string[];
  fingerprints: string[];
  rightCount: number;
  wrongCount: number;
  lastMarkedAt: number;
  lastOutcome: 'RIGHT' | 'WRONG';
}

export interface McqStudentEvidence {
  singleByKey?: Record<string, ChoiceEvidenceRecord>;
  multiByCombo?: Record<string, ComboEvidenceRecord>;
  totalRightJudgments?: number;
  totalWrongJudgments?: number;
  totalUnselectedJudgments?: number;
  lastJudgedAt?: number | null;
  derivedStatus?: 'STUDENT_EVIDENCE' | 'UNRESOLVED' | 'CONFLICTING';
}

export interface McqChoice {
  label: string;
  text: string;
  /** Stable identifier independent of choice ordering */
  choiceId?: string;
  /** Content fingerprint matching Android McqAdaptiveEngine.choiceFingerprint() */
  fingerprint?: string;
}

export interface CardTypeMetadata {
  manualOverride?: boolean;
  mcq?: {
    question?: string;
    choices: McqChoice[];
    correctLabel: string;
    /** Cross-platform alias synchronized with Android McqMetadata.correctAnswer */
    correctAnswer?: string | null;
    rationale?: string;
    /** Raw imported answer key kept strictly separate from student evidence */
    importedCorrectAnswer?: string | null;
    importedCorrectLabels?: string[];
    /** Explicitly verified answer labels set by the student in editor */
    manuallyVerifiedLabels?: string[];
    /** Detected or persisted multi-select (SATA) flag */
    isMultiSelect?: boolean;
    /** Optional manual override: true=SATA, false=Single, null/undefined=Auto */
    multiSelectOverride?: boolean | null;
    answerStatus?: AnswerProvenance;
    studentEvidence?: McqStudentEvidence;
    [extraKey: string]: unknown;
  };
}

export interface CategoryEntity {
  id: string;
  name: string;
  parentCategoryId: string | null;
  /** Hierarchical tier matching Android CategoryLevel (PROGRAM -> COURSE -> TOPIC | GENERAL) */
  level?: CategoryLevel;
  description: string;
  colorHex: string;
  isPinned?: boolean;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export type TransferProgressPhase =
  | 'IDLE'
  | 'READING'
  | 'PROCESSING'
  | 'IMPORTING'
  | 'EXPORTING'
  | 'FINALIZING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface TransferProgressState {
  phase: TransferProgressPhase;
  percent: number;
  detail: string;
}

export interface DeckEntity {
  id: string;
  title: string;
  description: string;
  categoryId: string | null;
  /** Explicit Program, Course, and Topic assignments matching Android v4 schema */
  programCategoryId?: string | null;
  courseCategoryId?: string | null;
  topicCategoryId?: string | null;
  parentDeckId: string | null;
  isMainDeck: boolean;
  coverIcon: string;
  sourceType: DeckSourceType;
  sourceUrl: string | null;
  isPinned: boolean;
  isFavorite: boolean;
  isArchived: boolean;
  sortOrder: number;
  /** Android deck activity feed cutoff timestamp preserved across cross-platform round-trips */
  activityClearedAt?: number | null;
  createdAt: number;
  updatedAt: number;
  lastStudiedAt: number | null;
  deletedAt: number | null;
}

export interface CardEntity {
  id: string;
  deckId: string;
  front: string;
  back: string;
  notes: string;
  categoryId: string | null;
  cardType: CardType;
  typeMetadataJson: string | null;
  isFavorite: boolean;
  cramDifficulty: CramDifficulty;
  cramReviewCount: number;
  lastCramStudiedAt: number | null;
  status: CardStatus;
  difficulty: number;
  stability: number;
  intervalDays: number;
  previousIntervalDays: number;
  learningStepIndex: number;
  reviewCount: number;
  correctCount: number;
  lapses: number;
  lastReviewedAt: number | null;
  dueAt: number | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  /** Last timestamp when card text/type/category/metadata content was edited (isolated from FSRS/Cram reviews, M-05) */
  contentUpdatedAt?: number;
  /** Last timestamp when FSRS scheduling state changed, including Recall review and Undo/Revert (S-01) */
  fsrsStateUpdatedAt?: number;
  deletedAt: number | null;
}

export interface CardImageEntity {
  id: string;
  cardId: string;
  side: 'FRONT' | 'BACK';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  sortOrder: number;
  createdAt: number;
}

export type ReviewType = 'SCHEDULED' | 'CRAM' | 'DIAGNOSTIC';
export type FsrsParameterSetSource = 'DEFAULT' | 'PERSONALIZED';

export const DEFAULT_SCHEDULER_VERSION = 'FSRS-6-v1';
export const DEFAULT_PARAMETER_SET_ID = 'default_fsrs6_v1';
export const DEFAULT_FSRS6_ALGORITHM_NAME = 'FSRS-6';

/**
 * Distinct scheduler metadata for the Web client's fixed-interval placeholder reviewer
 * (0.01d / 1d / 4d / 9d), so Web reviews are never mislabeled as genuine FSRS-6 execution.
 */
export const WEB_PLACEHOLDER_SCHEDULER_VERSION = 'WEB-FIXED-v1';
export const WEB_PLACEHOLDER_PARAMETER_SET_ID = 'web_fixed_placeholder_v1';

/** Exact official FSRS4Anki v6.1.3 (FSRS-6, 21-parameter) default weights matching Android FsrsScheduler.W */
export const DEFAULT_FSRS6_PARAMETERS: readonly number[] = [
  0.212, 1.2931, 2.3065, 8.2956,
  6.4133, 0.8334, 3.0194, 0.001,
  1.8722, 0.1666, 0.796,
  1.4835, 0.0614, 0.2629, 1.6483,
  0.6014, 1.8729,
  0.5425, 0.0912, 0.0658,
  0.1542,
];

export function normalizeReviewType(raw: unknown): ReviewType {
  if (typeof raw !== 'string') return 'SCHEDULED';
  const upper = raw.trim().toUpperCase();
  if (upper === 'CRAM') return 'CRAM';
  if (upper === 'DIAGNOSTIC') return 'DIAGNOSTIC';
  // Legacy RECALL and unknown values map safely to SCHEDULED without discarding history
  return 'SCHEDULED';
}

export interface FsrsParameterSetEntity {
  parameterSetId: string;
  schedulerVersion: string;
  algorithmName: string;
  parameters: number[];
  source: FsrsParameterSetSource;
  createdAt: number;
  activatedAt: number | null;
  isActive: boolean;
}

export function createDefaultFsrsParameterSet(timestamp = Date.now()): FsrsParameterSetEntity {
  return {
    parameterSetId: DEFAULT_PARAMETER_SET_ID,
    schedulerVersion: DEFAULT_SCHEDULER_VERSION,
    algorithmName: DEFAULT_FSRS6_ALGORITHM_NAME,
    parameters: [...DEFAULT_FSRS6_PARAMETERS],
    source: 'DEFAULT',
    createdAt: timestamp,
    activatedAt: timestamp,
    isActive: true,
  };
}

/**
 * Enforces the single-active-parameter-set invariant while preserving every
 * historical parameter set and never overwriting existing parameter weights.
 */
export function normalizeFsrsParameterSets(
  sets: readonly FsrsParameterSetEntity[] | undefined,
  timestamp = Date.now(),
): FsrsParameterSetEntity[] {
  if (!Array.isArray(sets) || sets.length === 0) {
    return [createDefaultFsrsParameterSet(timestamp)];
  }
  const seen = new Set<string>();
  const deduped: FsrsParameterSetEntity[] = [];
  for (const item of sets) {
    if (!item?.parameterSetId || seen.has(item.parameterSetId)) continue;
    seen.add(item.parameterSetId);
    deduped.push({
      ...item,
      parameters: Array.isArray(item.parameters) ? [...item.parameters] : [],
    });
  }
  if (deduped.length === 0) {
    return [createDefaultFsrsParameterSet(timestamp)];
  }
  const activeCandidates = deduped.filter((s) => s.isActive);
  let activeId: string;
  if (activeCandidates.length >= 1) {
    const winner = activeCandidates.reduce((best, cur) => {
      const bestTime = best.activatedAt ?? best.createdAt ?? 0;
      const curTime = cur.activatedAt ?? cur.createdAt ?? 0;
      if (curTime > bestTime) return cur;
      if (curTime === bestTime && (cur.createdAt ?? 0) > (best.createdAt ?? 0)) return cur;
      return best;
    });
    activeId = winner.parameterSetId;
  } else {
    const existingDefault = deduped.find((s) => s.parameterSetId === DEFAULT_PARAMETER_SET_ID);
    if (existingDefault) {
      activeId = existingDefault.parameterSetId;
    } else {
      const created = createDefaultFsrsParameterSet(timestamp);
      deduped.push(created);
      activeId = created.parameterSetId;
    }
  }
  return deduped.map((s) => ({
    ...s,
    isActive: s.parameterSetId === activeId,
    activatedAt: s.parameterSetId === activeId ? (s.activatedAt ?? timestamp) : s.activatedAt,
  }));
}

export interface ReviewHistoryEntity {
  id: string;
  cardId: string;
  deckId: string;
  rating: ReviewRating;
  previousIntervalDays: number;
  newIntervalDays: number;
  dueAt: number | null;
  difficultyAfter: number;
  stabilityAfter: number;
  reviewedAt: number;
  /** Local calendar day (YYYY-MM-DD) captured at review time so heatmap dates never drift across timezones */
  reviewedLocalDate?: string | null;
  sessionId: string;
  durationMs: number;
  deletedAt: number | null;
  /** Additive FSRS-6 metadata (optional for backward compatibility with legacy records) */
  reviewType?: ReviewType;
  schedulerVersion?: string;
  parameterSetId?: string;
  /** Transaction ID when soft-deleted as a compensating tombstone by Revert */
  revertedTxId?: string;
}

export interface CramSessionEntity {
  id: string;
  deckId: string;
  difficultyFilterKey?: string;
  cardFilterKey?: string;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED' | string;
  cardIdsOrderJson?: string;
  currentIndex?: number;
  totalQuestions?: number;
  answeredCount?: number;
  correctCount?: number;
  incorrectCount?: number;
  rightCount?: number;
  wrongCount?: number;
  skippedCount?: number;
  accuracyPercent?: number;
  scorePercent?: number;
  startedAt?: number;
  completedAt?: number | null;
  updatedAt: number;
  [extraKey: string]: unknown;
}

export interface CramQuestionStateEntity {
  id: string;
  sessionId: string;
  cardId: string;
  orderIndex: number;
  selectedChoiceLabel?: string | null;
  selectedChoicesJson?: string | null;
  submittedAnswerText?: string | null;
  isRationaleRevealed?: boolean;
  isRevealed?: boolean;
  evaluation: 'UNRATED' | 'RIGHT' | 'WRONG' | string;
  isSkipped?: boolean;
  evaluatedAt?: number | null;
  answeredAt?: number | null;
  updatedAt: number;
  [extraKey: string]: unknown;
}

export interface DiagnosticAssessmentEntity {
  id: string;
  startedAt?: number;
  completedAt?: number | null;
  status?: string;
  totalQuestions?: number;
  correctCount?: number;
  incorrectCount?: number;
  unansweredCount?: number;
  accuracyPercent?: number;
  totalDurationMs?: number;
  updatedAt?: number;
  [extraKey: string]: unknown;
}

export interface DiagnosticQuestionResultEntity {
  id: string;
  assessmentId: string;
  orderIndex?: number;
  cardId: string;
  /** Canonical Android/Web field name for the card's deck ID at diagnostic time (C-01) */
  sourceDeckId?: string | null;
  /** Legacy Web alias retained read-only for backward compatibility with older archives */
  deckId?: string | null;
  categoryIdSnapshot?: string | null;
  isCorrect?: boolean;
  answeredAt?: number | null;
  [extraKey: string]: unknown;
}

export interface ActivityLogEntity {
  id: string;
  type: string;
  itemName?: string;
  deckId?: string | null;
  deckPath?: string | null;
  details?: string;
  timestamp: number;
  [extraKey: string]: unknown;
}

export interface PortableSettingEntry {
  key: string;
  value: string;
}

export interface NoteBlock {
  id: string;
  type: NoteBlockType;
  text: string;
  headingLevel: number;
  align: NoteTextAlign;
  tableRows: string[][];
  tableColumnWidthsDp: number[];
  displayWidthFraction: number;
  attachmentFileName?: string | null;
  attachmentDisplayName?: string | null;
  attachmentMimeType?: string | null;
  attachmentSizeBytes: number;
  attachmentSha256?: string | null;
  imageWidth: number;
  imageHeight: number;
}

export interface NoteRichDocument {
  version: number;
  blocks: NoteBlock[];
}

export interface DeckNoteEntity {
  id: string;
  deckId: string;
  title: string;
  contentJson: string;
  plainTextPreview: string;
  contentHash: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface StoredAttachmentMeta {
  fileName: string;
  displayName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  createdAt: number;
}

export type RecallReviewOrder = 'DUE_FIRST' | 'NEW_FIRST' | 'MIXED';

export interface FsrsUserSettings {
  fsrsEnabled: boolean;
  desiredRetention: number;
  learningStepsMinutes: number[];
  relearningStepsMinutes: number[];
  maxIntervalDays: number;
  enableFuzz: boolean;
  reviewOrder: RecallReviewOrder;
  newCardsPerDay: number;
  maxReviewsPerDay: number;
  learnAheadMinutes: number;
}

export interface AppSettings {
  themeKey: RushThemeKey;
  timerEnabled: boolean;
  timerSeconds: number;
  lastDiagnosticAt: number | null;
  trashRetentionDays?: 0 | 30 | 60 | 90;
  /** Global UI text scale multiplier (0.85..1.35, default 1.0) matching Android Settings */
  textScale?: number;
  /** Persisted FSRS-6 scheduling preferences matching Android SchedulingSettings */
  schedulingSettings?: FsrsUserSettings;
  /** Timestamp of last user update to schedulingSettings for deterministic merge conflict resolution */
  schedulingSettingsUpdatedAt?: number;
}

export interface RushCollection {
  categories: CategoryEntity[];
  decks: DeckEntity[];
  cards: CardEntity[];
  cardImages: CardImageEntity[];
  reviewHistory: ReviewHistoryEntity[];
  deckNotes: DeckNoteEntity[];
  settings: AppSettings;
  /** Additive FSRS-6 parameter-set storage (optional for backward compatibility) */
  fsrsParameterSets?: FsrsParameterSetEntity[];
  /** Persistent 5-tier automatic/manual hierarchical categorization metadata */
  categorizationMetadata?: HierarchicalCategorizationMetadata;
  /** Portable Cram session & question-state records preserved across Android & Web round-trips */
  cramSessions?: CramSessionEntity[];
  cramQuestionStates?: CramQuestionStateEntity[];
  /** Portable Weekly Diagnostic records preserved across Android & Web round-trips */
  diagnosticAssessments?: DiagnosticAssessmentEntity[];
  diagnosticQuestionResults?: DiagnosticQuestionResultEntity[];
  /** Portable study activity log records preserved across Android & Web round-trips */
  activityLogs?: ActivityLogEntity[];
}

export type ExportFormat = 'RUSH' | 'APKG' | 'CSV' | 'TSV' | 'TXT' | 'JSON';

export type Route =
  | { name: 'home' }
  | { name: 'all_decks' }
  | { name: 'statistics' }
  | { name: 'deck'; deckId: string }
  | { name: 'notes'; deckId: string }
  | { name: 'review'; deckId: string; mode: 'RECALL' | 'CRAM'; filter: StudyCardFilter; cramFilter?: CramDifficulty }
  | { name: 'categories' }
  | { name: 'search' }
  | { name: 'export'; preselectedDeckId?: string }
  | { name: 'import' }
  | { name: 'trash' }
  | { name: 'settings' };
