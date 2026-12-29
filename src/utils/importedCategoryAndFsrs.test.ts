import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultFsrsParameterSet,
  type CardEntity,
  type CategoryEntity,
  type DeckEntity,
  type ReviewHistoryEntity,
  type RushCollection,
} from '../types/rush';
import {
  deleteCategorySafely,
  syncDetectedCategoriesIntoCollection,
} from './hierarchyCategorizer';
import {
  buildRecallStudyQueue,
  isCardAvailableForRecall,
  isCardDueForRecall,
  isEarlyMinuteLearningCard,
  isMinuteBasedLearningCard,
  nextDueTimestamp,
} from './deckOrganizer';
import { buildCollectionAnalyticsReport } from './analyticsEngine';

const NOW = 1_750_000_000_000;

function makeCategory(overrides: Partial<CategoryEntity> & { id: string; name: string }): CategoryEntity {
  return {
    description: '',
    colorHex: '#7C4DFF',
    parentCategoryId: null,
    level: 'GENERAL',
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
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
    coverIcon: 'book',
    sourceType: 'LOCAL',
    sourceUrl: null,
    isPinned: false,
    isFavorite: false,
    isArchived: false,
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    lastStudiedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function makeCard(
  overrides: Partial<CardEntity> & { id: string; deckId: string; front: string; back: string },
): CardEntity {
  return {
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
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function makeCollection(
  categories: CategoryEntity[],
  decks: DeckEntity[],
  cards: CardEntity[],
  reviewHistory: ReviewHistoryEntity[] = [],
): RushCollection {
  return {
    categories,
    decks,
    cards,
    cardImages: [],
    reviewHistory,
    deckNotes: [],
    settings: {
      themeKey: 'dark_glassy_gloss',
      timerEnabled: false,
      timerSeconds: 30,
      lastDiagnosticAt: null,
    },
    fsrsParameterSets: [createDefaultFsrsParameterSet(NOW)],
  };
}

test('deleteCategorySafely deletes imported category, preserves decks/cards/history, reparents children, and prevents resurrection', () => {
  const prog = makeCategory({ id: 'cat-prog', name: 'Medicine', level: 'PROGRAM' });
  const course = makeCategory({
    id: 'cat-course',
    name: 'Cardiology',
    parentCategoryId: 'cat-prog',
    level: 'COURSE',
  });
  const topic = makeCategory({
    id: 'cat-topic',
    name: 'Arrhythmias',
    parentCategoryId: 'cat-course',
    level: 'TOPIC',
  });

  const deckCourse = makeDeck({
    id: 'd-course',
    title: 'Cardiology',
    categoryId: 'cat-course',
    programCategoryId: 'cat-prog',
    courseCategoryId: 'cat-course',
  });
  const deckOnlyCourse = makeDeck({
    id: 'd-imported',
    title: 'Imported ECG',
    categoryId: 'cat-course',
    courseCategoryId: 'cat-course',
    sourceType: 'BACKUP',
  });
  const card1 = makeCard({
    id: 'c-1',
    deckId: 'd-imported',
    categoryId: 'cat-course',
    front: 'Normal PR interval?',
    back: '120–200 ms',
    status: 'REVIEW',
    intervalDays: 4,
    stability: 4,
    dueAt: NOW + 4 * 86_400_000,
  });
  const hist1: ReviewHistoryEntity = {
    id: 'h-1',
    cardId: 'c-1',
    deckId: 'd-imported',
    rating: 'GOOD',
    previousIntervalDays: 1,
    newIntervalDays: 4,
    dueAt: NOW + 4 * 86_400_000,
    difficultyAfter: 5,
    stabilityAfter: 4,
    reviewedAt: NOW - 1000,
    durationMs: 2500,
    sessionId: 's-1',
    deletedAt: null,
  };

  let collection = makeCollection([prog, course, topic], [deckCourse, deckOnlyCourse], [card1], [hist1]);
  collection = syncDetectedCategoriesIntoCollection(collection, { nowMs: NOW });

  const deletion = deleteCategorySafely(collection, 'cat-course', NOW + 5000);

  assert.ok(deletion.deletedCategory);
  assert.equal(deletion.deletedCategory.id, 'cat-course');
  assert.equal(deletion.affectedDeckCount, 2);
  assert.equal(deletion.reparentedChildCount, 1);

  // Deleted category is soft-deleted; child category is reparented to deleted category's parent (prog)
  const deletedCat = deletion.nextCollection.categories.find((c) => c.id === 'cat-course')!;
  assert.ok(deletedCat.deletedAt);
  const childTopic = deletion.nextCollection.categories.find((c) => c.id === 'cat-topic')!;
  assert.equal(childTopic.parentCategoryId, 'cat-prog');
  assert.equal(childTopic.deletedAt, null);

  // Decks, cards, and review history are untouched
  assert.equal(deletion.nextCollection.decks.length, 2);
  assert.equal(deletion.nextCollection.cards.length, 1);
  assert.equal(deletion.nextCollection.reviewHistory.length, 1);

  // No orphaned references to deleted category
  assert.equal(deletion.nextCollection.cards[0].categoryId, null);
  const updatedCourseDeck = deletion.nextCollection.decks.find((d) => d.id === 'd-course')!;
  assert.equal(updatedCourseDeck.courseCategoryId, null);
  assert.equal(updatedCourseDeck.programCategoryId, 'cat-prog');
  assert.equal(updatedCourseDeck.categoryId, 'cat-prog');

  // Deleting the remaining parent category leaves affected decks with zero categories -> UNCATEGORIZED
  const rootDeletion = deleteCategorySafely(deletion.nextCollection, 'cat-prog', NOW + 5500);
  const clearedImportedDeck = rootDeletion.nextCollection.decks.find((d) => d.id === 'd-imported')!;
  assert.equal(clearedImportedDeck.categoryId, null);
  assert.equal(clearedImportedDeck.programCategoryId, null);
  assert.equal(clearedImportedDeck.courseCategoryId, null);
  assert.equal(
    rootDeletion.nextCollection.categorizationMetadata?.records['d-imported']?.source,
    'UNCATEGORIZED',
  );
  // Child topic promoted to top-level
  const promotedTopic = rootDeletion.nextCollection.categories.find((c) => c.id === 'cat-topic')!;
  assert.equal(promotedTopic.parentCategoryId, null);
  assert.equal(promotedTopic.deletedAt, null);

  // Auto-sync must NOT resurrect the deleted categories for decks left uncategorized
  const afterSync = syncDetectedCategoriesIntoCollection(rootDeletion.nextCollection, {
    nowMs: NOW + 6000,
  });
  const activeCategories = afterSync.categories.filter((c) => !c.deletedAt);
  assert.equal(activeCategories.some((c) => c.id === 'cat-course'), false);
  assert.equal(activeCategories.some((c) => c.id === 'cat-prog'), false);
  assert.equal(
    afterSync.categorizationMetadata?.records['d-imported']?.source,
    'UNCATEGORIZED',
  );

  // Analytics still counts total cards while excluding uncategorized decks from hierarchy
  const report = buildCollectionAnalyticsReport(afterSync);
  assert.equal(report.overall.totalCards, 1);
});

test('deleteCategorySafely on a top-level category promotes direct children to top-level with zero orphans', () => {
  const root = makeCategory({ id: 'cat-root', name: 'Nursing', level: 'PROGRAM' });
  const child = makeCategory({
    id: 'cat-child',
    name: 'Fundamentals',
    parentCategoryId: 'cat-root',
    level: 'COURSE',
  });
  const deck = makeDeck({
    id: 'd-1',
    title: 'Nursing',
    categoryId: 'cat-root',
    programCategoryId: 'cat-root',
  });
  const col = makeCollection([root, child], [deck], []);
  const deletion = deleteCategorySafely(col, 'cat-root', NOW + 1000);

  assert.equal(deletion.reparentedChildCount, 1);
  const updatedChild = deletion.nextCollection.categories.find((c) => c.id === 'cat-child')!;
  assert.equal(updatedChild.parentCategoryId, null);
  assert.equal(updatedChild.deletedAt, null);
  assert.equal(deletion.nextCollection.decks[0].programCategoryId, null);
  assert.equal(deletion.nextCollection.decks[0].categoryId, null);
});

test('minute-based learning/relearning cards stay accessible before countdown finishes without mutating scheduling', () => {
  const l1m = makeCard({
    id: 'l1m',
    deckId: 'd',
    front: '1m',
    back: 'A',
    status: 'LEARNING',
    intervalDays: 1 / 1440,
    stability: 1.1,
    difficulty: 5.5,
    dueAt: NOW + 60_000,
  });
  const l5m = makeCard({
    id: 'l5m',
    deckId: 'd',
    front: '5m',
    back: 'A',
    status: 'LEARNING',
    intervalDays: 5 / 1440,
    stability: 1.6,
    difficulty: 5.2,
    dueAt: NOW + 300_000,
  });
  const r10m = makeCard({
    id: 'r10m',
    deckId: 'd',
    front: '10m',
    back: 'A',
    status: 'RELEARNING',
    intervalDays: 10 / 1440,
    stability: 2.0,
    difficulty: 6.0,
    dueAt: NOW + 600_000,
  });
  const rev1d = makeCard({
    id: 'rev1d',
    deckId: 'd',
    front: '1d',
    back: 'A',
    status: 'REVIEW',
    intervalDays: 1,
    dueAt: NOW + 86_400_000,
  });
  const rev4d = makeCard({
    id: 'rev4d',
    deckId: 'd',
    front: '4d',
    back: 'A',
    status: 'REVIEW',
    intervalDays: 4,
    dueAt: NOW + 4 * 86_400_000,
  });
  const dueNow = makeCard({
    id: 'due',
    deckId: 'd',
    front: 'due',
    back: 'A',
    status: 'REVIEW',
    intervalDays: 2,
    dueAt: NOW - 10_000,
  });
  const fresh = makeCard({ id: 'new', deckId: 'd', front: 'new', back: 'A', status: 'NEW' });
  const dayLearning = makeCard({
    id: 'dl1',
    deckId: 'd',
    front: 'dl1',
    back: 'A',
    status: 'LEARNING',
    intervalDays: 1,
    dueAt: NOW + 86_400_000,
  });

  assert.equal(isMinuteBasedLearningCard(l1m), true);
  assert.equal(isEarlyMinuteLearningCard(l1m, NOW), true);
  assert.equal(isCardAvailableForRecall(l1m, NOW), true);
  assert.equal(isCardDueForRecall(l1m, NOW), false);

  assert.equal(isMinuteBasedLearningCard(rev1d), false);
  assert.equal(isMinuteBasedLearningCard(dayLearning), false);
  assert.equal(isCardAvailableForRecall(rev1d, NOW), false);
  assert.equal(isCardAvailableForRecall(dayLearning, NOW), false);

  // Minute-based learning/relearning cards stay immediately available without waiting; day-based cards remain excluded
  const allCards = [rev4d, r10m, fresh, dayLearning, l5m, dueNow, rev1d, l1m];
  const queue = buildRecallStudyQueue(allCards, NOW);
  assert.deepEqual(queue.map((c) => c.id), ['due', 'l1m', 'l5m', 'r10m', 'new']);

  // Scheduling data remains unmodified
  assert.equal(l1m.dueAt, NOW + 60_000);
  assert.equal(l1m.intervalDays, 1 / 1440);
  assert.equal(l1m.stability, 1.1);
  assert.equal(l1m.difficulty, 5.5);

  // nextDueTimestamp ignores minute-based cards and returns earliest future day-based card
  assert.equal(nextDueTimestamp([l1m, l5m, r10m], NOW), null);
  assert.equal(nextDueTimestamp([l1m, rev4d, rev1d], NOW), NOW + 86_400_000);
});

test('continuous study session accurately tracks multiple pending minute cards, resume catch-up, and day-based separation', async () => {
  const {
    collectNewlyDueMinuteCards,
    computeRecallSessionStatus,
    remainingSecondsUntil,
  } = await import('./deckOrganizer');

  const cardA = makeCard({
    id: 'A',
    deckId: 'd',
    front: 'A',
    back: 'A',
    status: 'LEARNING',
    intervalDays: 1 / 1440,
    dueAt: NOW + 20_000,
  });
  const cardB = makeCard({
    id: 'B',
    deckId: 'd',
    front: 'B',
    back: 'B',
    status: 'LEARNING',
    intervalDays: 5 / 1440,
    dueAt: NOW + 180_000,
  });
  const cardC = makeCard({
    id: 'C',
    deckId: 'd',
    front: 'C',
    back: 'C',
    status: 'RELEARNING',
    intervalDays: 10 / 1440,
    dueAt: NOW + 480_000,
  });
  const dayCard = makeCard({
    id: 'DAY',
    deckId: 'd',
    front: 'DAY',
    back: 'DAY',
    status: 'REVIEW',
    intervalDays: 3,
    dueAt: NOW + 3 * 86_400_000,
  });

  // Initial state: 3 pending minute cards, earliest is Card A (20s); day card tracked separately
  const s0 = computeRecallSessionStatus([cardC, dayCard, cardB, cardA], NOW);
  assert.equal(s0.pendingMinuteCount, 3);
  assert.equal(s0.nextMinuteDueAtMs, NOW + 20_000);
  assert.equal(remainingSecondsUntil(s0.nextMinuteDueAtMs!, NOW), 20);
  assert.equal(s0.nextDayDueAtMs, NOW + 3 * 86_400_000);
  assert.equal(s0.dueMinuteCards.length, 0);

  // Sub-second rounding up avoids premature 0s flash
  assert.equal(remainingSecondsUntil(NOW + 250, NOW), 1);
  assert.equal(remainingSecondsUntil(NOW, NOW), 0);

  // After 25s: Card A is due, Card B (155s) is next; day card stays locked
  const s25 = computeRecallSessionStatus([cardC, dayCard, cardB, cardA], NOW + 25_000);
  assert.deepEqual(s25.dueMinuteCards.map((c) => c.id), ['A']);
  assert.equal(s25.pendingMinuteCount, 2);
  assert.equal(s25.nextMinuteDueAtMs, NOW + 180_000);
  assert.equal(remainingSecondsUntil(s25.nextMinuteDueAtMs!, NOW + 25_000), 155);

  // Duplicate guard prevents re-adding cards already queued unreviewed
  assert.deepEqual(
    collectNewlyDueMinuteCards([cardA, cardB, cardC], new Set(['A']), NOW + 25_000),
    [],
  );

  // Background resume after 4 minutes catches up BOTH Card A and Card B in due order
  const resumed = collectNewlyDueMinuteCards(
    [cardC, cardB, cardA, dayCard],
    new Set(),
    NOW + 240_000,
  );
  assert.deepEqual(resumed.map((c) => c.id), ['A', 'B']);

  // Scheduling fields are completely preserved
  assert.equal(cardA.dueAt, NOW + 20_000);
  assert.equal(cardB.dueAt, NOW + 180_000);
  assert.equal(cardC.dueAt, NOW + 480_000);

  // Only day-based card left -> zero pending minute cards, completion screen allowed
  const onlyDay = computeRecallSessionStatus([dayCard], NOW + 600_000);
  assert.equal(onlyDay.pendingMinuteCount, 0);
  assert.equal(onlyDay.nextMinuteDueAtMs, null);
  assert.equal(onlyDay.nextDayDueAtMs, NOW + 3 * 86_400_000);
});

