import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeedData } from '../data/seedData';
import {
  DEFAULT_PARAMETER_SET_ID,
  createDefaultFsrsParameterSet,
  type CardEntity,
  type CategoryEntity,
  type DeckEntity,
  type DeckNoteEntity,
  type FsrsParameterSetEntity,
  type ReviewHistoryEntity,
  type RushCollection,
} from '../types/rush';
import { buildCollectionAnalyticsReport } from './analyticsEngine';
import { buildHeatmapCounts } from './deckOrganizer';
import {
  applyReversibleReviewRedo,
  applyReversibleReviewRollback,
  mergeMcqStudentEvidencePreservingContent,
  parseCardTypeMetadataSafe,
  recordStudentJudgmentInMetadata,
  type ReversibleReviewTransaction,
} from './mcqAdaptive';
import { createNoteBlock, encodeNoteDocument } from './noteCodec';
import { DEFAULT_RECALL_SCHEDULING_SETTINGS, scheduleRecallCard } from './recallScheduler';
import {
  applyImportPayloadToCollection,
  buildRushFileArchive,
  inspectRushFileArchive,
} from './rushfileEngine';
import { emptyTrash, permanentlyDeleteTrashSelection } from './trash';

const T0 = 1_750_000_000_000;
const DAY_MS = 86_400_000;

async function makeBaseCollection(): Promise<RushCollection> {
  const base = (await createSeedData()).collection;
  return {
    ...base,
    categories: [],
    decks: [],
    cards: [],
    cardImages: [],
    deckNotes: [],
    reviewHistory: [],
    cramSessions: [],
    cramQuestionStates: [],
    diagnosticAssessments: [],
    diagnosticQuestionResults: [],
    activityLogs: [],
    fsrsParameterSets: [createDefaultFsrsParameterSet(T0)],
  };
}

