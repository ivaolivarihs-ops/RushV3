import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  DEFAULT_FSRS6_PARAMETERS,
  createDefaultFsrsParameterSet,
  type CardEntity,
  type DeckEntity,
  type ReviewHistoryEntity,
  type RushCollection,
} from '../types/rush';
import {
  LEGACY_WEB_CARD_IMAGE_PREFIX,
  LEGACY_WEB_MEDIA_PREFIX,
  PORTABLE_SETTING_KEY_DIAGNOSTIC_LAST_AT,
  PORTABLE_SETTING_KEY_SCHEDULING,
  PORTABLE_SETTING_KEY_SCHEDULING_UPDATED_AT,
  RUSHFILE_CARD_IMAGE_PREFIX,
  RUSHFILE_MANIFEST_ENTRY,
  RUSHFILE_PAYLOAD_ENTRY,
  applyImportPayloadToCollection,
  buildRushFileArchive,
  inspectRushFileArchive,
  type BinaryAttachmentRecord,
  type RushFilePayload,
} from './rushfileEngine';
import { buildHeatmapCounts } from './deckOrganizer';
import { computeScopeMetrics } from './analyticsEngine';
import {
  DEFAULT_RECALL_SCHEDULING_SETTINGS,
  deterministicFuzzFactor,
  resolveEffectiveFsrsWeights,
} from './recallScheduler';
import { canonicalizeMcqTypeMetadataJson, resolveMcqMetadata, stripMcqStudentEvidence } from './noteCodec';
import { sha256Hex } from './sha256';

function createEmptyCollection(): RushCollection {
  return {
    categories: [],
    decks: [],
    cards: [],
    cardImages: [],
    reviewHistory: [],
    deckNotes: [],
    cramSessions: [],
    cramQuestionStates: [],
    diagnosticAssessments: [],
    diagnosticQuestionResults: [],
    activityLogs: [],
    fsrsParameterSets: [createDefaultFsrsParameterSet(1_700_000_000_000)],
    categorizationMetadata: undefined,
    settings: {
      themeKey: 'dark_glassy_gloss',
      textScale: 1.0,
      timerEnabled: false,
      timerSeconds: 40,
      lastDiagnosticAt: null,
      schedulingSettings: { ...DEFAULT_RECALL_SCHEDULING_SETTINGS },
      schedulingSettingsUpdatedAt: 1_700_000_000_000,
    },
  };
}

function makeCard(overrides: Partial<CardEntity> = {}): CardEntity {
  return {
    id: 'card-1',
    deckId: 'deck-1',
    front: 'What is the first cranial nerve?',
    back: 'Olfactory nerve (CN I)',
    notes: 'Sensory only',
    categoryId: null,
    cardType: 'BASIC',
    typeMetadataJson: null,
    isFavorite: false,
    cramDifficulty: 'NONE',
    cramReviewCount: 0,
    lastCramStudiedAt: null,
    status: 'NEW',
    difficulty: 5.0,
    stability: 0.0,
    intervalDays: 0.0,
    previousIntervalDays: 0.0,
    learningStepIndex: 0,
    reviewCount: 0,
    correctCount: 0,
    lapses: 0,
    lastReviewedAt: null,
    dueAt: null,
    sortOrder: 0,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    deletedAt: null,
    ...overrides,
  };
}

