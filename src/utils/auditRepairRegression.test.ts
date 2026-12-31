import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_RECALL_SCHEDULING_SETTINGS,
  scheduleRecallCard,
} from './recallScheduler';
import {
  buildRecallStudyQueue,
  computeHierarchicalDeckStats,
} from './deckOrganizer';
import {
  buildCollectionAnalyticsReport,
  computeScopeMetrics,
} from './analyticsEngine';
import {
  applyImportPayloadToCollection,
  buildRushFileArchive,
  inspectRushFileArchive,
  type BinaryAttachmentRecord,
} from './rushfileEngine';
import {
  createSerializedSaveQueue,
  isQuotaExceededError,
  persistImportAttachmentsWithRollback,
  syncStoreRecordsIncremental,
  type IncrementalStoreAdapter,
} from './storage';
import { createNoteBlock, encodeNoteDocument } from './noteCodec';
import type {
  CardEntity,
  CramQuestionStateEntity,
  DeckEntity,
  ReviewHistoryEntity,
  RushCollection,
} from '../types/rush';

const BASE_TIME = 1_760_000_000_000;
const DAY_MS = 86_400_000;

function makeDeck(overrides: Partial<DeckEntity> = {}): DeckEntity {
  return {
    id: overrides.id ?? 'deck-1',
    title: overrides.title ?? 'Deck 1',
    description: '',
    categoryId: overrides.categoryId ?? null,
    programCategoryId: overrides.programCategoryId ?? null,
    courseCategoryId: overrides.courseCategoryId ?? null,
    topicCategoryId: overrides.topicCategoryId ?? null,
    parentDeckId: overrides.parentDeckId ?? null,
    isMainDeck: overrides.isMainDeck ?? true,
    coverIcon: 'style',
    sourceType: 'LOCAL',
    sourceUrl: null,
    isPinned: false,
    isFavorite: false,
    isArchived: overrides.isArchived ?? false,
    sortOrder: 0,
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
    lastStudiedAt: null,
    deletedAt: overrides.deletedAt ?? null,
    ...overrides,
  };
}

function makeCard(overrides: Partial<CardEntity> = {}): CardEntity {
  return {
    id: overrides.id ?? 'card-1',
    deckId: overrides.deckId ?? 'deck-1',
    front: overrides.front ?? 'Question front',
    back: overrides.back ?? 'Answer back',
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
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
    contentUpdatedAt: overrides.contentUpdatedAt ?? BASE_TIME,
    fsrsStateUpdatedAt: overrides.fsrsStateUpdatedAt ?? 0,
    deletedAt: null,
    ...overrides,
  };
}

function makeCollection(overrides: Partial<RushCollection> = {}): RushCollection {
  return {
    categories: [],
    decks: [makeDeck()],
    cards: [makeCard()],
    cardImages: [],
    reviewHistory: [],
    deckNotes: [],
    cramSessions: [],
    cramQuestionStates: [],
    diagnosticAssessments: [],
    diagnosticQuestionResults: [],
    activityLogs: [],
    fsrsParameterSets: [],
    settings: {
      themeKey: 'dark_glassy_gloss',
      textScale: 1,
      timerEnabled: false,
      timerSeconds: 30,
      lastDiagnosticAt: null,
    },
    ...overrides,
  };
}

test('M-04: ZIP export namespaces images/ vs note_attachments/ and MERGE deduplicates cardImages idempotently', async () => {
  const sharedBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const noteContent = encodeNoteDocument({
    version: 1,
    blocks: [
      createNoteBlock({
        type: 'IMAGE',
        attachmentFileName: 'shared.png',
        attachmentDisplayName: 'shared.png',
        attachmentMimeType: 'image/png',
      }),
    ],
  });
  const col = makeCollection({
    cardImages: [
      {
        id: 'ci-shared',
        cardId: 'card-1',
        side: 'FRONT',
        fileName: 'shared.png',
        mimeType: 'image/png',
        sizeBytes: sharedBytes.byteLength,
        sha256: '',
        sortOrder: 0,
        createdAt: BASE_TIME,
      },
    ],
    deckNotes: [
      {
        id: 'note-1',
        deckId: 'deck-1',
        title: 'Note with shared image',
        contentJson: noteContent,
        plainTextPreview: 'shared.png',
        contentHash: '',
        sortOrder: 0,
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        deletedAt: null,
      },
    ],
  });

  const { blobBytes, manifest } = await buildRushFileArchive({
    collection: col,
    deckIds: null,
    includeProgress: true,
    readAttachment: async (name) =>
      name === 'shared.png'
        ? { fileName: 'shared.png', displayName: 'shared.png', mimeType: 'image/png', bytes: sharedBytes }
        : null,
  });

  // Both namespaced ZIP paths must exist without collision
  assert.ok(manifest.attachments.some((a) => a.archivePath === 'note_attachments/shared.png'));
  assert.ok(manifest.attachments.some((a) => a.archivePath === 'images/shared.png'));

  const inspected = await inspectRushFileArchive(blobBytes);
  // Merging into existing collection twice must remain idempotent (never duplicate cardImages)
  const firstMerge = await applyImportPayloadToCollection({
    existing: col,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: inspected.manifest.attachmentCount,
  });
  const secondMerge = await applyImportPayloadToCollection({
    existing: firstMerge.nextCollection,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: inspected.manifest.attachmentCount,
  });
  assert.equal(firstMerge.nextCollection.cardImages.length, 1);
  assert.equal(secondMerge.nextCollection.cardImages.length, 1);
});

