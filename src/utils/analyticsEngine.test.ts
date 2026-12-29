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
  // Exact 5-level hierarchy: BSN (Program) -> Medical-Surgical Nursing (Course) -> Respiratory (Major Topic) -> Asthma/COPD/Pneumonia (Subtopics)
  const decks: DeckEntity[] = [
    makeDeck({ id: 'd-bsn', title: 'BSN' }),
    makeDeck({ id: 'd-ms', title: 'Medical-Surgical Nursing', parentDeckId: 'd-bsn' }),
    makeDeck({ id: 'd-resp', title: 'Respiratory', parentDeckId: 'd-ms' }),
    // Asthma: moderate reviews (4), HIGH mastery
    makeDeck({ id: 'd-asthma', title: 'Asthma', parentDeckId: 'd-resp' }),
    // COPD: VERY HIGH reviews (10), LOW mastery
    makeDeck({ id: 'd-copd', title: 'COPD', parentDeckId: 'd-resp' }),
    // Pneumonia: improving sharply over time
    makeDeck({ id: 'd-pna', title: 'Pneumonia', parentDeckId: 'd-resp' }),
    // Hypertension: directly under Course -> Major Topic, unstudied
    makeDeck({ id: 'd-htn', title: 'Hypertension', parentDeckId: 'd-ms' }),
  ];

  const cards: CardEntity[] = [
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
    makeCard({
      id: 'c-h1',
      deckId: 'd-htn',
      status: 'NEW',
      reviewCount: 0,
      correctCount: 0,
    }),
  ];

  const reviewHistory: ReviewHistoryEntity[] = [
    makeHistory('h-a1', 'c-a1', 'd-asthma', 'GOOD', 12, 1),
    makeHistory('h-a2', 'c-a1', 'd-asthma', 'GOOD', 9, 4),
    makeHistory('h-a3', 'c-a1', 'd-asthma', 'EASY', 5, 10),
    makeHistory('h-a4', 'c-a1', 'd-asthma', 'EASY', 2, 18),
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
    makeHistory('h-p1', 'c-p1', 'd-pna', 'AGAIN', 11, 0),
    makeHistory('h-p2', 'c-p1', 'd-pna', 'AGAIN', 9, 0),
    makeHistory('h-p3', 'c-p1', 'd-pna', 'HARD', 7, 1),
    makeHistory('h-p4', 'c-p1', 'd-pna', 'GOOD', 5, 2),
    makeHistory('h-p5', 'c-p1', 'd-pna', 'GOOD', 3, 4),
    makeHistory('h-p6', 'c-p1', 'd-pna', 'EASY', 1, 6),
  ];

  return {
    categories: [],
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

  assert.equal(report.coursesOverview.length, 1);
  assert.equal(report.coursesOverview[0].title, 'Medical-Surgical Nursing');
  assert.equal(report.coursesOverview[0].metrics.totalCards, 4);

  const topicItems = report.topicsOverview.filter((item) =>
    ['Asthma', 'COPD', 'Pneumonia', 'Hypertension'].includes(item.title),
  );
  assert.equal(topicItems.length, 4);

  const asthma = topicItems.find((i) => i.title === 'Asthma')!;
  const copd = topicItems.find((i) => i.title === 'COPD')!;
  const pna = topicItems.find((i) => i.title === 'Pneumonia')!;
  const htn = topicItems.find((i) => i.title === 'Hypertension')!;

  assert.ok(copd.metrics.totalReviews > asthma.metrics.totalReviews);
  assert.ok(asthma.metrics.masteryPercent > copd.metrics.masteryPercent + 40);
  assert.equal(asthma.metrics.strengthStatus, 'STRENGTH');
  assert.equal(copd.metrics.strengthStatus, 'NEEDS_REVIEW');
  assert.equal(htn.metrics.strengthStatus, 'INSUFFICIENT_DATA');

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

test('Validation 7 & 8: Categorical Learning Progress renders nested Program -> Course -> Major Topic -> Subtopic tree with accurate card counts & review stats', () => {
  const report = buildCollectionAnalyticsReport(buildTestCollection(), NOW);

  assert.equal(report.hierarchyRoots.length, 1);
  const bsn = report.hierarchyRoots[0];
  assert.equal(bsn.level, 'PROGRAM');
  assert.equal(bsn.label, 'BSN');
  assert.equal(bsn.metrics.totalCards, 4);
  assert.equal(bsn.metrics.totalReviews, 20);
  assert.equal(bsn.childCount, 1);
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
  assert.equal(respChildren.items[0].level, 'SUBTOPIC');

  const htnNode = msChildren.items.find((c) => c.label === 'Hypertension')!;
  assert.equal(htnNode.level, 'MAJOR_TOPIC');
  assert.equal(htnNode.metrics.totalCards, 1);
  assert.equal(htnNode.metrics.newCards, 1);
  assert.equal(htnNode.metrics.learningCards, 0);
  assert.equal(htnNode.metrics.learnedCards, 0);
  assert.equal(htnNode.metrics.coveragePercent, 0);
});

test('lazily paginates large hierarchy levels in batches of 10 (5 for Programs), sorts pinned first, and surfaces user-created categories immediately', () => {
  assert.equal(HIERARCHY_PROGRAM_BATCH_SIZE, 5);
  assert.equal(HIERARCHY_BATCH_SIZE, 10);
  const program = makeDeck({ id: 'd-prog', title: 'Nursing Program' });
  const subdecks: DeckEntity[] = Array.from({ length: 25 }, (_, i) =>
    makeDeck({
      id: `d-sub-${i + 1}`,
      title: `Course ${i + 1}`,
      parentDeckId: 'd-prog',
      sortOrder: i + 1,
      isPinned: i === 24,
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
  const standaloneCat: CategoryEntity = {
    id: 'cat-custom-med',
    name: 'Doctor of Medicine',
    parentCategoryId: null,
    level: 'PROGRAM',
    description: '',
    colorHex: '#7C4DFF',
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
  };
  const col: RushCollection = {
    ...buildTestCollection(),
    categories: [standaloneCat],
    decks: [program, ...subdecks],
    cards,
    reviewHistory: [],
  };

  const report = buildCollectionAnalyticsReport(col, NOW);
  assert.equal(report.hierarchyRoots.length, 2);
  const root = report.hierarchyRoots.find((r) => r.label === 'Nursing Program')!;
  const customRoot = report.hierarchyRoots.find((r) => r.label === 'Doctor of Medicine')!;
  assert.equal(root.level, 'PROGRAM');
  assert.equal(root.childCount, 25);
  assert.equal(root.children.length, 0);
  assert.equal(customRoot.level, 'PROGRAM');
  assert.equal(customRoot.categoryId, 'cat-custom-med');

  const batch1 = computeHierarchyChildrenBatch(report.hierarchyIndex, root.id, 0, HIERARCHY_BATCH_SIZE);
  assert.equal(batch1.items.length, 10);
  assert.equal(batch1.totalCount, 25);
  assert.equal(batch1.hasMore, true);
  assert.equal(batch1.items[0].label, 'Course 25');
  assert.equal(batch1.items[0].level, 'COURSE');
  assert.equal(batch1.items[0].isPinned, true);

  const batch2 = computeHierarchyChildrenBatch(report.hierarchyIndex, root.id, 10, HIERARCHY_BATCH_SIZE);
  assert.equal(batch2.items.length, 10);
  assert.equal(batch2.hasMore, true);

  const batch3 = computeHierarchyChildrenBatch(report.hierarchyIndex, root.id, 20, HIERARCHY_BATCH_SIZE);
  assert.equal(batch3.items.length, 5);
  assert.equal(batch3.hasMore, false);
});

test('nested modal navigation helpers push, pop, guard cycles, resolve child level titles, and reconcile live updates', async () => {
  const {
    findHierarchyNode,
    getHierarchyLevelPluralTitle,
    nextHierarchyChildLevel,
    popHierarchyModalNode,
    pushHierarchyModalNode,
    reconcileHierarchyModalStack,
  } = await import('./analyticsEngine');

  const report = buildCollectionAnalyticsReport(buildTestCollection(), NOW);
  const bsn = report.hierarchyRoots[0];
  assert.equal(bsn.level, 'PROGRAM');
  assert.equal(getHierarchyLevelPluralTitle(nextHierarchyChildLevel(bsn.level)), 'Courses');

  const ms = computeHierarchyChildrenBatch(report.hierarchyIndex, bsn.id, 0, HIERARCHY_BATCH_SIZE).items[0];
  assert.equal(getHierarchyLevelPluralTitle(nextHierarchyChildLevel(ms.level)), 'Major Topics');

  const resp = computeHierarchyChildrenBatch(report.hierarchyIndex, ms.id, 0, HIERARCHY_BATCH_SIZE)
    .items.find((n) => n.label === 'Respiratory')!;
  assert.equal(getHierarchyLevelPluralTitle(nextHierarchyChildLevel(resp.level)), 'Subtopics');

  let stack = pushHierarchyModalNode([], bsn);
  stack = pushHierarchyModalNode(stack, ms);
  stack = pushHierarchyModalNode(stack, resp);
  assert.equal(stack.length, 3);

  // Pushing an ancestor slices cleanly without duplicates
  const sliced = pushHierarchyModalNode(stack, ms);
  assert.deepEqual(
    sliced.map((n) => n.id),
    [bsn.id, ms.id],
  );

  // Popping removes one modal level at a time
  const popped1 = popHierarchyModalNode(stack);
  assert.equal(popped1.length, 2);
  assert.equal(popped1[1].id, ms.id);
  const poppedAll = popHierarchyModalNode([bsn]);
  assert.equal(poppedAll.length, 0);

  // Single-node lookup & live stack reconciliation
  const freshResp = findHierarchyNode(report.hierarchyIndex, resp.id);
  assert.ok(freshResp);
  assert.equal(freshResp.metrics.totalCards, 3);
  const reconciled = reconcileHierarchyModalStack(stack, report.hierarchyIndex);
  assert.equal(reconciled.length, 3);
  assert.equal(reconciled[2].metrics.learnedCards, resp.metrics.learnedCards);
});

test('Recommended to Review displays exact subtopic titles only and excludes broad containers and strong non-overdue topics', () => {
  const report = buildCollectionAnalyticsReport(buildTestCollection(), NOW);

  assert.ok(report.recommendations.length >= 1, 'Expected at least one struggling subtopic recommendation');
  for (const rec of report.recommendations) {
    assert.ok(!rec.subtopicTitle.includes('›'), `Subtopic title should not contain hierarchy arrows: ${rec.subtopicTitle}`);
    assert.ok(!rec.subtopicTitle.includes('/'), `Subtopic title should not contain slash paths: ${rec.subtopicTitle}`);
    assert.ok(!rec.subtopicTitle.includes('→'), `Subtopic title should not contain arrows: ${rec.subtopicTitle}`);
    assert.notEqual(rec.subtopicTitle, 'BSN');
    assert.notEqual(rec.subtopicTitle, 'Medical-Surgical Nursing');
    assert.notEqual(rec.subtopicTitle, 'Respiratory');
  }

  // COPD is struggling (50% accuracy, 5 lapses, overdue) -> must be recommended as exact title "COPD"
  const copdRec = report.recommendations.find((r) => r.deckId === 'd-copd');
  assert.ok(copdRec, 'Expected COPD to be recommended');
  assert.equal(copdRec.subtopicTitle, 'COPD');

  // Asthma is consistently strong (100% accuracy, 0 lapses, not overdue) -> must NOT be recommended
  assert.equal(
    report.recommendations.some((r) => r.deckId === 'd-asthma'),
    false,
    'Strong non-overdue subtopic Asthma should not be recommended',
  );
});

test('Daily recommendations persist on the same day, rotate non-repetitively on subsequent days, and prune deleted decks', () => {
  const base = buildTestCollection();
  // Create 8 distinct struggling subtopics under Respiratory so daily rotation can select different deserving topics across days
  const extraSubtopics = [
    'Standard Precautions',
    'Airborne Isolation',
    'Droplet Isolation',
    'Contact Precautions',
    'Hand Hygiene',
    'Sterile Technique',
    'PPE Donning',
    'PPE Doffing',
  ];
  const extraDecks: DeckEntity[] = extraSubtopics.map((title, idx) =>
    makeDeck({ id: `d-sub-${idx}`, title, parentDeckId: 'd-resp' }),
  );
  const extraCards: CardEntity[] = extraDecks.map((d, idx) =>
    makeCard({
      id: `c-sub-${idx}`,
      deckId: d.id,
      status: 'RELEARNING',
      difficulty: 7.4 + (idx % 3) * 0.2,
      stability: 1.0,
      intervalDays: 1,
      reviewCount: 5,
      correctCount: 2,
      lapses: 3,
      lastReviewedAt: NOW - 2 * DAY,
      dueAt: NOW - (idx + 1) * 3_600_000,
    }),
  );
  const extraHistory: ReviewHistoryEntity[] = extraDecks.flatMap((d, idx) => [
    makeHistory(`hs-${idx}-1`, `c-sub-${idx}`, d.id, 'AGAIN', 4, 1),
    makeHistory(`hs-${idx}-2`, `c-sub-${idx}`, d.id, 'AGAIN', 3, 1),
    makeHistory(`hs-${idx}-3`, `c-sub-${idx}`, d.id, 'GOOD', 2, 1),
    makeHistory(`hs-${idx}-4`, `c-sub-${idx}`, d.id, 'AGAIN', 1, 1),
  ]);

  const col: RushCollection = {
    ...base,
    decks: [...base.decks, ...extraDecks],
    cards: [...base.cards, ...extraCards],
    reviewHistory: [...base.reviewHistory, ...extraHistory],
  };

  // Day 1 calculation
  const day1 = buildCollectionAnalyticsReport(col, NOW, null);
  assert.equal(day1.recommendations.length, 5);
  assert.ok(day1.dailyRecommendationState.dateKey.length === 10);
  const day1Ids = day1.recommendations.map((r) => r.deckId);

  // Same day (2 hours later) with cached state -> must return identical list without shuffling
  const day1Later = buildCollectionAnalyticsReport(col, NOW + 2 * 3_600_000, day1.dailyRecommendationState);
  assert.deepEqual(
    day1Later.recommendations.map((r) => r.deckId),
    day1Ids,
    'Same-day reopen must keep recommendations consistent without reshuffling',
  );

  // Day 2 (+24h) with Day 1 cache -> recalculates and rotates in non-repeated deserving subtopics
  const day2 = buildCollectionAnalyticsReport(col, NOW + DAY, day1.dailyRecommendationState);
  assert.equal(day2.recommendations.length, 5);
  const day2Ids = day2.recommendations.map((r) => r.deckId);
  assert.notEqual(day2.dailyRecommendationState.dateKey, day1.dailyRecommendationState.dateKey);
  const newlyRotatedIn = day2Ids.filter((id) => !day1Ids.includes(id));
  assert.ok(
    newlyRotatedIn.length >= 2,
    `Expected Day 2 to rotate in non-repeated struggling subtopics, got day1=${day1Ids.join(',')} day2=${day2Ids.join(',')}`,
  );

  // Deleted deck in same-day cache should be pruned cleanly
  const removedId = day1Ids[0];
  const colWithDeleted: RushCollection = {
    ...col,
    decks: col.decks.map((d) => (d.id === removedId ? { ...d, deletedAt: NOW } : d)),
  };
  const afterDelete = buildCollectionAnalyticsReport(
    colWithDeleted,
    NOW + 1000,
    day1.dailyRecommendationState,
  );
  assert.equal(
    afterDelete.recommendations.some((r) => r.deckId === removedId),
    false,
    'Deleted deck must not remain in cached recommendations',
  );
});

test('Study Improvement & Performance identifies struggling Courses and Major Topics with actual titles and excludes strong/unstudied items', () => {
  const base = buildTestCollection();
  // Add a strong Course + Major Topic that should NOT be flagged, and an unstudied Course
  const strongCourse = makeDeck({ id: 'd-pharm', title: 'Pharmacology', parentDeckId: 'd-bsn' });
  const strongTopic = makeDeck({ id: 'd-autonomics', title: 'Autonomics', parentDeckId: 'd-pharm' });
  const strongCard = makeCard({
    id: 'c-pharm-1',
    deckId: 'd-autonomics',
    status: 'REVIEW',
    stability: 22,
    intervalDays: 20,
    difficulty: 3.1,
    reviewCount: 5,
    correctCount: 5,
    lapses: 0,
    lastReviewedAt: NOW - DAY,
    dueAt: NOW + 15 * DAY,
  });
  const strongHistory = [
    makeHistory('hp-s1', 'c-pharm-1', 'd-autonomics', 'GOOD', 5, 1),
    makeHistory('hp-s2', 'c-pharm-1', 'd-autonomics', 'GOOD', 4, 3),
    makeHistory('hp-s3', 'c-pharm-1', 'd-autonomics', 'EASY', 3, 7),
    makeHistory('hp-s4', 'c-pharm-1', 'd-autonomics', 'EASY', 2, 14),
    makeHistory('hp-s5', 'c-pharm-1', 'd-autonomics', 'EASY', 1, 20),
  ];

  // Make Respiratory + Medical-Surgical clearly below threshold by adding another weak subtopic review
  const col: RushCollection = {
    ...base,
    decks: [...base.decks, strongCourse, strongTopic],
    cards: [...base.cards, strongCard],
    reviewHistory: [...base.reviewHistory, ...strongHistory],
  };

  const report = buildCollectionAnalyticsReport(col, NOW);

  // Medical-Surgical Nursing has 7 failed attempts / 20 reviews (65% accuracy) + 1 difficult card -> needs attention
  const msCourse = report.coursesNeedingAttention.find((c) => c.courseTitle === 'Medical-Surgical Nursing');
  assert.ok(msCourse, 'Expected Medical-Surgical Nursing in coursesNeedingAttention');
  assert.equal(msCourse.programTitle, 'BSN');
  assert.ok(msCourse.accuracyPercent < 75);
  assert.ok(msCourse.failedAttempts >= 5);

  // Pharmacology has 100% accuracy and 0 lapses -> excluded
  assert.equal(
    report.coursesNeedingAttention.some((c) => c.courseTitle === 'Pharmacology'),
    false,
    'Strong Pharmacology course must not appear in coursesNeedingAttention',
  );

  // Major Topic: Respiratory under Medical-Surgical Nursing must include BOTH actual courseTitle and majorTopicTitle
  const respTopic = report.majorTopicsNeedingAttention.find((t) => t.majorTopicTitle === 'Respiratory');
  assert.ok(respTopic, 'Expected Respiratory in majorTopicsNeedingAttention');
  assert.equal(respTopic.courseTitle, 'Medical-Surgical Nursing');
  assert.ok(respTopic.failedAttempts >= 5);

  // Unstudied Hypertension and strong Autonomics must NOT appear in majorTopicsNeedingAttention
  assert.equal(
    report.majorTopicsNeedingAttention.some((t) => t.majorTopicTitle === 'Hypertension'),
    false,
    'Unstudied Hypertension must not appear in majorTopicsNeedingAttention',
  );
  assert.equal(
    report.majorTopicsNeedingAttention.some((t) => t.majorTopicTitle === 'Autonomics'),
    false,
    'Strong Autonomics must not appear in majorTopicsNeedingAttention',
  );
});

test('Pre-sorted programRootsHighest and programRootsLowest sort pinned first then mastery descending/ascending', () => {
  const col: RushCollection = {
    ...buildTestCollection(),
    decks: [
      makeDeck({ id: 'p-low', title: 'Alpha Program' }),
      makeDeck({ id: 'p-high', title: 'Beta Program' }),
      makeDeck({ id: 'p-pin', title: 'Pinned Program', isPinned: true }),
    ],
    cards: [
      makeCard({ id: 'cl1', deckId: 'p-low', status: 'NEW' }),
      makeCard({ id: 'ch1', deckId: 'p-high', status: 'REVIEW', stability: 14, reviewCount: 3, correctCount: 3 }),
      makeCard({ id: 'cp1', deckId: 'p-pin', status: 'LEARNING', reviewCount: 1 }),
    ],
    reviewHistory: [],
  };

  const report = buildCollectionAnalyticsReport(col, NOW);
  assert.deepEqual(
    report.programRootsHighest.map((n) => n.label),
    ['Pinned Program', 'Beta Program', 'Alpha Program'],
  );
  assert.deepEqual(
    report.programRootsLowest.map((n) => n.label),
    ['Pinned Program', 'Alpha Program', 'Beta Program'],
  );
});