function makeDeck(overrides: Partial<DeckEntity> = {}): DeckEntity {
  return {
    id: 'deck-1',
    title: 'Neuroanatomy',
    description: 'Cranial nerves & pathways',
    categoryId: null,
    programCategoryId: null,
    courseCategoryId: null,
    topicCategoryId: null,
    parentDeckId: null,
    isMainDeck: true,
    coverIcon: 'brain',
    sourceType: 'LOCAL',
    sourceUrl: null,
    isPinned: false,
    isFavorite: false,
    isArchived: false,
    sortOrder: 0,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    lastStudiedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function makeReview(overrides: Partial<ReviewHistoryEntity> = {}): ReviewHistoryEntity {
  return {
    id: 'rev-1',
    cardId: 'card-1',
    deckId: 'deck-1',
    rating: 'GOOD',
    previousIntervalDays: 0,
    newIntervalDays: 2.3,
    dueAt: 1_700_200_000_000,
    difficultyAfter: 4.5,
    stabilityAfter: 2.3,
    reviewedAt: 1_700_000_000_000,
    reviewedLocalDate: '2026-05-10',
    sessionId: 'sess-1',
    durationMs: 3200,
    reviewType: 'SCHEDULED',
    schedulerVersion: 'FSRS-6-v1',
    parameterSetId: 'default_fsrs6_v1',
    deletedAt: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Android -> Web Compatibility (missing cardTypeBreakdown, Android media paths,
//    Android hierarchy map categorization, Android MCQ correctAnswer)
// ---------------------------------------------------------------------------
test('Android-generated .rush archive without cardTypeBreakdown imports cleanly into Web with media, hierarchy, and MCQ answer', async () => {
  const imgBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const notePdfBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
  const imgSha = await sha256Hex(imgBytes);
  const noteSha = await sha256Hex(notePdfBytes);

  const androidPayload = {
    categories: [
      { id: 'cat-prog', name: 'Medicine', parentCategoryId: null, level: 'PROGRAM', description: '', colorHex: '#4f46e5', sortOrder: 0, createdAt: 100, updatedAt: 100, deletedAt: null },
      { id: 'cat-course', name: 'Neurology', parentCategoryId: 'cat-prog', level: 'COURSE', description: '', colorHex: '#0ea5e9', sortOrder: 1, createdAt: 100, updatedAt: 100, deletedAt: null },
    ],
    decks: [
      makeDeck({
        id: 'deck-android',
        title: 'Brainstem Lesions',
        programCategoryId: 'cat-prog',
        courseCategoryId: 'cat-course',
        isFavorite: true,
        lastStudiedAt: 1_700_050_000_000,
      }),
    ],
    cards: [
      makeCard({
        id: 'card-mcq-android',
        deckId: 'deck-android',
        front: 'Which artery supplies lateral medulla?',
        back: 'PICA',
        cardType: 'MULTIPLE_CHOICE',
        typeMetadataJson: JSON.stringify({
          mcq: {
            question: 'Which artery supplies lateral medulla?',
            choices: [
              { label: 'A', text: 'PICA' },
              { label: 'B', text: 'AICA' },
            ],
            correctAnswer: 'A',
          },
        }),
      }),
      makeCard({
        id: 'card-cloze-android',
        deckId: 'deck-android',
        front: '{{c1::Wallenberg}} syndrome affects the lateral medulla.',
        back: 'Wallenberg',
        cardType: 'CLOZE',
      }),
    ],
    cardImages: [
      { id: 'img-1', cardId: 'card-mcq-android', side: 'FRONT', fileName: 'medulla scan.png', mimeType: 'image/png', sizeBytes: imgBytes.byteLength, sha256: imgSha, sortOrder: 0, createdAt: 100 },
    ],
    deckNotes: [
      {
        id: 'note-1',
        deckId: 'deck-android',
        title: 'Stroke Chart',
        contentJson: JSON.stringify({
          version: 1,
          blocks: [
            {
              id: 'b1',
              type: 'DOCUMENT',
              text: '',
              headingLevel: 0,
              align: 'LEFT',
              tableRows: [],
              tableColumnWidthsDp: [],
              displayWidthFraction: 1,
              attachmentFileName: 'stroke chart.pdf',
              attachmentDisplayName: 'Stroke Chart.pdf',
              attachmentMimeType: 'application/pdf',
              attachmentSizeBytes: notePdfBytes.byteLength,
              attachmentSha256: noteSha,
              imageWidth: 0,
              imageHeight: 0,
            },
          ],
        }),
        plainTextPreview: 'Stroke Chart',
        contentHash: 'abc',
        sortOrder: 0,
        createdAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
    ],
    reviewHistory: [makeReview({ id: 'rev-android-1', cardId: 'card-mcq-android', deckId: 'deck-android' })],
    settings: [
      {
        key: PORTABLE_SETTING_KEY_SCHEDULING,
        value: JSON.stringify({ ...DEFAULT_RECALL_SCHEDULING_SETTINGS, desiredRetention: 0.93, maxIntervalDays: 180 }),
      },
      { key: PORTABLE_SETTING_KEY_SCHEDULING_UPDATED_AT, value: '1700050000000' },
      { key: 'theme_mode', value: 'oled_black' }, // Device-local: MUST be ignored
      { key: 'gdrive_access_token', value: 'secret-token' }, // Device-local: MUST be ignored
    ],
    categorizationMetadata: {
      schemaVersion: 1,
      updatedAt: 1_700_050_000_000,
      records: {
        'deck-android': {
          deckId: 'deck-android',
          assignedLevel: 'COURSE',
          source: 'MANUAL',
          confidence: 1.0,
          reason: 'User override',
          parentDeckId: null,
          hierarchy: {
            PROGRAM: { id: 'prog:medicine', level: 'PROGRAM', name: 'Medicine', categoryId: 'cat-prog' },
            COURSE: { id: 'course:neurology', level: 'COURSE', name: 'Neurology', categoryId: 'cat-course' },
          },
          updatedAt: 1_700_050_000_000,
        },
      },
    },
  };

  const payloadText = JSON.stringify(androidPayload);
  const payloadSha = await sha256Hex(new TextEncoder().encode(payloadText));

  // Intentionally omit `cardTypeBreakdown` (legacy Android manifest shape)
  const androidManifest = {
    format: 'RUSH_NATIVE_ARCHIVE',
    formatVersion: 4,
    minReaderVersion: 1,
    appName: 'RUSH',
    exportedAt: 1_700_050_000_000,
    scope: 'FULL',
    deckCount: 1,
    cardCount: 2,
    historyCount: 1,
    noteCount: 1,
    attachmentCount: 2,
    includeProgress: true,
    payloadSha256: payloadSha,
    attachments: [
      { archivePath: 'images/medulla scan.png', fileName: 'medulla scan.png', sha256: imgSha, sizeBytes: imgBytes.byteLength },
      { archivePath: 'note_attachments/stroke chart.pdf', fileName: 'stroke chart.pdf', sha256: noteSha, sizeBytes: notePdfBytes.byteLength },
    ],
  };

  const zip = new JSZip();
  zip.file(RUSHFILE_MANIFEST_ENTRY, JSON.stringify(androidManifest));
  zip.file(RUSHFILE_PAYLOAD_ENTRY, payloadText);
  zip.file('images/medulla scan.png', imgBytes);
  zip.file('note_attachments/stroke chart.pdf', notePdfBytes);
  const bytes = await zip.generateAsync({ type: 'uint8array' });

  const inspected = await inspectRushFileArchive(bytes);
  // 1. cardTypeBreakdown computed safely from cards without crashing
  assert.deepEqual(inspected.manifest.cardTypeBreakdown, {
    basic: 0,
    cloze: 1,
    multipleChoice: 1,
  });
  // 2. Both Android-path media files extracted & SHA-256 verified
  assert.equal(inspected.attachments.has('medulla scan.png'), true);
  assert.equal(inspected.attachments.has('stroke chart.pdf'), true);
  // 3. Android hierarchy map normalized into Web flat categorization fields
  const rec = inspected.payload.categorizationMetadata?.records['deck-android'];
  assert.ok(rec);
  assert.equal(rec.isManualOverride, true);
  assert.equal(rec.program?.label, 'Medicine');
  assert.equal(rec.course?.label, 'Neurology');
  // 4. Android MCQ `correctAnswer` canonicalized to both `correctLabel` and `correctAnswer`
  const mcqCard = inspected.payload.cards.find((c) => c.id === 'card-mcq-android')!;
  const resolvedMcq = resolveMcqMetadata(mcqCard);
  assert.equal(resolvedMcq?.correctLabel, 'A');
  assert.equal(resolvedMcq?.correctAnswer, 'A');

  // 5. Apply into empty Web collection: verify deck isFavorite preserved, portable settings applied, device-local untouched
  const base = createEmptyCollection();
  const { nextCollection } = await applyImportPayloadToCollection({
    existing: base,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: inspected.attachments.size,
  });
  assert.equal(nextCollection.decks[0].isFavorite, true);
  assert.equal(nextCollection.settings.schedulingSettings?.desiredRetention, 0.93);
  assert.equal(nextCollection.settings.schedulingSettings?.maxIntervalDays, 180);
  // Device-local theme MUST stay unchanged
  assert.equal(nextCollection.settings.themeKey, 'dark_glassy_gloss');
});

// ---------------------------------------------------------------------------
// 2. Web -> Android Export Contract (canonical paths, dual hierarchy, dual MCQ keys,
//    allowlisted portable settings, full Cram/Diagnostics/ActivityLogs)
// ---------------------------------------------------------------------------
test('Web .rush export emits canonical Android-compatible paths, hierarchy map, MCQ keys, Cram, Diagnostics, and only allowlisted portable settings', async () => {
  const collection = createEmptyCollection();
  collection.settings.themeKey = 'soft_apricot';
  collection.settings.textScale = 1.25;
  collection.settings.timerEnabled = true;
  collection.settings.timerSeconds = 55;
  collection.settings.lastDiagnosticAt = 1_700_090_000_000;
  collection.settings.schedulingSettings = {
    ...DEFAULT_RECALL_SCHEDULING_SETTINGS,
    desiredRetention: 0.88,
    enableFuzz: true,
    newCardsPerDay: 35,
  };
  collection.settings.schedulingSettingsUpdatedAt = 1_700_090_000_000;

  collection.decks.push(makeDeck({ id: 'd1', title: 'Pharmacology', isFavorite: true }));
  collection.cards.push(
    makeCard({
      id: 'c1',
      deckId: 'd1',
      cardType: 'MULTIPLE_CHOICE',
      typeMetadataJson: JSON.stringify({
        mcq: {
          question: 'Beta-1 selective blocker?',
          choices: [
            { label: 'A', text: 'Metoprolol' },
            { label: 'B', text: 'Propranolol' },
          ],
          correctLabel: 'A',
        },
      }),
    }),
  );
  const pngBytes = new Uint8Array([1, 2, 3, 4]);
  const pngSha = await sha256Hex(pngBytes);
  collection.cardImages.push({
    id: 'ci-1',
    cardId: 'c1',
    side: 'FRONT',
    fileName: 'beta_receptor.png',
    mimeType: 'image/png',
    sizeBytes: pngBytes.byteLength,
    sha256: pngSha,
    sortOrder: 0,
    createdAt: 100,
  });
  collection.cramSessions = [
    { id: 'cs-1', deckId: 'd1', status: 'IN_PROGRESS', difficultyFilterKey: 'ALL', cardFilterKey: 'MCQ', createdAt: 100, updatedAt: 200 },
  ];
  collection.cramQuestionStates = [
    { id: 'cqs-1', sessionId: 'cs-1', cardId: 'c1', orderIndex: 0, evaluation: 'RIGHT', isSkipped: false, updatedAt: 200 },
  ];
  collection.diagnosticAssessments = [
    { id: 'diag-1', status: 'COMPLETED', startedAt: 100, completedAt: 200, updatedAt: 200 },
  ];
  collection.diagnosticQuestionResults = [
    { id: 'dqr-1', assessmentId: 'diag-1', cardId: 'c1', deckId: 'd1', isCorrect: true, answeredAt: 150 },
  ];
  collection.activityLogs = [
    { id: 'act-1', type: 'DECK_CREATED', itemName: 'Pharmacology', deckId: 'd1', timestamp: 100 },
  ];

  const attachmentStore = new Map<string, BinaryAttachmentRecord>([
    ['beta_receptor.png', { fileName: 'beta_receptor.png', displayName: 'beta_receptor.png', mimeType: 'image/png', bytes: pngBytes }],
  ]);

  const { blobBytes, manifest, payload } = await buildRushFileArchive({
    collection,
    deckIds: null,
    includeProgress: true,
    readAttachment: async (name) => attachmentStore.get(name) ?? null,
  });

  // Check canonical ZIP paths (images/ and NOT legacy media/card_images/)
  const zip = await JSZip.loadAsync(blobBytes);
  assert.ok(zip.file(`${RUSHFILE_CARD_IMAGE_PREFIX}beta_receptor.png`), 'Card image must be stored under canonical images/ prefix');
  assert.equal(zip.file(`${LEGACY_WEB_CARD_IMAGE_PREFIX}beta_receptor.png`), null);
  assert.equal(manifest.formatVersion, 4);
  assert.deepEqual(manifest.cardTypeBreakdown, { basic: 0, cloze: 0, multipleChoice: 1 });

  // Check MCQ has BOTH correctLabel and correctAnswer for Android compatibility
  const rawMcq = JSON.parse(payload.cards[0].typeMetadataJson!);
  assert.equal(rawMcq.mcq.correctLabel, 'A');
  assert.equal(rawMcq.mcq.correctAnswer, 'A');

  // Check portable settings allowlist (NO themeKey, textScale, timerEnabled, timerSeconds)
  const exportedKeys = new Set((payload.settings ?? []).map((s) => s.key));
  assert.equal(exportedKeys.has(PORTABLE_SETTING_KEY_SCHEDULING), true);
  assert.equal(exportedKeys.has(PORTABLE_SETTING_KEY_SCHEDULING_UPDATED_AT), true);
  assert.equal(exportedKeys.has(PORTABLE_SETTING_KEY_DIAGNOSTIC_LAST_AT), true);
  assert.equal(exportedKeys.size, 3);

  // Check Cram, Diagnostics, ActivityLogs are included
  assert.equal(payload.cramSessions?.length, 1);
  assert.equal(payload.cramQuestionStates?.length, 1);
  assert.equal(payload.diagnosticAssessments?.length, 1);
  assert.equal(payload.diagnosticQuestionResults?.length, 1);
  assert.equal(payload.activityLogs?.length, 1);
});

// ---------------------------------------------------------------------------
// 3. Legacy Web archive with `media/card_images/` and `media/note_attachments/`
// ---------------------------------------------------------------------------
test('Legacy Web .rush archive using media/card_images/ and media/note_attachments/ still imports cleanly', async () => {
  const imgBytes = new Uint8Array([9, 8, 7, 6]);
  const noteBytes = new Uint8Array([5, 4, 3, 2]);
  const imgSha = await sha256Hex(imgBytes);
  const noteSha = await sha256Hex(noteBytes);

  const payload = {
    categories: [],
    decks: [makeDeck({ id: 'd-leg' })],
    cards: [makeCard({ id: 'c-leg', deckId: 'd-leg' })],
    cardImages: [{ id: 'ci-leg', cardId: 'c-leg', side: 'FRONT', fileName: 'diagram (v2).png', mimeType: 'image/png', sizeBytes: imgBytes.byteLength, sha256: imgSha, sortOrder: 0, createdAt: 100 }],
    reviewHistory: [],
    deckNotes: [],
  };
  const payloadStr = JSON.stringify(payload);
  const manifest = {
    format: 'RUSH_FULL_ARCHIVE',
    formatVersion: 3,
    minReaderVersion: 1,
    exportedAt: 100,
    scope: 'FULL',
    deckCount: 1,
    cardCount: 1,
    historyCount: 0,
    noteCount: 0,
    attachmentCount: 2,
    includeProgress: true,
    payloadSha256: await sha256Hex(new TextEncoder().encode(payloadStr)),
    attachments: [
      { archivePath: `${LEGACY_WEB_CARD_IMAGE_PREFIX}diagram (v2).png`, fileName: 'diagram (v2).png', sha256: imgSha, sizeBytes: imgBytes.byteLength },
      { archivePath: `${LEGACY_WEB_MEDIA_PREFIX}guide (1).pdf`, fileName: 'guide (1).pdf', sha256: noteSha, sizeBytes: noteBytes.byteLength },
    ],
  };

  const zip = new JSZip();
  zip.file(RUSHFILE_MANIFEST_ENTRY, JSON.stringify(manifest));
  zip.file(RUSHFILE_PAYLOAD_ENTRY, payloadStr);
  zip.file(`${LEGACY_WEB_CARD_IMAGE_PREFIX}diagram (v2).png`, imgBytes);
  zip.file(`${LEGACY_WEB_MEDIA_PREFIX}guide (1).pdf`, noteBytes);
  const bytes = await zip.generateAsync({ type: 'uint8array' });

  const inspected = await inspectRushFileArchive(bytes);
  assert.equal(inspected.attachments.has('diagram (v2).png'), true);
  assert.equal(inspected.attachments.has('guide (1).pdf'), true);
});

// ---------------------------------------------------------------------------
// 4. Strict `includeProgress = false` stripping (including difficulty, Cram,
//    lastStudiedAt, mcq.studentEvidence, diagnostics, activityLogs)
// ---------------------------------------------------------------------------
test('includeProgress=false strips all study progress and studentEvidence while keeping educational content', async () => {
  const collection = createEmptyCollection();
  collection.settings.lastDiagnosticAt = 1_700_555_000_000;
  collection.decks.push(makeDeck({ id: 'd1', lastStudiedAt: 1_700_500_000_000 }));
  collection.cards.push(
    makeCard({
      id: 'c1',
      deckId: 'd1',
      cardType: 'MULTIPLE_CHOICE',
      typeMetadataJson: JSON.stringify({
        mcq: {
          question: 'Best drug for status epilepticus?',
          choices: [
            { label: 'A', text: 'Lorazepam' },
            { label: 'B', text: 'Aspirin' },
          ],
          correctLabel: 'A',
          importedCorrectAnswer: 'A',
          studentEvidence: {
            totalRightJudgments: 2,
            totalWrongJudgments: 1,
          },
          clinicalRationale: 'Benzodiazepines are first-line.',
        },
      }),
      status: 'REVIEW',
      difficulty: 7.8,
      stability: 24.5,
      intervalDays: 20,
      reviewCount: 6,
      correctCount: 5,
      lapses: 1,
      lastReviewedAt: 1_700_400_000_000,
      dueAt: 1_702_000_000_000,
      cramDifficulty: 'DIFFICULT',
      cramReviewCount: 4,
      lastCramStudiedAt: 1_700_450_000_000,
    }),
  );
  collection.reviewHistory.push(makeReview({ id: 'r1', cardId: 'c1', deckId: 'd1' }));
  collection.cramSessions = [{ id: 'cs1', deckId: 'd1', status: 'COMPLETED', createdAt: 100, updatedAt: 200 }];
  collection.cramQuestionStates = [{ id: 'cqs1', sessionId: 'cs1', cardId: 'c1', orderIndex: 0, evaluation: 'RIGHT', updatedAt: 200 }];
  collection.diagnosticAssessments = [{ id: 'da1', status: 'COMPLETED', startedAt: 100, updatedAt: 200 }];
  collection.diagnosticQuestionResults = [{ id: 'dqr1', assessmentId: 'da1', cardId: 'c1', deckId: 'd1' }];
  collection.activityLogs = [{ id: 'al1', type: 'STUDY', timestamp: 100 }];

  const { payload } = await buildRushFileArchive({
    collection,
    deckIds: null,
    includeProgress: false,
    readAttachment: async () => null,
  });

  const c = payload.cards[0];
  assert.equal(c.status, 'NEW');
  assert.equal(c.difficulty, 5.0);
  assert.equal(c.stability, 0);
  assert.equal(c.intervalDays, 0);
  assert.equal(c.reviewCount, 0);
  assert.equal(c.correctCount, 0);
  assert.equal(c.lapses, 0);
  assert.equal(c.lastReviewedAt, null);
  assert.equal(c.dueAt, null);
  assert.equal(c.cramDifficulty, 'NONE');
  assert.equal(c.cramReviewCount, 0);
  assert.equal(c.lastCramStudiedAt, null);
  assert.equal(payload.decks[0].lastStudiedAt, null);
  assert.equal(payload.reviewHistory.length, 0);
  assert.equal(payload.cramSessions?.length ?? 0, 0);
  assert.equal(payload.cramQuestionStates?.length ?? 0, 0);
  assert.equal(payload.diagnosticAssessments?.length ?? 0, 0);
  assert.equal(payload.diagnosticQuestionResults?.length ?? 0, 0);
  assert.equal(payload.activityLogs?.length ?? 0, 0);
  assert.equal((payload.settings ?? []).some((s) => s.key === PORTABLE_SETTING_KEY_DIAGNOSTIC_LAST_AT), false);

  // studentEvidence stripped, educational rationale & answer key preserved
  const meta = JSON.parse(c.typeMetadataJson!);
  assert.equal(meta.mcq.studentEvidence, undefined);
  assert.equal(meta.mcq.correctLabel, 'A');
  assert.equal(meta.mcq.correctAnswer, 'A');
  assert.equal(meta.mcq.clinicalRationale, 'Benzodiazepines are first-line.');
});

// ---------------------------------------------------------------------------
// 5. Review-history tombstone sync (revert on A -> merge on B -> stays reverted,
//    repeated imports are idempotent with zero duplicates)
// ---------------------------------------------------------------------------
test('Review-history deletedAt tombstones propagate monotonically across devices without resurrection or duplication', async () => {
  const deviceA = createEmptyCollection();
  deviceA.decks.push(makeDeck({ id: 'd1' }));
  deviceA.cards.push(makeCard({ id: 'c1', deckId: 'd1', status: 'REVIEW', reviewCount: 1, lastReviewedAt: 1_700_000_000_000 }));
  deviceA.reviewHistory.push(makeReview({ id: 'rev-stable-1', cardId: 'c1', deckId: 'd1', deletedAt: null }));

  // Export A -> Import on B
  const export1 = await buildRushFileArchive({
    collection: deviceA,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const inspected1 = await inspectRushFileArchive(export1.blobBytes);
  const { nextCollection: deviceB1 } = await applyImportPayloadToCollection({
    existing: createEmptyCollection(),
    payload: inspected1.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });
  assert.equal(deviceB1.reviewHistory.length, 1);
  assert.equal(deviceB1.reviewHistory[0].id, 'rev-stable-1');
  assert.equal(deviceB1.reviewHistory[0].deletedAt, null);

  // Revert review on A (set deletedAt tombstone)
  deviceA.reviewHistory[0] = { ...deviceA.reviewHistory[0], deletedAt: 1_700_010_000_000 };
  const export2 = await buildRushFileArchive({
    collection: deviceA,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const inspected2 = await inspectRushFileArchive(export2.blobBytes);
  assert.equal(inspected2.payload.reviewHistory.length, 1, 'Tombstone must be exported when includeProgress=true');
  assert.equal(inspected2.payload.reviewHistory[0].deletedAt, 1_700_010_000_000);

  // Merge tombstone onto B -> B marks rev-stable-1 deleted without duplicating
  const { nextCollection: deviceB2 } = await applyImportPayloadToCollection({
    existing: deviceB1,
    payload: inspected2.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });
  assert.equal(deviceB2.reviewHistory.length, 1);
  assert.equal(deviceB2.reviewHistory[0].deletedAt, 1_700_010_000_000);

  // Re-importing older export1 (where deletedAt was null) MUST NOT resurrect the reverted review!
  const { nextCollection: deviceB3 } = await applyImportPayloadToCollection({
    existing: deviceB2,
    payload: inspected1.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });
  assert.equal(deviceB3.reviewHistory.length, 1);
  assert.equal(deviceB3.reviewHistory[0].deletedAt, 1_700_010_000_000);
});

// ---------------------------------------------------------------------------
// 6. Non-destructive MERGE & content-matched duplicate cardIdMap remapping
// ---------------------------------------------------------------------------
test('Non-destructive MERGE preserves newer local FSRS, adopts newer incoming Cram independently, and remaps content-matched cardIdMap', async () => {
  const local = createEmptyCollection();
  local.decks.push(makeDeck({ id: 'd-local', title: 'Cardiology' }));
  local.cards.push(
    makeCard({
      id: 'c-local-id',
      deckId: 'd-local',
      front: 'Normal PR interval?',
      back: '120–200 ms',
      status: 'REVIEW',
      stability: 30,
      reviewCount: 8,
      lastReviewedAt: 2_000_000_000_000, // Newer FSRS locally
      cramDifficulty: 'NONE',
      cramReviewCount: 0,
      lastCramStudiedAt: null,
      updatedAt: 2_000_000_000_000,
    }),
  );

  // Incoming has DIFFERENT card ID, same front/back, OLDER FSRS, NEWER Cram, and a review history row
  const incomingPayload: RushFilePayload = {
    schemaVersion: 4,
    categories: [],
    decks: [makeDeck({ id: 'd-incoming', title: 'Cardiology' })],
    cards: [
      makeCard({
        id: 'c-incoming-different-id',
        deckId: 'd-incoming',
        front: 'Normal PR interval?',
        back: '120–200 ms',
        status: 'LEARNING',
        stability: 1.5,
        reviewCount: 1,
        lastReviewedAt: 1_500_000_000_000, // Older FSRS
        cramDifficulty: 'DIFFICULT',
        cramReviewCount: 3,
        lastCramStudiedAt: 2_100_000_000_000, // Newer Cram!
        updatedAt: 2_100_000_000_000,
      }),
    ],
    cardImages: [
      { id: 'img-inc', cardId: 'c-incoming-different-id', side: 'BACK', fileName: 'ecg.png', mimeType: 'image/png', sizeBytes: 100, sha256: 'abc', sortOrder: 0, createdAt: 100 },
    ],
    reviewHistory: [
      makeReview({ id: 'rev-inc-1', cardId: 'c-incoming-different-id', deckId: 'd-incoming' }),
    ],
    deckNotes: [],
    cramSessions: [{ id: 'cs-inc', deckId: 'd-incoming', status: 'IN_PROGRESS', createdAt: 100, updatedAt: 200 }],
    cramQuestionStates: [{ id: 'cqs-inc', sessionId: 'cs-inc', cardId: 'c-incoming-different-id', orderIndex: 0, evaluation: 'WRONG', updatedAt: 200 }],
  };

  const { nextCollection } = await applyImportPayloadToCollection({
    existing: local,
    payload: incomingPayload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 1,
  });

  // Only 1 card exists (retained local ID)
  assert.equal(nextCollection.cards.length, 1);
  const merged = nextCollection.cards[0];
  assert.equal(merged.id, 'c-local-id');
  // Newer local FSRS preserved
  assert.equal(merged.stability, 30);
  assert.equal(merged.reviewCount, 8);
  assert.equal(merged.lastReviewedAt, 2_000_000_000_000);
  // Newer incoming Cram adopted independently
  assert.equal(merged.cramDifficulty, 'DIFFICULT');
  assert.equal(merged.cramReviewCount, 3);
  assert.equal(merged.lastCramStudiedAt, 2_100_000_000_000);
  // Review history, cardImages, and cramQuestionStates remapped to retained local card ID
  assert.equal(nextCollection.reviewHistory[0].cardId, 'c-local-id');
  assert.equal(nextCollection.reviewHistory[0].deckId, 'd-local');
  assert.equal(nextCollection.cardImages[0].cardId, 'c-local-id');
  assert.equal(nextCollection.cramQuestionStates?.[0].cardId, 'c-local-id');
  assert.equal(nextCollection.cramSessions?.[0].deckId, 'd-local');
});

// ---------------------------------------------------------------------------
// 7. Heatmap timezone stability + CRAM exclusion + deduplication
// ---------------------------------------------------------------------------
test('Study heatmap honors reviewedLocalDate across timezone shifts, excludes CRAM and deletedAt, and deduplicates by id', () => {
  const history: ReviewHistoryEntity[] = [
    // Explicit local date recorded at late UTC night: must stay on 2026-03-14 regardless of viewer timezone
    makeReview({ id: 'h1', reviewedAt: Date.UTC(2026, 2, 15, 3, 30, 0), reviewedLocalDate: '2026-03-14', reviewType: 'SCHEDULED' }),
    // Duplicate ID must not double-count
    makeReview({ id: 'h1', reviewedAt: Date.UTC(2026, 2, 15, 3, 30, 0), reviewedLocalDate: '2026-03-14', reviewType: 'SCHEDULED' }),
    // CRAM practice must NOT inflate FSRS heatmap
    makeReview({ id: 'h2', reviewedAt: Date.UTC(2026, 2, 14, 12, 0, 0), reviewedLocalDate: '2026-03-14', reviewType: 'CRAM' }),
    // Soft-deleted tombstone must NOT count
    makeReview({ id: 'h3', reviewedAt: Date.UTC(2026, 2, 14, 12, 0, 0), reviewedLocalDate: '2026-03-14', deletedAt: 1_700_999_000_000 }),
    // Legacy row without reviewedLocalDate falls back cleanly to reviewedAt
    makeReview({ id: 'h4', reviewedAt: new Date(2026, 2, 15, 10, 0, 0).getTime(), reviewedLocalDate: null, reviewType: 'SCHEDULED' }),
  ];

  const counts = buildHeatmapCounts(history);
  assert.equal(counts.get('2026-03-14'), 1);
  assert.equal(counts.get('2026-03-15'), 1);
  assert.equal(counts.size, 2);
});

// ---------------------------------------------------------------------------
// 8. Analytics deduplication & CRAM exclusion
// ---------------------------------------------------------------------------
test('Analytics computeScopeMetrics deduplicates reviewHistory by id and excludes deletedAt and CRAM rows', () => {
  const card = makeCard({ id: 'c1', deckId: 'd1', status: 'REVIEW', reviewCount: 2, stability: 5, lastReviewedAt: 1_700_000_000_000 });
  const history: ReviewHistoryEntity[] = [
    makeReview({ id: 'r1', cardId: 'c1', rating: 'GOOD', reviewType: 'SCHEDULED' }),
    makeReview({ id: 'r1', cardId: 'c1', rating: 'GOOD', reviewType: 'SCHEDULED' }), // duplicate
    makeReview({ id: 'r2', cardId: 'c1', rating: 'AGAIN', reviewType: 'SCHEDULED' }),
    makeReview({ id: 'r3', cardId: 'c1', rating: 'AGAIN', reviewType: 'CRAM' }), // excluded CRAM
    makeReview({ id: 'r4', cardId: 'c1', rating: 'AGAIN', deletedAt: 1_700_005_000_000 }), // excluded tombstone
  ];

  const metrics = computeScopeMetrics({
    cards: [card],
    reviewHistory: history,
    nowMs: 1_700_000_000_000,
  });

  assert.equal(metrics.totalReviews, 2);
  assert.equal(metrics.accuracyPercent, 50);
});

// ---------------------------------------------------------------------------
// 9. Cross-platform FNV-1a deterministicFuzzFactor exact parity vectors
//    (Must match Kotlin FsrsScheduler.deterministicFuzzFactor bit-for-bit)
// ---------------------------------------------------------------------------
test('deterministicFuzzFactor matches shared 32-bit FNV-1a Android Kotlin vectors bit-for-bit', () => {
  assert.equal(deterministicFuzzFactor('card-1', 0), 0.909543);
  assert.equal(deterministicFuzzFactor('c-fuzz', 4), 0.089382);
  assert.equal(deterministicFuzzFactor('neuro-42', 17), 0.323865);
});

// ---------------------------------------------------------------------------
// 10. Personalized FSRS weights remain intentionally disabled globally
// ---------------------------------------------------------------------------
test('Personalized FSRS weights remain intentionally ignored in favor of default FSRS-6 weights', () => {
  const personalized = {
    ...createDefaultFsrsParameterSet(1_700_000_000_000),
    parameterSetId: 'fsrs-personalized-1',
    source: 'PERSONALIZED' as const,
    isActive: true,
    parameters: new Array(21).fill(1.2345),
  };
  const resolved = resolveEffectiveFsrsWeights([personalized]);
  assert.deepEqual(Array.from(resolved.weights), Array.from(DEFAULT_FSRS6_PARAMETERS));
  assert.equal(resolved.usedDefaultWeights, true);
});

// ---------------------------------------------------------------------------
// 11. MCQ metadata canonicalization & studentEvidence stripping helpers
// ---------------------------------------------------------------------------
test('canonicalizeMcqTypeMetadataJson synchronizes correctLabel and correctAnswer without guessing', () => {
  const fromAndroid = canonicalizeMcqTypeMetadataJson(
    JSON.stringify({ mcq: { choices: [{ label: 'A', text: 'Yes' }], correctAnswer: 'A' } }),
    'Fallback question?',
  );
  const parsedA = JSON.parse(fromAndroid!);
  assert.equal(parsedA.mcq.correctLabel, 'A');
  assert.equal(parsedA.mcq.correctAnswer, 'A');

  const noAnswer = canonicalizeMcqTypeMetadataJson(
    JSON.stringify({ mcq: { question: 'Unkeyed?', choices: [{ label: 'A', text: 'Opt' }] } }),
  );
  const parsedNoKey = JSON.parse(noAnswer!);
  assert.equal(parsedNoKey.mcq.correctLabel || null, null);
  assert.equal(parsedNoKey.mcq.correctAnswer || null, null);

  const stripped = stripMcqStudentEvidence(
    JSON.stringify({ mcq: { question: 'Q', choices: [], correctLabel: 'A', studentEvidence: { totalRightJudgments: 3 }, extraField: 'keep' } }),
  );
  const parsedStripped = JSON.parse(stripped!);
  assert.equal(parsedStripped.mcq.studentEvidence, undefined);
  assert.equal(parsedStripped.mcq.extraField, 'keep');
  assert.equal(parsedStripped.mcq.correctLabel, 'A');
});