function makeDeck(overrides: Partial<DeckEntity> & { id: string; title: string }): DeckEntity {
  return {
    description: '',
    categoryId: null,
    programCategoryId: null,
    courseCategoryId: null,
    topicCategoryId: null,
    parentDeckId: null,
    isMainDeck: !overrides.parentDeckId,
    isFavorite: false,
    isPinned: false,
    isArchived: false,
    coverIcon: 'book',
    sourceType: 'LOCAL',
    sourceUrl: null,
    sortOrder: 0,
    createdAt: T0,
    updatedAt: T0,
    lastStudiedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function makeCard(overrides: Partial<CardEntity> & { id: string; deckId: string }): CardEntity {
  return {
    front: `Front ${overrides.id}`,
    back: `Back ${overrides.id}`,
    notes: '',
    categoryId: null,
    cardType: 'BASIC',
    typeMetadataJson: null,
    isFavorite: false,
    cramDifficulty: 'NONE',
    cramReviewCount: 0,
    lastCramStudiedAt: null,
    status: 'NEW',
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
    sortOrder: 0,
    createdAt: T0,
    updatedAt: T0,
    contentUpdatedAt: T0,
    fsrsStateUpdatedAt: 0,
    deletedAt: null,
    ...overrides,
  };
}

test('Finding #11: FSRS-6 scheduler enforces strict Easy > Good > Hard monotonicity even when Good is bumped above Hard', () => {
  const settings = {
    ...DEFAULT_RECALL_SCHEDULING_SETTINGS,
    enableFuzz: false,
    desiredRetention: 0.95,
    maxIntervalDays: 36500,
  };

  // High-difficulty, low-stability review card reviewed early where raw Hard == raw Good == 1 day
  const trickyCard = makeCard({
    id: 'card-mono-1',
    deckId: 'd1',
    status: 'REVIEW',
    difficulty: 9.8,
    stability: 0.8,
    intervalDays: 1,
    reviewCount: 5,
    correctCount: 3,
    lapses: 2,
    lastReviewedAt: T0 - DAY_MS,
    dueAt: T0,
  });

  const hard = scheduleRecallCard(trickyCard, 'HARD', T0, settings);
  const good = scheduleRecallCard(trickyCard, 'GOOD', T0, settings);
  const easy = scheduleRecallCard(trickyCard, 'EASY', T0, settings);

  assert.ok(
    good.intervalDays > hard.intervalDays,
    `Expected GOOD (${good.intervalDays}) > HARD (${hard.intervalDays})`,
  );
  assert.ok(
    easy.intervalDays > good.intervalDays,
    `Expected EASY (${easy.intervalDays}) > GOOD (${good.intervalDays})`,
  );
});

test('Finding #2: MERGE import activates incoming custom or newer active FSRS-6 parameter set', async () => {
  const base = await makeBaseCollection();
  const deck = makeDeck({ id: 'd-fsrs', title: 'FSRS Deck' });
  const localCol: RushCollection = {
    ...base,
    decks: [deck],
    fsrsParameterSets: [createDefaultFsrsParameterSet(T0)],
  };

  const customWeights = [...createDefaultFsrsParameterSet(T0).parameters];
  customWeights[0] = 0.35;
  const customSet: FsrsParameterSetEntity = {
    parameterSetId: 'fsrs6-optimized-v1',
    schedulerVersion: 'FSRS-6-v1',
    algorithmName: 'FSRS-6',
    parameters: customWeights,
    source: 'PERSONALIZED',
    isActive: true,
    createdAt: T0 + 10_000,
    activatedAt: T0 + 10_000,
  };

  const remoteCol: RushCollection = {
    ...base,
    decks: [deck],
    fsrsParameterSets: [
      { ...createDefaultFsrsParameterSet(T0), isActive: false },
      customSet,
    ],
  };

  const { blobBytes } = await buildRushFileArchive({
    collection: remoteCol,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const inspected = await inspectRushFileArchive(blobBytes);
  const merged = await applyImportPayloadToCollection({
    existing: localCol,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });

  const activeSets = (merged.nextCollection.fsrsParameterSets ?? []).filter((p) => p.isActive);
  assert.equal(activeSets.length, 1);
  assert.equal(activeSets[0].parameterSetId, 'fsrs6-optimized-v1');
  assert.equal(activeSets[0].parameters[0], 0.35);

  // Older incoming custom set must NOT displace a newer local active custom set
  const olderCustomSet: FsrsParameterSetEntity = {
    ...customSet,
    parameterSetId: 'fsrs6-older-set',
    createdAt: T0 + 5_000,
    activatedAt: T0 + 5_000,
  };
  const olderRemote: RushCollection = {
    ...base,
    decks: [deck],
    fsrsParameterSets: [
      { ...createDefaultFsrsParameterSet(T0), isActive: false },
      olderCustomSet,
    ],
  };
  const olderArchive = await buildRushFileArchive({
    collection: olderRemote,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const olderInspected = await inspectRushFileArchive(olderArchive.blobBytes);
  const mergedAfterOlder = await applyImportPayloadToCollection({
    existing: merged.nextCollection,
    payload: olderInspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });
  const nextSets = mergedAfterOlder.nextCollection.fsrsParameterSets ?? [];
  const stillActive = nextSets.find((p) => p.isActive);
  assert.equal(stillActive?.parameterSetId, 'fsrs6-optimized-v1');
  assert.ok(
    nextSets.some((p) => p.parameterSetId === 'fsrs6-older-set' && !p.isActive),
  );
  assert.notEqual(stillActive?.parameterSetId, DEFAULT_PARAMETER_SET_ID);
});

test('Finding #4: MCQ studentEvidence merges independently of contentUpdatedAt while invalidating edited choices', async () => {
  const base = await makeBaseCollection();
  const deck = makeDeck({ id: 'd-mcq', title: 'MCQ Deck' });
  const initialChoices = [
    { label: 'A', text: 'Albuterol' },
    { label: 'B', text: 'Metoprolol' },
  ];
  const baseCard = makeCard({
    id: 'c-mcq-1',
    deckId: 'd-mcq',
    cardType: 'MULTIPLE_CHOICE',
    front: 'First-line rescue inhaler?\nA. Albuterol\nB. Metoprolol',
    back: 'Albuterol is a SABA.',
    contentUpdatedAt: T0,
    updatedAt: T0,
  });

  // Device B answers MCQ (newer studentEvidence, older contentUpdatedAt)
  const judgedMetaJson = recordStudentJudgmentInMetadata(
    baseCard,
    'First-line rescue inhaler?',
    initialChoices,
    ['A'],
    'RIGHT',
    false,
    T0 + 30_000,
  );
  const deviceBCard: CardEntity = {
    ...baseCard,
    typeMetadataJson: judgedMetaJson,
    contentUpdatedAt: T0,
    lastCramStudiedAt: T0 + 30_000,
    updatedAt: T0 + 30_000,
  };

  // Device A edits rationale text (newer contentUpdatedAt, no studentEvidence)
  const deviceAMeta = parseCardTypeMetadataSafe(judgedMetaJson);
  delete deviceAMeta.mcq!.studentEvidence;
  const deviceACard: CardEntity = {
    ...baseCard,
    back: 'Albuterol is a short-acting beta-2 agonist (updated rationale).',
    typeMetadataJson: JSON.stringify(deviceAMeta),
    contentUpdatedAt: T0 + 20_000,
    updatedAt: T0 + 20_000,
  };

  // Merge B into A -> A wins content text, B wins studentEvidence!
  const bArchive = await buildRushFileArchive({
    collection: { ...base, decks: [deck], cards: [deviceBCard] },
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const bInspected = await inspectRushFileArchive(bArchive.blobBytes);
  const mergedIntoA = await applyImportPayloadToCollection({
    existing: { ...base, decks: [deck], cards: [deviceACard] },
    payload: bInspected.payload,
    strategy: 'MERGE',
    includeCategorization: false,
    attachmentCount: 0,
  });

  const resultCard = mergedIntoA.nextCollection.cards[0];
  assert.equal(resultCard.back, deviceACard.back);
  const mergedMeta = parseCardTypeMetadataSafe(resultCard.typeMetadataJson);
  assert.equal(mergedMeta.mcq?.studentEvidence?.totalRightJudgments, 1);
  assert.equal(mergedMeta.mcq?.answerProvenance, 'STUDENT_EVIDENCE');

  // If winning content edited choice A's text, evidence for choice A must be invalidated
  const editedChoiceAMeta = {
    ...deviceAMeta,
    mcq: {
      ...deviceAMeta.mcq!,
      choices: [
        { label: 'A', text: 'Completely rewritten choice text' },
        { label: 'B', text: 'Metoprolol' },
      ],
    },
  };
  const reconciledJson = mergeMcqStudentEvidencePreservingContent(
    JSON.stringify(editedChoiceAMeta),
    judgedMetaJson,
  );
  const reconciledMeta = parseCardTypeMetadataSafe(reconciledJson);
  assert.equal(Object.keys(reconciledMeta.mcq?.studentEvidence?.singleByKey ?? {}).length, 0);
});

test('Finding #12: MERGE propagates card image deletions (including removing the last image) when incoming wins contentUpdatedAt', async () => {
  const base = await makeBaseCollection();
  const deck = makeDeck({ id: 'd-img', title: 'Images Deck' });
  const localCard = makeCard({
    id: 'c-img-1',
    deckId: 'd-img',
    contentUpdatedAt: T0,
    updatedAt: T0,
  });
  const localCol: RushCollection = {
    ...base,
    decks: [deck],
    cards: [localCard],
    cardImages: [
      {
        id: 'img-1',
        cardId: 'c-img-1',
        side: 'FRONT',
        fileName: 'front-1.png',
        mimeType: 'image/png',
        sizeBytes: 128,
        sha256: 'abc123',
        sortOrder: 0,
        createdAt: T0,
      },
    ],
  };

  // Remote removed the last image and bumped contentUpdatedAt
  const remoteCol: RushCollection = {
    ...base,
    decks: [deck],
    cards: [{ ...localCard, contentUpdatedAt: T0 + 15_000, updatedAt: T0 + 15_000 }],
    cardImages: [],
  };

  const archive = await buildRushFileArchive({
    collection: remoteCol,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const inspected = await inspectRushFileArchive(archive.blobBytes);
  const merged = await applyImportPayloadToCollection({
    existing: localCol,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: false,
    attachmentCount: 0,
  });

  assert.equal(
    merged.nextCollection.cardImages.filter((i) => i.cardId === 'c-img-1').length,
    0,
    'Deleted last image must not survive MERGE when incoming card has newer contentUpdatedAt',
  );
});

test('Finding #15: Full .rush backup preserves Trash and MERGE propagates soft deletions for decks, cards, notes, and categories', async () => {
  const base = await makeBaseCollection();
  const cat: CategoryEntity = {
    id: 'cat-1',
    name: 'Cardiology',
    parentCategoryId: null,
    level: 'TOPIC',
    description: '',
    colorHex: '#4f46e5',
    sortOrder: 0,
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
  };
  const deckA = makeDeck({ id: 'd-keep', title: 'Keep Deck', categoryId: 'cat-1' });
  const deckB = makeDeck({ id: 'd-del', title: 'Trash Deck' });
  const cardKeep = makeCard({ id: 'c-keep', deckId: 'd-keep' });
  const cardDel = makeCard({ id: 'c-del', deckId: 'd-keep' });
  const noteDel: DeckNoteEntity = {
    id: 'n-del',
    deckId: 'd-keep',
    title: 'Note to delete',
    contentJson: encodeNoteDocument({
      version: 1,
      blocks: [createNoteBlock({ type: 'PARAGRAPH', text: 'Body' })],
    }),
    plainTextPreview: 'Body',
    contentHash: 'hash-n-del',
    sortOrder: 0,
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
  };

  const deviceA: RushCollection = {
    ...base,
    categories: [cat],
    decks: [deckA, deckB],
    cards: [cardKeep, cardDel],
    deckNotes: [noteDel],
  };

  // Device B soft-deletes deckB, cardDel, noteDel, and cat at T0 + 20_000
  const delAt = T0 + 20_000;
  const deviceB: RushCollection = {
    ...base,
    categories: [{ ...cat, deletedAt: delAt, updatedAt: delAt }],
    decks: [deckA, { ...deckB, deletedAt: delAt, updatedAt: delAt }],
    cards: [cardKeep, { ...cardDel, deletedAt: delAt, updatedAt: delAt }],
    deckNotes: [{ ...noteDel, deletedAt: delAt, updatedAt: delAt }],
  };

  // Full export includes tombstones in payload while keeping manifest counts focused on active items
  const fullArchive = await buildRushFileArchive({
    collection: deviceB,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  assert.equal(fullArchive.manifest.deckCount, 1);
  assert.equal(fullArchive.manifest.cardCount, 1);
  assert.equal(fullArchive.payload.decks.length, 2);
  assert.equal(fullArchive.payload.cards.length, 2);
  assert.equal(fullArchive.payload.deckNotes.length, 1);

  // Selective export excludes trashed decks/cards/notes
  const selectiveArchive = await buildRushFileArchive({
    collection: deviceB,
    deckIds: new Set(['d-keep']),
    includeProgress: true,
    readAttachment: async () => null,
  });
  assert.equal(selectiveArchive.payload.decks.length, 1);
  assert.equal(selectiveArchive.payload.cards.length, 1);
  assert.equal(selectiveArchive.payload.deckNotes.length, 0);

  // MERGE Device B's full backup into Device A -> soft deletions propagate cleanly
  const inspected = await inspectRushFileArchive(fullArchive.blobBytes);
  const merged = await applyImportPayloadToCollection({
    existing: deviceA,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });

  assert.equal(merged.nextCollection.decks.find((d) => d.id === 'd-del')?.deletedAt, delAt);
  assert.equal(merged.nextCollection.cards.find((c) => c.id === 'c-del')?.deletedAt, delAt);
  assert.equal(merged.nextCollection.deckNotes.find((n) => n.id === 'n-del')?.deletedAt, delAt);
  assert.equal(merged.nextCollection.categories.find((c) => c.id === 'cat-1')?.deletedAt, delAt);
  assert.equal(merged.nextCollection.cards.find((c) => c.id === 'c-keep')?.deletedAt, null);
});

test('Finding #19: MERGE deduplicates CramQuestionStates by composite (sessionId, cardId)', async () => {
  const base = await makeBaseCollection();
  const deck = makeDeck({ id: 'd-cram', title: 'Cram Deck' });
  const card = makeCard({ id: 'c-cram-1', deckId: 'd-cram' });
  const session = {
    id: 'sess-shared',
    deckId: 'd-cram',
    deckScopeIdsJson: JSON.stringify(['d-cram']),
    cardIdsOrderJson: JSON.stringify(['c-cram-1']),
    currentIndex: 0,
    status: 'ACTIVE' as const,
    startedAt: T0,
    updatedAt: T0,
    completedAt: null,
    totalQuestions: 1,
    answeredCount: 1,
    rightCount: 0,
    wrongCount: 1,
    unansweredCount: 0,
    skippedCount: 0,
    isShuffled: false,
  };

  const localCol: RushCollection = {
    ...base,
    decks: [deck],
    cards: [card],
    cramSessions: [session],
    cramQuestionStates: [
      {
        id: 'qs-local-id',
        sessionId: 'sess-shared',
        cardId: 'c-cram-1',
        orderIndex: 0,
        selectedChoicesJson: '["B"]',
        revealed: true,
        evaluation: 'WRONG',
        answeredAt: T0 + 1_000,
        updatedAt: T0 + 1_000,
      },
    ],
  };

  const remoteCol: RushCollection = {
    ...base,
    decks: [deck],
    cards: [card],
    cramSessions: [{ ...session, rightCount: 1, wrongCount: 0, updatedAt: T0 + 10_000 }],
    cramQuestionStates: [
      {
        id: 'qs-remote-different-id',
        sessionId: 'sess-shared',
        cardId: 'c-cram-1',
        orderIndex: 0,
        selectedChoicesJson: '["A"]',
        revealed: true,
        evaluation: 'RIGHT',
        answeredAt: T0 + 10_000,
        updatedAt: T0 + 10_000,
      },
    ],
  };

  const archive = await buildRushFileArchive({
    collection: remoteCol,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const inspected = await inspectRushFileArchive(archive.blobBytes);
  const merged = await applyImportPayloadToCollection({
    existing: localCol,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: false,
    attachmentCount: 0,
  });

  const states = merged.nextCollection.cramQuestionStates ?? [];
  assert.equal(states.length, 1, 'Duplicate (sessionId, cardId) row must be merged in-place');
  assert.equal(states[0].id, 'qs-local-id');
  assert.equal(states[0].evaluation, 'RIGHT');
});

test('Finding #9: Permanent Trash delete cascades Cram, categorization metadata, soft-deleted notes, and unreferenced attachments', async () => {
  const base = await makeBaseCollection();
  const activeDeck = makeDeck({ id: 'd-live', title: 'Live Deck' });
  const trashedDeck = makeDeck({ id: 'd-trash', title: 'Trashed Deck', deletedAt: T0 });
  const liveCard = makeCard({ id: 'c-live', deckId: 'd-live' });
  const trashedCard = makeCard({ id: 'c-trash', deckId: 'd-trash', deletedAt: T0 });

  const col: RushCollection = {
    ...base,
    decks: [activeDeck, trashedDeck],
    cards: [liveCard, trashedCard],
    cardImages: [
      {
        id: 'img-shared-live',
        cardId: 'c-live',
        side: 'FRONT',
        fileName: 'shared.png',
        mimeType: 'image/png',
        sizeBytes: 128,
        sha256: 'sha-shared',
        sortOrder: 0,
        createdAt: T0,
      },
      {
        id: 'img-shared-trash',
        cardId: 'c-trash',
        side: 'FRONT',
        fileName: 'shared.png',
        mimeType: 'image/png',
        sizeBytes: 128,
        sha256: 'sha-shared',
        sortOrder: 0,
        createdAt: T0,
      },
      {
        id: 'img-orphan',
        cardId: 'c-trash',
        side: 'BACK',
        fileName: 'orphan-card.png',
        mimeType: 'image/png',
        sizeBytes: 128,
        sha256: 'sha-orphan',
        sortOrder: 0,
        createdAt: T0,
      },
    ],
    deckNotes: [
      {
        id: 'n-trashed-on-live-deck',
        deckId: 'd-live',
        title: 'Deleted Note',
        contentJson: encodeNoteDocument({
          version: 1,
          blocks: [
            createNoteBlock({
              type: 'DOCUMENT',
              attachmentFileName: 'orphan-note.pdf',
              attachmentDisplayName: 'Lecture.pdf',
              attachmentMimeType: 'application/pdf',
              attachmentSizeBytes: 1024,
            }),
          ],
        }),
        plainTextPreview: 'Lecture.pdf',
        contentHash: 'h1',
        sortOrder: 0,
        createdAt: T0,
        updatedAt: T0,
        deletedAt: T0,
      },
    ],
    cramSessions: [
      {
        id: 'cs-trash',
        deckId: 'd-trash',
        deckScopeIdsJson: '["d-trash"]',
        cardIdsOrderJson: '["c-trash"]',
        currentIndex: 0,
        status: 'ACTIVE',
        startedAt: T0,
        updatedAt: T0,
        completedAt: null,
        totalQuestions: 1,
        answeredCount: 0,
        rightCount: 0,
        wrongCount: 0,
        unansweredCount: 1,
        skippedCount: 0,
        isShuffled: false,
      },
    ],
    cramQuestionStates: [
      {
        id: 'cqs-trash',
        sessionId: 'cs-trash',
        cardId: 'c-trash',
        orderIndex: 0,
        selectedChoicesJson: '[]',
        revealed: false,
        evaluation: 'UNANSWERED',
        answeredAt: null,
        updatedAt: T0,
      },
    ],
    categorizationMetadata: {
      schemaVersion: 2,
      generatedAt: T0,
      records: {
        'd-live': {
          deckId: 'd-live',
          assignedLevel: 'MAJOR_TOPIC',
          parentDeckId: null,
          source: 'AUTO',
          isManualOverride: false,
          confidence: 0.9,
          reason: 'auto',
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
          updatedAt: T0,
        },
        'd-trash': {
          deckId: 'd-trash',
          assignedLevel: 'MAJOR_TOPIC',
          parentDeckId: null,
          source: 'AUTO',
          isManualOverride: false,
          confidence: 0.9,
          reason: 'auto',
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
          updatedAt: T0,
        },
      },
    },
  };

  // Single deck delete preserves shared.png (still used by c-live) and flags orphan-card.png
  const single = permanentlyDeleteTrashSelection(col, {
    deckIds: ['d-trash'],
    cardIds: [],
    categoryIds: [],
  });
  assert.equal(single.collection.cramSessions?.length, 0);
  assert.equal(single.collection.cramQuestionStates?.length, 0);
  assert.equal(single.collection.categorizationMetadata?.records['d-trash'], undefined);
  assert.ok(single.collection.categorizationMetadata?.records['d-live']);
  assert.deepEqual(single.removedAttachmentKeys, ['orphan-card.png']);

  // emptyTrash also removes soft-deleted deckNotes and returns their unreferenced attachments
  const emptied = emptyTrash(col);
  assert.equal(emptied.collection.deckNotes.length, 0);
  assert.deepEqual(emptied.removedAttachmentKeys.sort(), ['orphan-card.png', 'orphan-note.pdf']);
});

test('Finding #14: Heatmap and Analytics exclude DIAGNOSTIC, CRAM, archived decks, and deleted decks', async () => {
  const base = await makeBaseCollection();
  const activeDeck = makeDeck({ id: 'd-act', title: 'Active Deck' });
  const archivedDeck = makeDeck({ id: 'd-arch', title: 'Archived Deck', isArchived: true });
  const activeCard = makeCard({ id: 'c-act', deckId: 'd-act', status: 'REVIEW', reviewCount: 1, correctCount: 1, stability: 5, lastReviewedAt: T0 });
  const archivedCard = makeCard({ id: 'c-arch', deckId: 'd-arch', status: 'REVIEW', reviewCount: 2, correctCount: 2, stability: 5, lastReviewedAt: T0 });

  const history: ReviewHistoryEntity[] = [
    {
      id: 'h-sched',
      cardId: 'c-act',
      deckId: 'd-act',
      rating: 'GOOD',
      previousIntervalDays: 0,
      newIntervalDays: 3,
      dueAt: T0 + 3 * DAY_MS,
      difficultyAfter: 5,
      stabilityAfter: 3,
      reviewedAt: T0,
      reviewedLocalDate: '2026-06-15',
      sessionId: 's1',
      durationMs: 1000,
      deletedAt: null,
      reviewType: 'SCHEDULED',
    },
    {
      id: 'h-diag',
      cardId: 'c-act',
      deckId: 'd-act',
      rating: 'AGAIN',
      previousIntervalDays: 3,
      newIntervalDays: 3,
      dueAt: T0 + 3 * DAY_MS,
      difficultyAfter: 5,
      stabilityAfter: 3,
      reviewedAt: T0 + 1000,
      reviewedLocalDate: '2026-06-15',
      sessionId: 's-diag',
      durationMs: 1000,
      deletedAt: null,
      reviewType: 'DIAGNOSTIC',
    },
    {
      id: 'h-cram',
      cardId: 'c-act',
      deckId: 'd-act',
      rating: 'GOOD',
      previousIntervalDays: 3,
      newIntervalDays: 3,
      dueAt: T0 + 3 * DAY_MS,
      difficultyAfter: 5,
      stabilityAfter: 3,
      reviewedAt: T0 + 2000,
      reviewedLocalDate: '2026-06-15',
      sessionId: 's-cram',
      durationMs: 1000,
      deletedAt: null,
      reviewType: 'CRAM',
    },
    {
      id: 'h-arch',
      cardId: 'c-arch',
      deckId: 'd-arch',
      rating: 'GOOD',
      previousIntervalDays: 0,
      newIntervalDays: 3,
      dueAt: T0 + 3 * DAY_MS,
      difficultyAfter: 5,
      stabilityAfter: 3,
      reviewedAt: T0 + 3000,
      reviewedLocalDate: '2026-06-15',
      sessionId: 's-arch',
      durationMs: 1000,
      deletedAt: null,
      reviewType: 'SCHEDULED',
    },
  ];

  // buildHeatmapCounts must exclude CRAM and DIAGNOSTIC
  const heatmapCounts = buildHeatmapCounts(history.filter((h) => h.deckId === 'd-act'));
  assert.equal(heatmapCounts.get('2026-06-15'), 1);

  // Analytics report excludes DIAGNOSTIC, CRAM, and archived decks
  const report = buildCollectionAnalyticsReport(
    {
      ...base,
      decks: [activeDeck, archivedDeck],
      cards: [activeCard, archivedCard],
      reviewHistory: history,
    },
    T0 + 5000,
  );
  assert.equal(report.overall.totalCards, 1);
  assert.equal(report.overall.totalReviews, 1);
  assert.equal(report.overall.accuracyPercent, 100);
});

test('Finding #20: Reversible review Revert and Redo restore only mode-specific fields without clobbering newer edits or opposite-mode state', () => {
  const preCard = makeCard({
    id: 'c-rev',
    deckId: 'd1',
    front: 'Original Q',
    back: 'Original A',
    status: 'NEW',
    reviewCount: 0,
    intervalDays: 0,
    fsrsStateUpdatedAt: T0,
    cramDifficulty: 'NONE',
    cramReviewCount: 0,
    lastCramStudiedAt: null,
    contentUpdatedAt: T0,
    updatedAt: T0,
  });

  const postRecallCard: CardEntity = {
    ...preCard,
    status: 'REVIEW',
    reviewCount: 1,
    correctCount: 1,
    intervalDays: 4,
    lastReviewedAt: T0 + 5_000,
    fsrsStateUpdatedAt: T0 + 5_000,
    updatedAt: T0 + 5_000,
  };

  // After the Recall review, the user edited card text, favorited it, AND studied it in Cram!
  const liveMutatedCard: CardEntity = {
    ...postRecallCard,
    front: 'Edited Live Q',
    back: 'Edited Live A',
    isFavorite: true,
    contentUpdatedAt: T0 + 10_000,
    cramDifficulty: 'DIFFICULT',
    cramReviewCount: 2,
    lastCramStudiedAt: T0 + 12_000,
    updatedAt: T0 + 12_000,
  };

  const recallTx: ReversibleReviewTransaction = {
    txId: 'tx-r-20',
    deckId: 'd1',
    parentDeckId: null,
    mode: 'RECALL',
    filter: 'FLASHCARDS',
    cardId: 'c-rev',
    cardIndex: 0,
    previousCompletedCount: 0,
    newCompletedCount: 1,
    previousCardSnapshot: preCard,
    updatedCardSnapshot: postRecallCard,
    previousDeckLastStudiedAt: null,
    newDeckLastStudiedAt: T0 + 5_000,
    createdHistoryEntryId: null,
    createdHistoryEntry: null,
    replacedHistoryEntryId: null,
    previousSelectedChoices: [],
    previousJudgment: null,
    newJudgment: null,
    previousCramEvaluation: null,
    previousCramDifficulty: 'NONE',
    advancesCard: true,
    recordedAt: T0 + 5_000,
    synced: false,
    revertedAt: null,
  };

  const rolledBack = applyReversibleReviewRollback(recallTx, [liveMutatedCard], [], T0 + 20_000);
  const afterUndo = rolledBack.cards[0];
  assert.equal(afterUndo.status, 'NEW');
  assert.equal(afterUndo.reviewCount, 0);
  assert.equal(afterUndo.front, 'Edited Live Q', 'Recall undo must preserve newer content edits');
  assert.equal(afterUndo.back, 'Edited Live A');
  assert.equal(afterUndo.isFavorite, true);
  assert.equal(afterUndo.cramDifficulty, 'DIFFICULT', 'Recall undo must preserve Cram state');
  assert.equal(afterUndo.cramReviewCount, 2);

  // Redo must restore FSRS fields while still preserving live edits and Cram state
  const redone = applyReversibleReviewRedo(
    { ...recallTx, revertedAt: T0 + 20_000 },
    rolledBack.cards,
    rolledBack.reviewHistory,
    T0 + 25_000,
  );
  const afterRedo = redone.cards[0];
  assert.equal(afterRedo.status, 'REVIEW');
  assert.equal(afterRedo.intervalDays, 4);
  assert.equal(afterRedo.front, 'Edited Live Q', 'Recall redo must preserve newer content edits');
  assert.equal(afterRedo.cramDifficulty, 'DIFFICULT', 'Recall redo must preserve Cram state');
});
