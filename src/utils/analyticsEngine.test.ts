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
  HIERARCHY_BATCH_SIZE,
  HIERARCHY_PROGRAM_BATCH_SIZE,
  buildCollectionAnalyticsReport,
  computeHierarchyChildrenBatch,
  sortDeckMasteryItems,
  toggleSortDirection,
} from './analyticsEngine';

const NOW = 1_750_000_000_000;
const DAY = 86_400_000;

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
    createdAt: NOW - 15 * DAY,
    updatedAt: NOW - DAY,
    lastStudiedAt: NOW - DAY,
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
    createdAt: NOW - 15 * DAY,
    updatedAt: NOW - DAY,
    deletedAt: null,
    ...overrides,
  };
}

function makeHistory(
  id: string,
  cardId: string,
  deckId: string,
  rating: ReviewHistoryEntity['rating'],
  daysAgo: number,
  prevInterval = 1,
): ReviewHistoryEntity {
  return {
    id,
    cardId,
    deckId,
    rating,
    previousIntervalDays: prevInterval,
    newIntervalDays: rating === 'AGAIN' ? 0 : Math.max(1, prevInterval * 2),
    dueAt: NOW + DAY,
    difficultyAfter: rating === 'AGAIN' ? 7.5 : 4.2,
    stabilityAfter: rating === 'AGAIN' ? 1 : 10,
    reviewedAt: NOW - daysAgo * DAY,
    sessionId: `sess-${daysAgo}`,
    durationMs: 3500,
    deletedAt: null,
    reviewType: 'SCHEDULED',
  };
}