test('C-01: CramQuestionStateEntity canonical sourceDeckId round-trips and accepts legacy deckId fallback', async () => {
  const state: CramQuestionStateEntity = {
    id: 'cqs-1',
    sessionId: 'cram-sess-1',
    cardId: 'card-1',
    sourceDeckId: 'deck-1',
    categoryIdSnapshot: 'cat-1',
    orderIndex: 0,
    evaluation: 'RIGHT',
    selectedChoiceLabel: 'B',
    evaluatedAt: BASE_TIME + 5000,
    updatedAt: BASE_TIME + 5000,
  };
  const col = makeCollection({
    cramSessions: [
      {
        id: 'cram-sess-1',
        deckId: 'deck-1',
        deckTitleSnapshot: 'Deck 1',
        includeSubdecks: false,
        studyScope: 'ALL_CARDS',
        orderMode: 'SHUFFLED',
        status: 'ACTIVE',
        totalQuestions: 1,
        currentIndex: 0,
        rightCount: 1,
        wrongCount: 0,
        skippedCount: 0,
        startedAt: BASE_TIME,
        updatedAt: BASE_TIME + 5000,
        completedAt: null,
        deletedAt: null,
      },
    ],
    cramQuestionStates: [state],
  });

  const { blobBytes } = await buildRushFileArchive({
    collection: col,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const inspected = await inspectRushFileArchive(blobBytes);
  assert.equal(inspected.payload.cramQuestionStates?.[0].sourceDeckId, 'deck-1');
  assert.equal(inspected.payload.cramQuestionStates?.[0].categoryIdSnapshot, 'cat-1');

  // Simulate legacy payload carrying only `deckId` instead of `sourceDeckId`
  const legacyPayload = {
    ...inspected.payload,
    cramQuestionStates: [
      {
        id: 'cqs-legacy',
        sessionId: 'cram-sess-1',
        cardId: 'card-1',
        deckId: 'deck-1',
        orderIndex: 1,
        evaluation: 'WRONG',
        selectedChoiceLabel: 'A',
        evaluatedAt: BASE_TIME + 6000,
        updatedAt: BASE_TIME + 6000,
      } as unknown as CramQuestionStateEntity,
    ],
  };
  const merged = await applyImportPayloadToCollection({
    existing: makeCollection({ cramSessions: col.cramSessions }),
    payload: legacyPayload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });
  const restoredLegacy = merged.nextCollection.cramQuestionStates?.find((q) => q.id === 'cqs-legacy');
  assert.ok(restoredLegacy);
  assert.equal(restoredLegacy!.sourceDeckId, 'deck-1');
});

test('M-05 & S-01: Independent field-timestamp merge preserves Device A content edit AND Device B FSRS review', async () => {
  const localCard = makeCard({
    id: 'card-sync-1',
    front: 'Edited prompt on Device A',
    back: 'Edited rationale on Device A',
    status: 'NEW',
    reviewCount: 0,
    stability: 0,
    contentUpdatedAt: BASE_TIME + 20_000,
    fsrsStateUpdatedAt: BASE_TIME,
    updatedAt: BASE_TIME + 20_000,
  });
  const remoteCard = makeCard({
    id: 'card-sync-1',
    front: 'Older prompt on Device B',
    back: 'Older rationale on Device B',
    status: 'REVIEW',
    reviewCount: 4,
    correctCount: 4,
    stability: 14.2,
    intervalDays: 14,
    lastReviewedAt: BASE_TIME + 15_000,
    dueAt: BASE_TIME + 15_000 + 14 * DAY_MS,
    contentUpdatedAt: BASE_TIME + 1_000,
    fsrsStateUpdatedAt: BASE_TIME + 15_000,
    updatedAt: BASE_TIME + 15_000,
  });

  const existing = makeCollection({ cards: [localCard] });
  const incomingCol = makeCollection({ cards: [remoteCard] });
  const { blobBytes } = await buildRushFileArchive({
    collection: incomingCol,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const inspected = await inspectRushFileArchive(blobBytes);

  const { nextCollection } = await applyImportPayloadToCollection({
    existing,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });
  const merged = nextCollection.cards.find((c) => c.id === 'card-sync-1');
  assert.ok(merged);
  // Device A's newer content edit is preserved
  assert.equal(merged!.front, 'Edited prompt on Device A');
  assert.equal(merged!.back, 'Edited rationale on Device A');
  // Device B's newer FSRS review state is ALSO preserved
  assert.equal(merged!.status, 'REVIEW');
  assert.equal(merged!.reviewCount, 4);
  assert.equal(merged!.stability, 14.2);
  assert.equal(merged!.intervalDays, 14);
});

test('S-02: Recall reviews preserve manual cramDifficulty while still auto-classifying NONE', () => {
  const manualEasyCard = makeCard({
    id: 'card-manual',
    cramDifficulty: 'EASY',
  });
  const afterAgain = scheduleRecallCard(manualEasyCard, 'AGAIN', BASE_TIME + 1000);
  assert.equal(
    afterAgain.updatedCard.cramDifficulty,
    'EASY',
    'Manual cramDifficulty must not be overwritten by Recall AGAIN rating',
  );
  assert.equal(afterAgain.updatedCard.fsrsStateUpdatedAt, BASE_TIME + 1000);
  assert.equal(afterAgain.updatedCard.contentUpdatedAt, BASE_TIME);

  const autoCard = makeCard({
    id: 'card-auto',
    cramDifficulty: 'NONE',
  });
  const autoAfterAgain = scheduleRecallCard(autoCard, 'AGAIN', BASE_TIME + 1000);
  assert.equal(autoAfterAgain.updatedCard.cramDifficulty, 'DIFFICULT');
});

test('S-03: Overdue LEARNING and RELEARNING cards are never capped by maxReviewsPerDay', () => {
  const cards: CardEntity[] = [
    makeCard({ id: 'learn-1', status: 'LEARNING', dueAt: BASE_TIME - 60_000 }),
    makeCard({ id: 'relearn-1', status: 'RELEARNING', dueAt: BASE_TIME - 30_000 }),
    makeCard({ id: 'rev-1', status: 'REVIEW', dueAt: BASE_TIME - 120_000 }),
    makeCard({ id: 'rev-2', status: 'REVIEW', dueAt: BASE_TIME - 90_000 }),
    makeCard({ id: 'rev-3', status: 'REVIEW', dueAt: BASE_TIME - 60_000 }),
  ];

  const queue = buildRecallStudyQueue(cards, BASE_TIME, {
    maxReviewsPerDay: 1,
    newCardsPerDay: 10,
    alreadyReviewsToday: 0,
    alreadyNewToday: 0,
  });

  const ids = queue.map((c) => c.id);
  assert.ok(ids.includes('learn-1'), 'Overdue LEARNING card must bypass maxReviewsPerDay');
  assert.ok(ids.includes('relearn-1'), 'Overdue RELEARNING card must bypass maxReviewsPerDay');
  const reviewCountInQueue = queue.filter((c) => c.status === 'REVIEW').length;
  assert.equal(reviewCountInQueue, 1, 'Overdue REVIEW cards must still respect maxReviewsPerDay');
});

test('S-04: Single learning step [10] graduates NEW card on GOOD and clamps negative learningStepIndex', () => {
  const singleStepSettings = {
    ...DEFAULT_RECALL_SCHEDULING_SETTINGS,
    learningStepsMinutes: [10],
  };
  const newCard = makeCard({ id: 'card-single-step', status: 'NEW', learningStepIndex: -3 });
  const outcome = scheduleRecallCard(newCard, 'GOOD', BASE_TIME, singleStepSettings);
  assert.equal(outcome.updatedCard.status, 'REVIEW');
  assert.ok(outcome.intervalDays >= 1);
  assert.equal(outcome.updatedCard.learningStepIndex, 0);
});

test('P-02: Incremental store sync preserves prior committed data on mid-write QuotaExceededError and serializes concurrent saves', async () => {
  // Simulate an IndexedDB store with 3 previously committed records
  const committed = new Map<string, { id: string; v: number }>([
    ['k1', { id: 'k1', v: 1 }],
    ['k2', { id: 'k2', v: 1 }],
    ['k3', { id: 'k3', v: 1 }],
  ]);

  let putChunkCalls = 0;
  let deleteCalls = 0;
  const failingAdapter: IncrementalStoreAdapter<{ id: string; v: number }> = {
    async getAllKeys() {
      return Array.from(committed.keys());
    },
    async putChunk(items) {
      putChunkCalls++;
      if (putChunkCalls === 2) {
        const err = Object.assign(new Error('QuotaExceededError: disk full'), {
          name: 'QuotaExceededError',
        });
        throw err;
      }
      for (const item of items) {
        committed.set(item.id, item);
      }
    },
    async deleteKeysChunk(keys) {
      deleteCalls++;
      for (const k of keys) committed.delete(k);
    },
  };

  const nextItems = [
    { id: 'k1', v: 2 },
    { id: 'k2', v: 2 },
    { id: 'k4', v: 2 },
  ];

  await assert.rejects(
    () => syncStoreRecordsIncremental(failingAdapter, nextItems, (i) => i.id, 2),
    (err) => isQuotaExceededError(err),
  );
  // Prior committed keys k2 and k3 were NEVER cleared before failure!
  assert.equal(deleteCalls, 0);
  assert.ok(committed.has('k1'));
  assert.ok(committed.has('k2'));
  assert.ok(committed.has('k3'), 'Obsolete key k3 must not be deleted until all upserts succeed');

  // Now run cleanly without failure: k4 upserted, obsolete k3 deleted
  const cleanAdapter: IncrementalStoreAdapter<{ id: string; v: number }> = {
    async getAllKeys() {
      return Array.from(committed.keys());
    },
    async putChunk(items) {
      for (const item of items) committed.set(item.id, item);
    },
    async deleteKeysChunk(keys) {
      for (const k of keys) committed.delete(k);
    },
  };
  const res = await syncStoreRecordsIncremental(cleanAdapter, nextItems, (i) => i.id, 2);
  assert.equal(res.upserted, 3);
  assert.equal(res.deleted, 1);
  assert.deepEqual(Array.from(committed.keys()).sort(), ['k1', 'k2', 'k4']);

  // Serialized save queue: concurrent calls never overlap and always commit the latest snapshot
  let activeWriters = 0;
  let maxConcurrent = 0;
  const writtenOrder: number[] = [];
  const queue = createSerializedSaveQueue<number>(async (snap) => {
    activeWriters++;
    maxConcurrent = Math.max(maxConcurrent, activeWriters);
    await new Promise((r) => setTimeout(r, 10));
    writtenOrder.push(snap);
    activeWriters--;
  });

  const p1 = queue.enqueue(1);
  queue.enqueue(2);
  queue.enqueue(3);
  const p4 = queue.enqueue(4);
  await Promise.all([p1, p4]);
  await queue.flush();

  assert.equal(maxConcurrent, 1, 'Serialized write queue must never overlap writers');
  assert.equal(writtenOrder[writtenOrder.length - 1], 4, 'Latest snapshot must be committed last');
  assert.ok(writtenOrder.length <= 2, 'Intermediate rapid snapshots should coalesce');
});

test('IE-02: persistImportAttachmentsWithRollback deletes only newly written attachments on failure/abort', async () => {
  const store = new Map<string, BinaryAttachmentRecord>([
    [
      'existing.png',
      {
        fileName: 'existing.png',
        displayName: 'existing.png',
        mimeType: 'image/png',
        bytes: new Uint8Array([9, 9, 9]),
      },
    ],
  ]);

  const incoming: BinaryAttachmentRecord[] = [
    { fileName: 'existing.png', displayName: 'existing.png', mimeType: 'image/png', bytes: new Uint8Array([1]) },
    { fileName: 'new-1.pdf', displayName: 'new-1.pdf', mimeType: 'application/pdf', bytes: new Uint8Array([2]) },
    { fileName: 'new-2.pdf', displayName: 'new-2.pdf', mimeType: 'application/pdf', bytes: new Uint8Array([3]) },
  ];

  const controller = new AbortController();
  let writes = 0;
  await assert.rejects(
    () =>
      persistImportAttachmentsWithRollback({
        attachments: incoming,
        signal: controller.signal,
        existsFn: async (name) => store.has(name),
        saveFn: async (rec) => {
          writes++;
          if (writes === 3) {
            controller.abort();
            throw new Error('Write interrupted');
          }
          store.set(rec.fileName, rec);
        },
        deleteFn: async (name) => {
          store.delete(name);
        },
      }),
    /Write interrupted/,
  );

  // Pre-existing attachment must still exist; newly written new-1.pdf must be rolled back!
  assert.ok(store.has('existing.png'), 'Pre-existing attachment must never be deleted during rollback');
  assert.ok(!store.has('new-1.pdf'), 'Newly written attachment must be rolled back on failed import');
  assert.ok(!store.has('new-2.pdf'));
});

test('A-02 & A-03: Archived decks excluded from analytics and non-NEW null dueAt cards agree across engines', () => {
  const activeDeck = makeDeck({ id: 'd-active', title: 'Active Deck', isArchived: false });
  const archivedDeck = makeDeck({ id: 'd-arch', title: 'Archived Deck', isArchived: true });

  const cards: CardEntity[] = [
    makeCard({ id: 'c-new', deckId: 'd-active', status: 'NEW', dueAt: null }),
    makeCard({ id: 'c-learn-null', deckId: 'd-active', status: 'LEARNING', dueAt: null, reviewCount: 1 }),
    makeCard({
      id: 'c-learn-due',
      deckId: 'd-active',
      status: 'LEARNING',
      dueAt: BASE_TIME - 1000,
      reviewCount: 1,
      stability: 2.0,
    }),
    makeCard({
      id: 'c-rev-future',
      deckId: 'd-active',
      status: 'REVIEW',
      dueAt: BASE_TIME + 5 * DAY_MS,
      reviewCount: 3,
      correctCount: 3,
      stability: 10.0,
    }),
    makeCard({
      id: 'c-archived',
      deckId: 'd-arch',
      status: 'REVIEW',
      dueAt: BASE_TIME - 1000,
      reviewCount: 5,
      stability: 20.0,
    }),
  ];

  const history: ReviewHistoryEntity[] = [
    {
      id: 'h-1',
      cardId: 'c-rev-future',
      deckId: 'd-active',
      rating: 'GOOD',
      previousIntervalDays: 4,
      newIntervalDays: 10,
      dueAt: BASE_TIME + 5 * DAY_MS,
      difficultyAfter: 4.5,
      stabilityAfter: 10.0,
      reviewedAt: BASE_TIME - DAY_MS,
      sessionId: 's1',
      durationMs: 2000,
      deletedAt: null,
      reviewType: 'SCHEDULED',
    },
  ];

  const report = buildCollectionAnalyticsReport(
    makeCollection({ decks: [activeDeck, archivedDeck], cards, reviewHistory: history }),
    BASE_TIME,
  );
  // Archived deck's card is excluded -> 4 active cards
  assert.equal(report.overall.totalCards, 4);
  // Due cards: c-new (NEW, null dueAt) + c-learn-due (LEARNING, dueAt <= now).
  // c-learn-null (LEARNING with null dueAt) is NOT counted as due!
  assert.equal(report.overall.dueCards, 2);
  // averageStabilityDays averages ONLY cards with stability > 0: (2.0 + 10.0) / 2 = 6.0
  assert.equal(report.overall.averageStabilityDays, 6.0);

  // Verify parity with deckOrganizer.computeHierarchicalDeckStats
  const stats = computeHierarchicalDeckStats([activeDeck], cards.filter((c) => c.deckId === 'd-active'), [], BASE_TIME);
  const activeStats = stats.get('d-active')!;
  assert.equal(activeStats.totalCards, 4);
  assert.equal(activeStats.dueCards, 2);

  // Verify computeScopeMetrics parity directly
  const direct = computeScopeMetrics({
    cards: cards.filter((c) => c.deckId === 'd-active'),
    reviewHistory: history,
    nowMs: BASE_TIME,
  });
  assert.equal(direct.dueCards, report.overall.dueCards);
  assert.equal(direct.averageStabilityDays, report.overall.averageStabilityDays);
});
