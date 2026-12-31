import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeedData } from '../data/seedData';
import type { CardEntity, DeckEntity, ReviewHistoryEntity, RushCollection } from '../types/rush';
import {
  collectDescendantDeckIds,
  computeHierarchicalDeckStats,
  isCardDueForRecall,
} from './deckOrganizer';
import {
  applyCardRedoToQueue,
  applyReversibleReviewRedo,
  applyReversibleReviewRollback,
  findLatestRedoableTransactionIndex,
  findLatestRevertibleTransactionIndex,
  reconcileChoicesAndEvidence,
  type ReversibleReviewTransaction,
} from './mcqAdaptive';
import {
  applyImportPayloadToCollection,
  buildRushFileArchive,
  inspectRushFileArchive,
  type BinaryAttachmentRecord,
} from './rushfileEngine';
import { persistImportAttachmentsTransactionally } from './storage';

async function makeCollectionFixture(): Promise<RushCollection> {
  return (await createSeedData()).collection;
}

function makeCard(overrides: Partial<CardEntity> = {}): CardEntity {
  const now = 1_750_000_000_000;
  return {
    id: 'card-test-1',
    deckId: 'deck-test-1',
    front: 'Front question',
    back: 'Back answer',
    notes: '',
    cardType: 'BASIC',
    typeMetadataJson: null,
    status: 'NEW',
    difficulty: 5.0,
    stability: 1.0,
    intervalDays: 0,
    previousIntervalDays: 0,
    reviewCount: 0,
    correctCount: 0,
    lapses: 0,
    dueAt: null,
    lastReviewedAt: null,
    learningStepIndex: 0,
    cramDifficulty: 'NONE',
    cramReviewCount: 0,
    lastCramStudiedAt: null,
    isFavorite: false,
    categoryId: null,
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
    contentUpdatedAt: now,
    fsrsStateUpdatedAt: 0,
    deletedAt: null,
    ...overrides,
  };
}