function buildTestCollection(): RushCollection {
  const bsnCat: CategoryEntity = {
    id: 'cat-bsn',
    name: 'BSN',
    parentCategoryId: null,
    level: 'PROGRAM',
    description: '',
    colorHex: '#A53860',
    sortOrder: 0,
    createdAt: NOW - 20 * DAY,
    updatedAt: NOW - 20 * DAY,
    deletedAt: null,
  };

  const decks: DeckEntity[] = [
    makeDeck({ id: 'd-ms', title: 'Medical-Surgical Nursing', programCategoryId: 'cat-bsn' }),
    makeDeck({ id: 'd-resp', title: 'Respiratory', parentDeckId: 'd-ms', programCategoryId: 'cat-bsn' }),
    // Asthma: moderate reviews (4), HIGH mastery (high stability, 100% accuracy, 0 lapses)
    makeDeck({ id: 'd-asthma', title: 'Asthma', parentDeckId: 'd-resp', programCategoryId: 'cat-bsn' }),
    // COPD: VERY HIGH reviews (10), LOW mastery (lots of lapses, low stability, declining accuracy)
    makeDeck({ id: 'd-copd', title: 'COPD', parentDeckId: 'd-resp', programCategoryId: 'cat-bsn' }),
    // Pneumonia: improving sharply over time (AGAIN, AGAIN -> GOOD, EASY)
    makeDeck({ id: 'd-pna', title: 'Pneumonia', parentDeckId: 'd-resp', programCategoryId: 'cat-bsn' }),
    // Unstudied deck
    makeDeck({ id: 'd-htn', title: 'Hypertension', parentDeckId: 'd-ms', programCategoryId: 'cat-bsn' }),
  ];

  const cards: CardEntity[] = [
    // Asthma: mastered
    makeCard({
      id: 'c-a1',
      deckId: 'd-asthma',
      status: 'REVIEW',
      stability: 28,
      intervalDays: 24,
      difficulty: 3.4,
      reviewCount: 4,
      correctCount: 4,
      lapses: 0,
      lastReviewedAt: NOW - 2 * DAY,
      dueAt: NOW + 10 * DAY,
    }),
    // COPD: heavily reviewed (10) yet LOW mastery (many lapses, low stability, RELEARNING)
    makeCard({
      id: 'c-c1',
      deckId: 'd-copd',
      status: 'RELEARNING',
      stability: 1.1,
      intervalDays: 1,
      difficulty: 8.2,
      reviewCount: 10,
      correctCount: 5,
      lapses: 5,
      lastReviewedAt: NOW - 1 * DAY,
      dueAt: NOW - 1000,
    }),
    // Pneumonia: strong upward improvement
    makeCard({
      id: 'c-p1',
      deckId: 'd-pna',
      status: 'REVIEW',
      stability: 9,
      intervalDays: 8,
      difficulty: 4.8,
      reviewCount: 6,
      correctCount: 4,
      lapses: 2,
      lastReviewedAt: NOW - 1 * DAY,
      dueAt: NOW + 5 * DAY,
    }),
    // Hypertension: untouched
    makeCard({
      id: 'c-h1',
      deckId: 'd-htn',
      status: 'NEW',
      reviewCount: 0,
      correctCount: 0,
    }),
  ];

  const reviewHistory: ReviewHistoryEntity[] = [
    // Asthma: consistent GOOD/EASY (4 reviews)
    makeHistory('h-a1', 'c-a1', 'd-asthma', 'GOOD', 12, 1),
    makeHistory('h-a2', 'c-a1', 'd-asthma', 'GOOD', 9, 4),
    makeHistory('h-a3', 'c-a1', 'd-asthma', 'EASY', 5, 10),
    makeHistory('h-a4', 'c-a1', 'd-asthma', 'EASY', 2, 18),
    // COPD: started GOOD, then repeatedly failed (10 reviews -> negative improvement)
    makeHistory('h-c1', 'c-c1', 'd-copd', 'GOOD', 14, 1),
    makeHistory('h-c2', 'c-c1', 'd-copd', 'GOOD', 12, 2),
    makeHistory('h-c3', 'c-c1', 'd-copd', 'GOOD', 10, 3),
    makeHistory('h-c4', 'c-c1', 'd-copd', 'HARD', 8, 2),
    makeHistory('h-c5', 'c-c1', 'd-copd', 'GOOD', 7, 2),
    makeHistory('h-c6', 'c-c1', 'd-copd', 'AGAIN', 5, 2),
    makeHistory('h-c7', 'c-c1', 'd-copd', 'AGAIN', 4, 1),
    makeHistory('h-c8', 'c-c1', 'd-copd', 'AGAIN', 3, 1),
    makeHistory('h-c9', 'c-c1', 'd-copd', 'AGAIN', 2, 1),
    makeHistory('h-c10', 'c-c1', 'd-copd', 'AGAIN', 1, 1),
    // Pneumonia: failed early, then excelled recently (6 reviews -> strong positive improvement)
    makeHistory('h-p1', 'c-p1', 'd-pna', 'AGAIN', 11, 0),
    makeHistory('h-p2', 'c-p1', 'd-pna', 'AGAIN', 9, 0),
    makeHistory('h-p3', 'c-p1', 'd-pna', 'HARD', 7, 1),
    makeHistory('h-p4', 'c-p1', 'd-pna', 'GOOD', 5, 2),
    makeHistory('h-p5', 'c-p1', 'd-pna', 'GOOD', 3, 4),
    makeHistory('h-p6', 'c-p1', 'd-pna', 'EASY', 1, 6),
  ];

  return {
    categories: [bsnCat],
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

test('separates review frequency from mastery and supports all 8 Deck Mastery Overview sort modes', () => {
  const report = buildCollectionAnalyticsReport(buildTestCollection(), NOW);

  // Courses tab contains Medical-Surgical Nursing; Topics tab contains Respiratory, Asthma, COPD, Pneumonia, Hypertension
  assert.equal(report.coursesOverview.length, 1);
  assert.equal(report.coursesOverview[0].title, 'Medical-Surgical Nursing');
  assert.equal(report.coursesOverview[0].metrics.totalCards, 4); // No double-counting across descendants

  const topicItems = report.topicsOverview.filter((item) =>
    ['Asthma', 'COPD', 'Pneumonia', 'Hypertension'].includes(item.title),
  );
  assert.equal(topicItems.length, 4);

  const asthma = topicItems.find((i) => i.title === 'Asthma')!;
  const copd = topicItems.find((i) => i.title === 'COPD')!;
  const pna = topicItems.find((i) => i.title === 'Pneumonia')!;
  const htn = topicItems.find((i) => i.title === 'Hypertension')!;

  // COPD has far MORE reviews than Asthma, yet far LOWER mastery!
  assert.ok(copd.metrics.totalReviews > asthma.metrics.totalReviews);
  assert.ok(asthma.metrics.masteryPercent > copd.metrics.masteryPercent + 40);
  assert.equal(asthma.metrics.strengthStatus, 'STRENGTH');
  assert.equal(copd.metrics.strengthStatus, 'NEEDS_REVIEW');
  assert.equal(htn.metrics.strengthStatus, 'INSUFFICIENT_DATA');

  // All 8 sort orders
  assert.equal(sortDeckMasteryItems(topicItems, 'MOST_REVIEWED')[0].title, 'COPD');
  assert.equal(sortDeckMasteryItems(topicItems, 'LEAST_REVIEWED')[0].title, 'Hypertension');
  assert.equal(sortDeckMasteryItems(topicItems, 'HIGHEST_MASTERY')[0].title, 'Asthma');
  assert.equal(sortDeckMasteryItems(topicItems, 'LOWEST_MASTERY')[0].title, 'Hypertension');
  assert.equal(sortDeckMasteryItems(topicItems, 'HIGHEST_ACCURACY')[0].title, 'Asthma');
  assert.equal(sortDeckMasteryItems(topicItems, 'LOWEST_ACCURACY')[0].title, 'COPD');
  assert.equal(sortDeckMasteryItems(topicItems, 'MOST_IMPROVED')[0].title, 'Pneumonia');
  assert.equal(sortDeckMasteryItems(topicItems, 'LEAST_IMPROVED')[0].title, 'COPD');

  assert.ok((pna.metrics.improvementDeltaPercent ?? 0) > 40);
  assert.ok((copd.metrics.improvementDeltaPercent ?? 0) < -40);
  assert.equal(toggleSortDirection('MOST_REVIEWED'), 'LEAST_REVIEWED');
  assert.equal(toggleSortDirection('LOWEST_MASTERY'), 'HIGHEST_MASTERY');
});

test('builds lazy collapsible hierarchical tree with deduplicated metrics at every level', () => {
  const report = buildCollectionAnalyticsReport(buildTestCollection(), NOW);

  assert.equal(report.hierarchyRoots.length, 1);
  const bsn = report.hierarchyRoots[0];
  assert.equal(bsn.level, 'PROGRAM');
  assert.equal(bsn.label, 'BSN');
  assert.equal(bsn.metrics.totalCards, 4);
  assert.equal(bsn.metrics.totalReviews, 20);
  assert.equal(bsn.childCount, 1);
  // Children are NOT eagerly materialized until expanded
  assert.equal(bsn.children.length, 0);

  const bsnChildren = computeHierarchyChildrenBatch(
    report.hierarchyIndex,
    bsn.id,
    0,
    HIERARCHY_BATCH_SIZE,
  );
  assert.equal(bsnChildren.items.length, 1);
  const ms = bsnChildren.items[0];
  assert.equal(ms.level, 'COURSE');
  assert.equal(ms.label, 'Medical-Surgical Nursing');
  assert.equal(ms.metrics.totalCards, 4);
  assert.equal(ms.childCount, 2);

  const msChildren = computeHierarchyChildrenBatch(
    report.hierarchyIndex,
    ms.id,
    0,
    HIERARCHY_BATCH_SIZE,
  );
  const resp = msChildren.items.find((c) => c.label === 'Respiratory')!;
  assert.equal(resp.level, 'MAJOR_TOPIC');
  assert.equal(resp.metrics.totalCards, 3);
  assert.equal(resp.childCount, 3);

  const respChildren = computeHierarchyChildrenBatch(
    report.hierarchyIndex,
    resp.id,
    0,
    HIERARCHY_BATCH_SIZE,
  );
  assert.equal(respChildren.items.length, 3);

  // Hypertension is directly under Medical-Surgical Nursing (COURSE), so top-down cascade places it as MAJOR_TOPIC
  const htnNode = msChildren.items.find((c) => c.label === 'Hypertension')!;
  assert.equal(htnNode.level, 'MAJOR_TOPIC');
  assert.equal(htnNode.metrics.totalCards, 1);
  assert.equal(htnNode.metrics.newCards, 1);
  assert.equal(htnNode.metrics.learningCards, 0);
  assert.equal(htnNode.metrics.learnedCards, 0);
  assert.equal(htnNode.metrics.coveragePercent, 0);
});

test('lazily paginates large hierarchy levels in batches of 10 (5 for Programs) and sorts pinned items first', () => {
  assert.equal(HIERARCHY_PROGRAM_BATCH_SIZE, 5);
  assert.equal(HIERARCHY_BATCH_SIZE, 10);
  const course = makeDeck({ id: 'd-course', title: 'Medical-Surgical Nursing' });
  const subdecks: DeckEntity[] = Array.from({ length: 25 }, (_, i) =>
    makeDeck({
      id: `d-sub-${i + 1}`,
      title: `Cardiovascular Topic ${i + 1}`,
      parentDeckId: 'd-course',
      sortOrder: i + 1,
      isPinned: i === 24, // Last item pinned — should float to the very first slot!
    }),
  );
  const cards: CardEntity[] = subdecks.map((d, i) =>
    makeCard({
      id: `c-${i + 1}`,
      deckId: d.id,
      status: i % 2 === 0 ? 'REVIEW' : 'NEW',
      stability: i % 2 === 0 ? 12 : 0,
      reviewCount: i % 2 === 0 ? 3 : 0,
      correctCount: i % 2 === 0 ? 3 : 0,
    }),
  );
  const col: RushCollection = {
    ...buildTestCollection(),
    categories: [],
    decks: [course, ...subdecks],
    cards,
    reviewHistory: [],
  };

  const report = buildCollectionAnalyticsReport(col, NOW);
  assert.equal(report.hierarchyRoots.length, 1);
  const root = report.hierarchyRoots[0];
  assert.equal(root.childCount, 25);
  assert.equal(root.children.length, 0);

  const batch1 = computeHierarchyChildrenBatch(report.hierarchyIndex, root.id, 0, HIERARCHY_BATCH_SIZE);
  assert.equal(batch1.items.length, 10);
  assert.equal(batch1.totalCount, 25);
  assert.equal(batch1.hasMore, true);
  assert.equal(batch1.items[0].label, 'Cardiovascular Topic 25');
  assert.equal(batch1.items[0].isPinned, true);

  const batch2 = computeHierarchyChildrenBatch(report.hierarchyIndex, root.id, 10, HIERARCHY_BATCH_SIZE);
  assert.equal(batch2.items.length, 10);
  assert.equal(batch2.hasMore, true);

  const batch3 = computeHierarchyChildrenBatch(report.hierarchyIndex, root.id, 20, HIERARCHY_BATCH_SIZE);
  assert.equal(batch3.items.length, 5);
  assert.equal(batch3.hasMore, false);
});