function makeDeck(overrides: Partial<DeckEntity> = {}): DeckEntity {
  const now = 1_750_000_000_000;
  return {
    id: 'deck-test-1',
    title: 'Test Deck',
    description: '',
    categoryId: null,
    programCategoryId: null,
    courseCategoryId: null,
    topicCategoryId: null,
    parentDeckId: null,
    isMainDeck: true,
    isFavorite: false,
    isPinned: false,
    isArchived: false,
    coverIcon: '📚',
    sourceType: 'LOCAL',
    sourceUrl: null,
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
    lastStudiedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

test('Finding #2: includeProgress=false strips fsrsStateUpdatedAt to 0 on .rush export', async () => {
  const collection = await makeCollectionFixture();
  const targetCard = collection.cards[0];
  targetCard.status = 'REVIEW';
  targetCard.reviewCount = 4;
  targetCard.correctCount = 3;
  targetCard.intervalDays = 12;
  targetCard.fsrsStateUpdatedAt = 1_760_000_123_456;
  targetCard.lastReviewedAt = 1_760_000_123_456;

  const { blobBytes } = await buildRushFileArchive({
    collection,
    deckIds: null,
    includeProgress: false,
    readAttachment: async () => null,
  });
  const inspected = await inspectRushFileArchive(blobBytes);
  const exported = inspected.payload.cards.find((c) => c.id === targetCard.id);
  assert.ok(exported, 'exported card should exist');
  assert.equal(exported.status, 'NEW');
  assert.equal(exported.reviewCount, 0);
  assert.equal(exported.correctCount, 0);
  assert.equal(exported.fsrsStateUpdatedAt, 0);
  assert.equal(exported.lastReviewedAt, null);
});

test('Finding #4: non-NEW card with dueAt=null is excluded from Recall due counts', () => {
  const now = 1_750_000_000_000;
  const deck = makeDeck({ id: 'd1' });
  const dueReviewCard = makeCard({
    id: 'c-due',
    deckId: 'd1',
    status: 'REVIEW',
    dueAt: now - 1_000,
    intervalDays: 2,
  });
  const nullDueReviewCard = makeCard({
    id: 'c-null-due',
    deckId: 'd1',
    status: 'REVIEW',
    dueAt: null,
    intervalDays: 2,
  });
  const newCard = makeCard({
    id: 'c-new',
    deckId: 'd1',
    status: 'NEW',
    dueAt: null,
  });

  assert.equal(isCardDueForRecall(dueReviewCard, now), true);
  assert.equal(isCardDueForRecall(nullDueReviewCard, now), false);
  assert.equal(isCardDueForRecall(newCard, now), true);

  const stats = computeHierarchicalDeckStats([deck], [dueReviewCard, nullDueReviewCard, newCard], [], now);
  assert.equal(stats.get('d1')?.dueCards, 2);
  assert.equal(stats.get('d1')?.newCards, 1);
});

test('Finding #7: Revert always tombstones reviewHistory (even when synced=false) and decouples Cram vs Recall timestamps', () => {
  const t0 = 1_750_000_000_000;
  const t1 = t0 + 10_000;
  const t2 = t0 + 20_000;

  const baseCard = makeCard({
    id: 'card-r1',
    deckId: 'd1',
    status: 'REVIEW',
    intervalDays: 5,
    reviewCount: 2,
    fsrsStateUpdatedAt: t0,
    lastReviewedAt: t0,
    lastCramStudiedAt: t0 - 5_000,
    updatedAt: t0,
  });
  const ratedCard = {
    ...baseCard,
    intervalDays: 12,
    reviewCount: 3,
    lastReviewedAt: t1,
    fsrsStateUpdatedAt: t1,
    updatedAt: t1,
  };
  const historyRow: ReviewHistoryEntity = {
    id: 'hist-1',
    cardId: 'card-r1',
    deckId: 'd1',
    rating: 'GOOD',
    previousIntervalDays: 5,
    newIntervalDays: 12,
    dueAt: t1 + 12 * 86_400_000,
    difficultyAfter: 4.8,
    stabilityAfter: 12,
    reviewedAt: t1,
    reviewedLocalDate: '2026-06-15',
    sessionId: 'sess-1',
    durationMs: 1200,
    deletedAt: null,
    reviewType: 'SCHEDULED',
  };

  const recallTx: ReversibleReviewTransaction = {
    txId: 'tx-recall-1',
    deckId: 'd1',
    parentDeckId: null,
    mode: 'RECALL',
    filter: 'FLASHCARDS',
    cardId: 'card-r1',
    cardIndex: 0,
    previousCompletedCount: 0,
    newCompletedCount: 1,
    previousCardSnapshot: baseCard,
    updatedCardSnapshot: ratedCard,
    previousDeckLastStudiedAt: t0,
    newDeckLastStudiedAt: t1,
    createdHistoryEntryId: 'hist-1',
    createdHistoryEntry: historyRow,
    replacedHistoryEntryId: null,
    previousSelectedChoices: [],
    previousJudgment: null,
    newJudgment: null,
    previousCramEvaluation: null,
    previousCramDifficulty: 'NONE',
    advancesCard: true,
    recordedAt: t1,
    synced: false, // Unsynced local review MUST still be tombstoned!
    revertedAt: null,
  };

  const rolledRecall = applyReversibleReviewRollback(recallTx, [ratedCard], [historyRow], t2);
  const tombstoned = rolledRecall.reviewHistory.find((h) => h.id === 'hist-1');
  assert.ok(tombstoned, 'reverted history row must remain as a tombstone rather than being hard-deleted');
  assert.equal(tombstoned.deletedAt, t2);
  assert.equal(rolledRecall.cards[0].fsrsStateUpdatedAt, t2);
  assert.equal(rolledRecall.cards[0].lastCramStudiedAt, baseCard.lastCramStudiedAt);

  // Now verify CRAM rollback does NOT modify fsrsStateUpdatedAt.
  const cramAfter = {
    ...baseCard,
    cramDifficulty: 'DIFFICULT' as const,
    cramReviewCount: 1,
    lastCramStudiedAt: t1,
    updatedAt: t1,
  };
  const cramTx: ReversibleReviewTransaction = {
    ...recallTx,
    txId: 'tx-cram-1',
    mode: 'CRAM',
    previousCardSnapshot: baseCard,
    updatedCardSnapshot: cramAfter,
    createdHistoryEntryId: null,
    createdHistoryEntry: null,
  };
  const rolledCram = applyReversibleReviewRollback(cramTx, [cramAfter], [], t2);
  assert.equal(rolledCram.cards[0].fsrsStateUpdatedAt, baseCard.fsrsStateUpdatedAt);
  assert.equal(rolledCram.cards[0].lastCramStudiedAt, t2);
  assert.equal(rolledCram.cards[0].cramDifficulty, 'NONE');
});

test('Finding #8: Redo keeps old tombstoned reviewHistory deleted, mints fresh UUID, and converges cleanly on MERGE sync', async () => {
  const t0 = 1_750_000_000_000;
  const t1 = t0 + 10_000;
  const t2 = t0 + 20_000;
  const t3 = t0 + 30_000;

  const baseCard = makeCard({
    id: 'card-sync-1',
    deckId: 'd-sync',
    status: 'NEW',
    fsrsStateUpdatedAt: t0,
    updatedAt: t0,
  });
  const ratedCard = {
    ...baseCard,
    status: 'REVIEW' as const,
    intervalDays: 4,
    reviewCount: 1,
    lastReviewedAt: t1,
    fsrsStateUpdatedAt: t1,
    updatedAt: t1,
  };
  const origHistory: ReviewHistoryEntity = {
    id: 'hist-orig',
    cardId: 'card-sync-1',
    deckId: 'd-sync',
    rating: 'GOOD',
    previousIntervalDays: 0,
    newIntervalDays: 4,
    dueAt: t1 + 4 * 86_400_000,
    difficultyAfter: 5.0,
    stabilityAfter: 4.0,
    reviewedAt: t1,
    reviewedLocalDate: '2026-06-15',
    sessionId: 's1',
    durationMs: 1000,
    deletedAt: null,
    reviewType: 'SCHEDULED',
  };
  const tx: ReversibleReviewTransaction = {
    txId: 'tx-sync-1',
    deckId: 'd-sync',
    parentDeckId: null,
    mode: 'RECALL',
    filter: 'FLASHCARDS',
    cardId: 'card-sync-1',
    cardIndex: 0,
    previousCompletedCount: 0,
    newCompletedCount: 1,
    previousCardSnapshot: baseCard,
    updatedCardSnapshot: ratedCard,
    previousDeckLastStudiedAt: null,
    newDeckLastStudiedAt: t1,
    createdHistoryEntryId: 'hist-orig',
    createdHistoryEntry: origHistory,
    replacedHistoryEntryId: null,
    previousSelectedChoices: [],
    previousJudgment: null,
    newJudgment: null,
    previousCramEvaluation: null,
    previousCramDifficulty: 'NONE',
    advancesCard: true,
    recordedAt: t1,
    synced: true,
    revertedAt: null,
  };

  // Device A reverts at t2
  const reverted = applyReversibleReviewRollback(tx, [ratedCard], [origHistory], t2);
  const revertedTx: ReversibleReviewTransaction = { ...tx, revertedAt: t2 };

  // Device A then redoes at t3 with a fresh history UUID
  const redone = applyReversibleReviewRedo(
    revertedTx,
    reverted.cards,
    reverted.reviewHistory,
    t3,
    'hist-redone-fresh',
  );
  assert.equal(redone.redoneHistoryEntryId, 'hist-redone-fresh');
  assert.equal(redone.cards[0].fsrsStateUpdatedAt, t3);

  const oldRow = redone.reviewHistory.find((h) => h.id === 'hist-orig');
  const newRow = redone.reviewHistory.find((h) => h.id === 'hist-redone-fresh');
  assert.ok(oldRow && oldRow.deletedAt != null, 'original tombstoned row must stay deleted');
  assert.ok(newRow && newRow.deletedAt == null, 'redone row must be active with a fresh ID');

  // Device B still has the reverted tombstone state; merging Device A's redone backup into Device B must converge cleanly.
  const baseCollection = await makeCollectionFixture();
  const deck = makeDeck({ id: 'd-sync', title: 'Sync Deck' });
  const deviceB: RushCollection = {
    ...baseCollection,
    decks: [deck],
    cards: reverted.cards,
    reviewHistory: reverted.reviewHistory,
    deckNotes: [],
    cardImages: [],
  };
  const deviceA: RushCollection = {
    ...deviceB,
    cards: redone.cards,
    reviewHistory: redone.reviewHistory,
  };
  const { blobBytes } = await buildRushFileArchive({
    collection: deviceA,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const inspected = await inspectRushFileArchive(blobBytes);
  const merged = await applyImportPayloadToCollection({
    existing: deviceB,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: false,
    attachmentCount: 0,
  });

  const activeRows = merged.nextCollection.reviewHistory.filter(
    (h) => h.cardId === 'card-sync-1' && h.deletedAt == null,
  );
  assert.equal(activeRows.length, 1);
  assert.equal(activeRows[0].id, 'hist-redone-fresh');
  assert.equal(merged.nextCollection.cards[0].status, 'REVIEW');
  assert.equal(merged.nextCollection.cards[0].fsrsStateUpdatedAt, t3);
});

test('Finding #11: archived subdecks are excluded from default descendant scope and hierarchical deck stats', () => {
  const now = 1_750_000_000_000;
  const parent = makeDeck({ id: 'root', title: 'Anatomy', isArchived: false });
  const activeChild = makeDeck({
    id: 'child-active',
    parentDeckId: 'root',
    isMainDeck: false,
    isArchived: false,
  });
  const archivedChild = makeDeck({
    id: 'child-archived',
    parentDeckId: 'root',
    isMainDeck: false,
    isArchived: true,
  });
  const grandchildUnderArchived = makeDeck({
    id: 'grandchild',
    parentDeckId: 'child-archived',
    isMainDeck: false,
    isArchived: false,
  });
  const decks = [parent, activeChild, archivedChild, grandchildUnderArchived];

  const defaultScope = collectDescendantDeckIds('root', decks);
  assert.deepEqual(defaultScope.sort(), ['child-active', 'root']);

  const fullScope = collectDescendantDeckIds('root', decks, { includeArchived: true });
  assert.deepEqual(fullScope.sort(), ['child-active', 'child-archived', 'grandchild', 'root']);

  const cards = [
    makeCard({ id: 'c1', deckId: 'child-active', status: 'NEW' }),
    makeCard({ id: 'c2', deckId: 'child-archived', status: 'REVIEW', dueAt: now - 1000 }),
    makeCard({ id: 'c3', deckId: 'grandchild', status: 'REVIEW', dueAt: now - 1000 }),
  ];
  const stats = computeHierarchicalDeckStats(decks, cards, [], now);
  assert.equal(stats.get('root')?.totalCards, 1);
  assert.equal(stats.get('root')?.dueCards, 1);
  assert.equal(stats.get('child-archived'), undefined);
});

test('Finding #12: selective .rush export excludes orphan cramQuestionStates outside selected decks', async () => {
  const base = await makeCollectionFixture();
  const deckA = makeDeck({ id: 'deck-a', title: 'Deck A' });
  const deckB = makeDeck({ id: 'deck-b', title: 'Deck B' });
  const cardA = makeCard({ id: 'card-a', deckId: 'deck-a' });
  const cardB = makeCard({ id: 'card-b', deckId: 'deck-b' });

  const collection: RushCollection = {
    ...base,
    decks: [deckA, deckB],
    cards: [cardA, cardB],
    reviewHistory: [],
    deckNotes: [],
    cardImages: [],
    cramSessions: [
      {
        id: 'sess-a',
        deckId: 'deck-a',
        deckScopeIdsJson: JSON.stringify(['deck-a']),
        cardIdsOrderJson: JSON.stringify(['card-a', 'card-b']),
        currentIndex: 0,
        status: 'ACTIVE',
        startedAt: 1_750_000_000_000,
        updatedAt: 1_750_000_000_000,
        completedAt: null,
        totalQuestions: 2,
        answeredCount: 1,
        rightCount: 1,
        wrongCount: 0,
        unansweredCount: 1,
        skippedCount: 0,
        isShuffled: false,
      },
      {
        id: 'sess-b',
        deckId: 'deck-b',
        deckScopeIdsJson: JSON.stringify(['deck-b']),
        cardIdsOrderJson: JSON.stringify(['card-b']),
        currentIndex: 0,
        status: 'ACTIVE',
        startedAt: 1_750_000_000_000,
        updatedAt: 1_750_000_000_000,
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
        id: 'qs-in-scope',
        sessionId: 'sess-a',
        cardId: 'card-a',
        orderIndex: 0,
        selectedChoicesJson: '["A"]',
        revealed: true,
        evaluation: 'RIGHT',
        answeredAt: 1_750_000_001_000,
        updatedAt: 1_750_000_001_000,
      },
      {
        id: 'qs-foreign-card',
        sessionId: 'sess-a',
        cardId: 'card-b',
        orderIndex: 1,
        selectedChoicesJson: '[]',
        revealed: false,
        evaluation: 'UNANSWERED',
        answeredAt: null,
        updatedAt: 1_750_000_000_000,
      },
      {
        id: 'qs-foreign-session',
        sessionId: 'sess-b',
        cardId: 'card-a',
        orderIndex: 0,
        selectedChoicesJson: '[]',
        revealed: false,
        evaluation: 'UNANSWERED',
        answeredAt: null,
        updatedAt: 1_750_000_000_000,
      },
    ],
  };

  const { blobBytes } = await buildRushFileArchive({
    collection,
    deckIds: new Set(['deck-a']),
    includeProgress: true,
    readAttachment: async () => null,
  });
  const inspected = await inspectRushFileArchive(blobBytes);
  const exportedStates = inspected.payload.cramQuestionStates ?? [];
  assert.deepEqual(
    exportedStates.map((s) => s.id),
    ['qs-in-scope'],
  );
});

test('Findings #13 & #17: transactional attachment persistence skips unchanged bytes and rolls back BOTH new and overwritten attachments on commit failure', async () => {
  const store = new Map<string, BinaryAttachmentRecord>([
    [
      'existing-same.png',
      {
        fileName: 'existing-same.png',
        displayName: 'same.png',
        mimeType: 'image/png',
        bytes: new Uint8Array([1, 2, 3]),
      },
    ],
    [
      'existing-overwrite.png',
      {
        fileName: 'existing-overwrite.png',
        displayName: 'old.png',
        mimeType: 'image/png',
        bytes: new Uint8Array([9, 9, 9]),
      },
    ],
  ]);

  let saveCalls = 0;
  const txn = await persistImportAttachmentsTransactionally({
    attachments: [
      {
        fileName: 'existing-same.png',
        displayName: 'same.png',
        mimeType: 'image/png',
        bytes: new Uint8Array([1, 2, 3]),
      },
      {
        fileName: 'existing-overwrite.png',
        displayName: 'new.png',
        mimeType: 'image/png',
        bytes: new Uint8Array([4, 5, 6]),
      },
      {
        fileName: 'brand-new.png',
        displayName: 'brand-new.png',
        mimeType: 'image/png',
        bytes: new Uint8Array([7, 8]),
      },
    ],
    readFn: async (name) => store.get(name) ?? null,
    saveFn: async (rec) => {
      saveCalls += 1;
      store.set(rec.fileName, { ...rec, bytes: rec.bytes.slice() });
    },
    deleteFn: async (name) => {
      store.delete(name);
    },
  });

  assert.equal(txn.skippedUnchanged, 1);
  assert.equal(saveCalls, 2); // Skipped identical file
  assert.deepEqual(txn.newlyWrittenFiles, ['brand-new.png']);
  assert.deepEqual(
    Array.from(store.get('existing-overwrite.png')!.bytes),
    [4, 5, 6],
  );

  // Simulate post-attachment collection commit failing (e.g. IndexedDB QuotaExceededError) -> rollback()
  await txn.rollback();
  assert.equal(store.has('brand-new.png'), false, 'newly created attachment must be deleted');
  assert.deepEqual(
    Array.from(store.get('existing-overwrite.png')!.bytes),
    [9, 9, 9],
    'overwritten pre-existing attachment must be restored byte-for-byte',
  );
  assert.deepEqual(Array.from(store.get('existing-same.png')!.bytes), [1, 2, 3]);
});

test('Finding #15: applyCardRedoToQueue re-queues minute-learning Recall card when Redo reaches end of queue', () => {
  const now = 1_750_000_000_000;
  const learnAheadCutoff = now + 20 * 60_000;
  const minuteCard = makeCard({
    id: 'c-min',
    status: 'LEARNING',
    intervalDays: 1 / 1440, // 1 minute
    dueAt: now + 60_000,
  });
  const dayCard = makeCard({
    id: 'c-day',
    status: 'REVIEW',
    intervalDays: 4,
    dueAt: now + 4 * 86_400_000,
  });

  const redoMinute = applyCardRedoToQueue(
    [minuteCard],
    minuteCard,
    0,
    'RECALL',
    true,
    learnAheadCutoff,
  );
  assert.equal(redoMinute.index, 1);
  assert.equal(redoMinute.queue.length, 2, 'minute-learning card should be appended for continuous study');
  assert.equal(redoMinute.queue[1].id, 'c-min');

  const redoDay = applyCardRedoToQueue([dayCard], dayCard, 0, 'RECALL', true, learnAheadCutoff);
  assert.equal(redoDay.index, 1);
  assert.equal(redoDay.queue.length, 1, 'day-based card should advance to completion screen');
});

test('Finding #16: Cram sessionPassId isolates Revert/Redo stack across Study Again passes', () => {
  const card = makeCard({ id: 'c1', deckId: 'd1' });
  const txPass1: ReversibleReviewTransaction = {
    txId: 'tx-p1',
    deckId: 'd1',
    parentDeckId: null,
    mode: 'CRAM',
    filter: 'MCQ',
    cardId: 'c1',
    cardIndex: 0,
    previousCompletedCount: 0,
    newCompletedCount: 1,
    previousCardSnapshot: card,
    updatedCardSnapshot: card,
    previousDeckLastStudiedAt: null,
    newDeckLastStudiedAt: null,
    createdHistoryEntryId: null,
    createdHistoryEntry: null,
    replacedHistoryEntryId: null,
    previousSelectedChoices: ['A'],
    previousJudgment: null,
    newJudgment: 'RIGHT',
    previousCramEvaluation: null,
    previousCramDifficulty: 'NONE',
    advancesCard: true,
    sessionPassId: 'pass-1',
    recordedAt: 1000,
    synced: false,
    revertedAt: null,
  };
  const txPass1Reverted: ReversibleReviewTransaction = { ...txPass1, txId: 'tx-p1-rev', revertedAt: 2000 };
  const stack = [txPass1, txPass1Reverted];

  assert.equal(
    findLatestRevertibleTransactionIndex(stack, { mode: 'CRAM', sessionPassId: 'pass-1' }),
    0,
  );
  assert.equal(
    findLatestRevertibleTransactionIndex(stack, { mode: 'CRAM', sessionPassId: 'pass-2' }),
    -1,
  );
  assert.equal(
    findLatestRedoableTransactionIndex(stack, { mode: 'CRAM', sessionPassId: 'pass-2' }),
    -1,
  );
});

test('Finding #18: KEEP_BOTH import mints fresh UUIDs for colliding CramSession & CramQuestionState and remaps IDs', async () => {
  const base = await makeCollectionFixture();
  const deck = makeDeck({ id: 'deck-kb', title: 'Keep Both Deck' });
  const card = makeCard({ id: 'card-kb', deckId: 'deck-kb', front: 'Q1', back: 'A1' });
  const session = {
    id: 'cram-sess-1',
    deckId: 'deck-kb',
    deckScopeIdsJson: JSON.stringify(['deck-kb']),
    cardIdsOrderJson: JSON.stringify(['card-kb']),
    currentIndex: 0,
    status: 'ACTIVE' as const,
    startedAt: 1_750_000_000_000,
    updatedAt: 1_750_000_000_000,
    completedAt: null,
    totalQuestions: 1,
    answeredCount: 1,
    rightCount: 1,
    wrongCount: 0,
    unansweredCount: 0,
    skippedCount: 0,
    isShuffled: false,
  };
  const qState = {
    id: 'cram-qs-1',
    sessionId: 'cram-sess-1',
    cardId: 'card-kb',
    orderIndex: 0,
    selectedChoicesJson: '["A"]',
    revealed: true,
    evaluation: 'RIGHT' as const,
    answeredAt: 1_750_000_001_000,
    updatedAt: 1_750_000_001_000,
  };

  const existing: RushCollection = {
    ...base,
    decks: [deck],
    cards: [card],
    reviewHistory: [],
    deckNotes: [],
    cardImages: [],
    cramSessions: [session],
    cramQuestionStates: [qState],
  };

  const { blobBytes } = await buildRushFileArchive({
    collection: existing,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const inspected = await inspectRushFileArchive(blobBytes);
  const imported = await applyImportPayloadToCollection({
    existing,
    payload: inspected.payload,
    strategy: 'KEEP_BOTH',
    includeCategorization: false,
    attachmentCount: 0,
  });

  const sessions = imported.nextCollection.cramSessions ?? [];
  const states = imported.nextCollection.cramQuestionStates ?? [];
  assert.equal(sessions.length, 2, 'colliding CramSession must be duplicated with a fresh UUID');
  assert.equal(states.length, 2, 'colliding CramQuestionState must be duplicated with a fresh UUID');

  const duplicatedSession = sessions.find((s) => s.id !== 'cram-sess-1');
  const duplicatedState = states.find((q) => q.id !== 'cram-qs-1');
  const duplicatedCard = imported.nextCollection.cards.find((c) => c.id !== 'card-kb');
  assert.ok(duplicatedSession && duplicatedState && duplicatedCard);
  assert.equal(duplicatedState.sessionId, duplicatedSession.id);
  assert.equal(duplicatedState.cardId, duplicatedCard.id);
  assert.deepEqual(JSON.parse(duplicatedSession.cardIdsOrderJson ?? '[]'), [duplicatedCard.id]);
});

test('Finding #19: reconcileChoicesAndEvidence assigns unique choiceIds even when multiple new choices have identical label and text', () => {
  const reconciled = reconcileChoicesAndEvidence(
    [],
    [
      { label: 'A', text: 'Duplicate option' },
      { label: 'A', text: 'Duplicate option' },
      { label: 'A', text: 'Duplicate option' },
    ],
    null,
    false,
  );
  const ids = reconciled.choices.map((c) => c.choiceId);
  assert.equal(new Set(ids).size, 3, `expected 3 distinct choiceIds, got ${JSON.stringify(ids)}`);
});
