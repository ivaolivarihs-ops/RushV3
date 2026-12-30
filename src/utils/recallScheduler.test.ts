import { computeCardRetrievability, computeScopeMetrics } from './analyticsEngine';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { CardEntity, FsrsParameterSetEntity, ReviewHistoryEntity } from '../types/rush';
import {
  buildRecallStudyQueue,
  collectContinuousMinuteCards,
  computeRecallSessionStatus,
  isCardDueForRecall,
  isMinuteBasedLearningCard,
  nextDueTimestamp,
} from './deckOrganizer';
import {
  DEFAULT_RECALL_SCHEDULING_SETTINGS,
  formatSchedulingInterval,
  applyFuzz,
  forgettingCurve,
  computeTodayScheduledStudyCounts,
  previewRecallCardRatings,
  resolveEffectiveFsrsWeights,
  sanitizeRecallSchedulingSettings,
  scheduleRecallCard,
} from './recallScheduler';

const BASE_TIME = 1_750_000_000_000;

function createCard(overrides: Partial<CardEntity> = {}): CardEntity {
  return {
    id: overrides.id ?? 'card-1',
    deckId: overrides.deckId ?? 'deck-1',
    front: overrides.front ?? 'Question',
    back: overrides.back ?? 'Answer',
    notes: '',
    categoryId: null,
    cardType: 'BASIC',
    typeMetadataJson: null,
    isFavorite: false,
    cramDifficulty: 'NONE',
    cramReviewCount: 0,
    lastCramStudiedAt: null,
    status: 'NEW',
    difficulty: 0,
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
    createdAt: BASE_TIME - 10_000,
    updatedAt: BASE_TIME - 10_000,
    deletedAt: null,
    ...overrides,
  };
}

test('FSRS-6 learning steps schedule 1m, 2m, 5m, and 10m as minute-based cards available without waiting', () => {
  const fresh = createCard({ id: 'c1', status: 'NEW' });

  // Default steps [1, 10]: AGAIN -> 1m, HARD -> 6m (avg of steps 0 & 1), GOOD -> 10m, EASY -> day/week REVIEW
  const again = scheduleRecallCard(fresh, 'AGAIN', BASE_TIME);
  assert.equal(again.isMinuteStep, true);
  assert.equal(again.updatedCard.status, 'LEARNING');
  assert.equal(again.dueAt, BASE_TIME + 60_000);
  assert.equal(again.previewLabel, '1m');
  assert.equal(isMinuteBasedLearningCard(again.updatedCard), true);

  const hard = scheduleRecallCard(fresh, 'HARD', BASE_TIME);
  assert.equal(hard.isMinuteStep, true);
  assert.equal(hard.updatedCard.status, 'LEARNING');
  assert.equal(hard.previewLabel, '6m');
  assert.equal(isMinuteBasedLearningCard(hard.updatedCard), true);

  const good = scheduleRecallCard(fresh, 'GOOD', BASE_TIME);
  assert.equal(good.isMinuteStep, true);
  assert.equal(good.updatedCard.status, 'LEARNING');
  assert.equal(good.dueAt, BASE_TIME + 10 * 60_000);
  assert.equal(good.previewLabel, '10m');
  assert.equal(isMinuteBasedLearningCard(good.updatedCard), true);

  const easy = scheduleRecallCard(fresh, 'EASY', BASE_TIME);
  assert.equal(easy.isMinuteStep, false);
  assert.equal(easy.updatedCard.status, 'REVIEW');
  assert.ok(easy.intervalDays >= 1);
  assert.equal(isMinuteBasedLearningCard(easy.updatedCard), false);

  // Custom 5m learning step
  const customSettings = {
    ...DEFAULT_RECALL_SCHEDULING_SETTINGS,
    learningStepsMinutes: [1, 5, 10],
  };
  const step5m = scheduleRecallCard(again.updatedCard, 'GOOD', BASE_TIME + 5_000, customSettings);
  assert.equal(step5m.isMinuteStep, true);
  assert.equal(step5m.updatedCard.status, 'LEARNING');
  assert.equal(step5m.previewLabel, '5m');
  assert.equal(isMinuteBasedLearningCard(step5m.updatedCard), true);

  // All minute-based cards are immediately eligible for continuous review without waiting
  assert.deepEqual(
    buildRecallStudyQueue([again.updatedCard], BASE_TIME).map((c) => c.id),
    ['c1'],
  );
  assert.deepEqual(
    collectContinuousMinuteCards([step5m.updatedCard], new Set()).map((c) => c.id),
    ['c1'],
  );
});

test('graduating to day-based or week-based REVIEW enforces actual due date strictly', () => {
  const fresh = createCard({ id: 'grad', status: 'NEW' });
  // Step 1: GOOD -> 10m learning (minute-based, available without waiting)
  const at10m = scheduleRecallCard(fresh, 'GOOD', BASE_TIME);
  assert.equal(isMinuteBasedLearningCard(at10m.updatedCard), true);
  assert.deepEqual(buildRecallStudyQueue([at10m.updatedCard], BASE_TIME).map((c) => c.id), ['grad']);

  // Step 2: User reviews immediately without waiting and rates GOOD -> graduates to day-based REVIEW (>= 1d)
  const graduated = scheduleRecallCard(at10m.updatedCard, 'GOOD', BASE_TIME + 5_000);
  assert.equal(graduated.isMinuteStep, false);
  assert.equal(graduated.updatedCard.status, 'REVIEW');
  assert.ok(graduated.intervalDays >= 1);
  assert.equal(isMinuteBasedLearningCard(graduated.updatedCard), false);

  // Active Recall queue & continuous minute collector both strictly exclude the day-based card
  const nowAfter = BASE_TIME + 5_000;
  assert.deepEqual(buildRecallStudyQueue([graduated.updatedCard], nowAfter), []);
  assert.deepEqual(collectContinuousMinuteCards([graduated.updatedCard], new Set()), []);
  assert.equal(nextDueTimestamp([graduated.updatedCard], nowAfter), graduated.dueAt);

  // Only becomes due again when actual dueAt arrives
  assert.deepEqual(
    buildRecallStudyQueue([graduated.updatedCard], graduated.dueAt).map((c) => c.id),
    ['grad'],
  );

  const status = computeRecallSessionStatus([graduated.updatedCard], nowAfter);
  assert.equal(status.upcomingMinuteCards.length, 0);
  assert.equal(status.pendingMinuteCount, 0);
  assert.equal(status.nextDayDueAtMs, graduated.dueAt);
});

test('lapsing a REVIEW card into 10m RELEARNING continues immediately without waiting while preserving FSRS data', () => {
  const reviewCard = createCard({
    id: 'rev',
    status: 'REVIEW',
    stability: 6.5,
    difficulty: 5.0,
    intervalDays: 7,
    reviewCount: 4,
    correctCount: 4,
    lastReviewedAt: BASE_TIME - 7 * 86_400_000,
    dueAt: BASE_TIME - 1_000,
  });

  const lapsed = scheduleRecallCard(reviewCard, 'AGAIN', BASE_TIME);
  assert.equal(lapsed.isMinuteStep, true);
  assert.equal(lapsed.updatedCard.status, 'RELEARNING');
  assert.equal(lapsed.updatedCard.lapses, 1);
  assert.equal(lapsed.dueAt, BASE_TIME + 10 * 60_000);
  assert.equal(isMinuteBasedLearningCard(lapsed.updatedCard), true);

  // Immediately available for continuous studying without waiting 10m
  assert.deepEqual(buildRecallStudyQueue([lapsed.updatedCard], BASE_TIME + 1_000).map((c) => c.id), ['rev']);
  assert.deepEqual(collectContinuousMinuteCards([lapsed.updatedCard], new Set()).map((c) => c.id), ['rev']);
  // FSRS dueAt and intervalDays remain completely unmodified
  assert.equal(lapsed.updatedCard.dueAt, BASE_TIME + 10 * 60_000);
  assert.equal(lapsed.updatedCard.intervalDays, 10 / 1440);
});

test('multi-card continuous Recall orders minute cards chronologically, prevents duplicates, and respects day/week cards', () => {
  const card1 = createCard({ id: 'card-1', status: 'NEW' });
  const card2 = createCard({ id: 'card-2', status: 'NEW' });
  const card3 = createCard({ id: 'card-3', status: 'NEW' });

  const previews = previewRecallCardRatings(card1, BASE_TIME);
  assert.equal(previews.AGAIN.previewLabel, '1m');
  assert.equal(previews.GOOD.previewLabel, '10m');
  assert.equal(previews.EASY.isMinuteStep, false);
  assert.equal(formatSchedulingInterval(5 / 1440), '5m');
  assert.equal(formatSchedulingInterval(3), '3d');
  assert.equal(formatSchedulingInterval(7), '1w');

  // User rates card-1 -> 10m (GOOD), card-2 -> 1m (AGAIN), card-3 -> week-based (EASY)
  const r1 = scheduleRecallCard(card1, 'GOOD', BASE_TIME).updatedCard;
  const r2 = scheduleRecallCard(card2, 'AGAIN', BASE_TIME + 5_000).updatedCard;
  const r3 = scheduleRecallCard(card3, 'EASY', BASE_TIME + 10_000).updatedCard;

  const tCheck = BASE_TIME + 15_000;
  // Both minute cards are immediately ready in dueAt order (1m card-2 before 10m card-1); week card-3 stays locked!
  assert.deepEqual(buildRecallStudyQueue([r1, r2, r3], tCheck).map((c) => c.id), ['card-2', 'card-1']);
  assert.deepEqual(collectContinuousMinuteCards([r1, r2, r3], new Set()).map((c) => c.id), ['card-2', 'card-1']);

  // Duplicate guard skips cards already sitting unreviewed in the active queue
  assert.deepEqual(collectContinuousMinuteCards([r1, r2, r3], new Set(['card-2'])).map((c) => c.id), ['card-1']);
  assert.equal(nextDueTimestamp([r1, r2, r3], tCheck), r3.dueAt);
});


test('AGAIN during LEARNING or RELEARNING does not increment lapses; only REVIEW -> AGAIN does', () => {
  const fresh = createCard({ id: 'lapse-test', status: 'NEW' });
  const step1 = scheduleRecallCard(fresh, 'GOOD', BASE_TIME).updatedCard;
  assert.equal(step1.status, 'LEARNING');
  assert.equal(step1.lapses, 0);

  const learnAgain = scheduleRecallCard(step1, 'AGAIN', BASE_TIME + 60_000).updatedCard;
  assert.equal(learnAgain.status, 'LEARNING');
  assert.equal(learnAgain.lapses, 0);

  const graduated = scheduleRecallCard(step1, 'GOOD', BASE_TIME + 10 * 60_000).updatedCard;
  assert.equal(graduated.status, 'REVIEW');
  assert.equal(graduated.lapses, 0);

  const lapsed = scheduleRecallCard(graduated, 'AGAIN', graduated.dueAt!).updatedCard;
  assert.equal(lapsed.status, 'RELEARNING');
  assert.equal(lapsed.lapses, 1);

  const relearnAgain = scheduleRecallCard(lapsed, 'AGAIN', lapsed.dueAt!).updatedCard;
  assert.equal(relearnAgain.status, 'RELEARNING');
  assert.equal(relearnAgain.lapses, 1);
});

test('deterministic applyFuzz respects enableFuzz and review growth floor', () => {
  assert.equal(applyFuzz(10, 0.5, false, true, 5), 10);
  assert.equal(applyFuzz(2.0, 0.5, true, true, 1), 2.0);
  const fuzzedA = applyFuzz(20, 0.0, true, true, 19);
  const fuzzedB = applyFuzz(20, 0.0, true, true, 19);
  assert.equal(fuzzedA, fuzzedB);
  assert.ok(fuzzedA >= 20, `expected >= 20, got ${fuzzedA}`);

  const card = createCard({
    id: 'fuzz-card-1',
    status: 'REVIEW',
    difficulty: 4.0,
    stability: 15.0,
    intervalDays: 15.0,
    reviewCount: 4,
    lastReviewedAt: BASE_TIME,
  });
  const first = scheduleRecallCard(card, 'GOOD', BASE_TIME + 15 * 86_400_000, {
    ...DEFAULT_RECALL_SCHEDULING_SETTINGS,
    enableFuzz: true,
  });
  const second = scheduleRecallCard(card, 'GOOD', BASE_TIME + 15 * 86_400_000, {
    ...DEFAULT_RECALL_SCHEDULING_SETTINGS,
    enableFuzz: true,
  });
  assert.equal(first.intervalDays, second.intervalDays);
  assert.ok(first.intervalDays > 15);
});

test('analytics retrievability matches FSRS-6 power forgettingCurve instead of FSRS-4.5', () => {
  const card = createCard({
    id: 'ret-card',
    status: 'REVIEW',
    difficulty: 5.0,
    stability: 10.0,
    intervalDays: 10.0,
    reviewCount: 3,
    lastReviewedAt: BASE_TIME,
  });
  const at1S = computeCardRetrievability(card, BASE_TIME + 10 * 86_400_000)!;
  const at3S = computeCardRetrievability(card, BASE_TIME + 30 * 86_400_000)!;
  assert.ok(Math.abs(at1S - 0.9) < 0.001, `at 1*S expected ~0.90, got ${at1S}`);
  assert.ok(Math.abs(at3S - forgettingCurve(30, 10)) < 1e-12);
  assert.ok(Math.abs(at3S - 0.8094) < 0.002, `at 3*S expected FSRS-6 ~0.8094, got ${at3S}`);
});

test('desiredRetention widens to [0.70, 0.99] and HARD step 0 averages first two steps', () => {
  const fresh = createCard({ id: 'hard-step-card', status: 'NEW' });
  const hard = scheduleRecallCard(fresh, 'HARD', BASE_TIME);
  assert.equal(hard.previewLabel, '6m');

  const rev = createCard({
    id: 'ret-range-card',
    status: 'REVIEW',
    difficulty: 2.12,
    stability: 2.31,
    intervalDays: 2.0,
    reviewCount: 2,
    lastReviewedAt: BASE_TIME,
  });
  const r95 = scheduleRecallCard(rev, 'GOOD', BASE_TIME + 2 * 86_400_000, {
    ...DEFAULT_RECALL_SCHEDULING_SETTINGS,
    desiredRetention: 0.95,
  }).intervalDays;
  const r99 = scheduleRecallCard(rev, 'GOOD', BASE_TIME + 2 * 86_400_000, {
    ...DEFAULT_RECALL_SCHEDULING_SETTINGS,
    desiredRetention: 0.99,
  }).intervalDays;
  assert.ok(r99 < r95, `expected r99 (${r99}) < r95 (${r95})`);

  const importedNoLast = createCard({
    id: 'imported-rev',
    status: 'REVIEW',
    difficulty: 5.0,
    stability: 10.0,
    intervalDays: 10.0,
    reviewCount: 3,
    lastReviewedAt: null,
  });
  const grown = scheduleRecallCard(importedNoLast, 'GOOD', BASE_TIME);
  assert.ok(grown.updatedCard.stability > 10.0, `expected stability > 10, got ${grown.updatedCard.stability}`);
});

function createHistoryEntry(overrides: Partial<ReviewHistoryEntity> = {}): ReviewHistoryEntity {
  return {
    id: overrides.id ?? 'hist-1',
    cardId: overrides.cardId ?? 'card-1',
    deckId: overrides.deckId ?? 'deck-1',
    rating: overrides.rating ?? 'GOOD',
    previousIntervalDays: overrides.previousIntervalDays ?? 0,
    newIntervalDays: overrides.newIntervalDays ?? 1,
    dueAt: overrides.dueAt ?? BASE_TIME + 86_400_000,
    difficultyAfter: overrides.difficultyAfter ?? 5.0,
    stabilityAfter: overrides.stabilityAfter ?? 2.31,
    reviewedAt: overrides.reviewedAt ?? BASE_TIME,
    sessionId: overrides.sessionId ?? 'sess-1',
    durationMs: overrides.durationMs ?? 1200,
    deletedAt: overrides.deletedAt ?? null,
    reviewType: overrides.reviewType ?? 'SCHEDULED',
    schedulerVersion: overrides.schedulerVersion ?? 'FSRS-6',
    parameterSetId: overrides.parameterSetId ?? 'fsrs6_default_v1',
  };
}

test('sanitizeRecallSchedulingSettings clamps values and falls back to defaults', () => {
  const sanitized = sanitizeRecallSchedulingSettings({
    fsrsEnabled: false,
    desiredRetention: 0.4,
    learningStepsMinutes: [0, -5, 2000],
    relearningStepsMinutes: [],
    maxIntervalDays: 0,
    enableFuzz: true,
    reviewOrder: 'INVALID' as never,
    newCardsPerDay: -10,
    maxReviewsPerDay: 99_999,
    learnAheadMinutes: 500,
  });
  assert.equal(sanitized.fsrsEnabled, false);
  assert.equal(sanitized.desiredRetention, 0.7);
  assert.deepEqual(sanitized.learningStepsMinutes, [1, 1, 1440]);
  assert.deepEqual(sanitized.relearningStepsMinutes, [10]);
  assert.equal(sanitized.maxIntervalDays, 1);
  assert.equal(sanitized.enableFuzz, true);
  assert.equal(sanitized.reviewOrder, 'DUE_FIRST');
  assert.equal(sanitized.newCardsPerDay, 0);
  assert.equal(sanitized.maxReviewsPerDay, 9999);
  assert.equal(sanitized.learnAheadMinutes, 120);

  const defaults = sanitizeRecallSchedulingSettings(undefined);
  assert.deepEqual(defaults, DEFAULT_RECALL_SCHEDULING_SETTINGS);
});

test('computeTodayScheduledStudyCounts separates new vs returning cards and ignores CRAM/deleted', () => {
  const dayStart = new Date(BASE_TIME);
  dayStart.setHours(0, 0, 0, 0);
  const todayMorning = dayStart.getTime() + 9 * 3_600_000;
  const yesterday = dayStart.getTime() - 12 * 3_600_000;

  const history: ReviewHistoryEntity[] = [
    // New card reviewed twice today -> counts once as newDoneToday
    createHistoryEntry({ id: 'h1', cardId: 'new-1', deckId: 'deck-a', reviewedAt: todayMorning }),
    createHistoryEntry({ id: 'h2', cardId: 'new-1', deckId: 'deck-a', reviewedAt: todayMorning + 60_000 }),
    // Returning card reviewed yesterday and today -> counts once as reviewsDoneToday
    createHistoryEntry({ id: 'h3', cardId: 'ret-1', deckId: 'deck-a', reviewedAt: yesterday }),
    createHistoryEntry({ id: 'h4', cardId: 'ret-1', deckId: 'deck-a', reviewedAt: todayMorning }),
    // CRAM and deleted and out-of-scope entries -> ignored
    createHistoryEntry({ id: 'h5', cardId: 'cram-1', deckId: 'deck-a', reviewedAt: todayMorning, reviewType: 'CRAM' }),
    createHistoryEntry({ id: 'h6', cardId: 'del-1', deckId: 'deck-a', reviewedAt: todayMorning, deletedAt: todayMorning + 1000 }),
    createHistoryEntry({ id: 'h7', cardId: 'other-1', deckId: 'deck-b', reviewedAt: todayMorning }),
  ];

  const counts = computeTodayScheduledStudyCounts(history, new Set(['deck-a']), todayMorning + 3_600_000);
  assert.deepEqual(counts, { newDoneToday: 1, reviewsDoneToday: 1 });
});

test('buildRecallStudyQueue enforces reviewOrder, daily cap subtraction, learnAheadMinutes, and NEW cards with dueAt', () => {
  const due1 = createCard({ id: 'due-1', status: 'REVIEW', dueAt: BASE_TIME - 10_000, reviewCount: 2, intervalDays: 3 });
  const due2 = createCard({ id: 'due-2', status: 'REVIEW', dueAt: BASE_TIME - 5_000, reviewCount: 2, intervalDays: 3 });
  const learnNear = createCard({ id: 'learn-near', status: 'LEARNING', dueAt: BASE_TIME + 5 * 60_000, intervalDays: 5 / 1440, reviewCount: 1 });
  const learnFar = createCard({ id: 'learn-far', status: 'LEARNING', dueAt: BASE_TIME + 45 * 60_000, intervalDays: 45 / 1440, reviewCount: 1 });
  const new1 = createCard({ id: 'new-1', status: 'NEW', dueAt: BASE_TIME + 86_400_000, reviewCount: 0 });
  const new2 = createCard({ id: 'new-2', status: 'NEW', dueAt: null, reviewCount: 0 });

  const pool = [due1, due2, learnNear, learnFar, new1, new2];

  const dueFirst = buildRecallStudyQueue(pool, BASE_TIME, {
    reviewOrder: 'DUE_FIRST',
    newCardsPerDay: 2,
    maxReviewsPerDay: 2,
    learnAheadMinutes: 20,
    alreadyNewToday: 1,
    alreadyReviewsToday: 1,
  });
  assert.deepEqual(
    dueFirst.map((c) => c.id),
    ['due-1', 'learn-near', 'new-1'],
  );

  const newFirst = buildRecallStudyQueue(pool, BASE_TIME, {
    reviewOrder: 'NEW_FIRST',
    newCardsPerDay: 2,
    maxReviewsPerDay: 2,
    learnAheadMinutes: 20,
  });
  assert.deepEqual(
    newFirst.map((c) => c.id),
    ['new-1', 'new-2', 'learn-near', 'due-1', 'due-2'],
  );

  const mixed = buildRecallStudyQueue(pool, BASE_TIME, {
    reviewOrder: 'MIXED',
    newCardsPerDay: 2,
    maxReviewsPerDay: 2,
    learnAheadMinutes: 0,
  });
  assert.equal(mixed.some((c) => c.id === 'learn-near'), false);
  assert.equal(mixed.some((c) => c.id === 'learn-far'), false);
  assert.deepEqual(
    mixed.map((c) => c.id),
    ['due-1', 'new-1', 'due-2', 'new-2'],
  );
});

test('fsrsEnabled: false uses SM-2 fallback intervals matching Android instead of FSRS-6', () => {
  const rev = createCard({
    id: 'sm2-card',
    status: 'REVIEW',
    difficulty: 5.0,
    stability: 10.0,
    intervalDays: 10.0,
    reviewCount: 4,
    lastReviewedAt: BASE_TIME,
  });
  const sm2Settings = { ...DEFAULT_RECALL_SCHEDULING_SETTINGS, fsrsEnabled: false };
  const hard = scheduleRecallCard(rev, 'HARD', BASE_TIME + 10 * 86_400_000, sm2Settings);
  const good = scheduleRecallCard(rev, 'GOOD', BASE_TIME + 10 * 86_400_000, sm2Settings);
  const easy = scheduleRecallCard(rev, 'EASY', BASE_TIME + 10 * 86_400_000, sm2Settings);
  assert.equal(hard.intervalDays, 12);
  assert.equal(good.intervalDays, 25);
  assert.equal(easy.intervalDays, 32);
});

test('isCardDueForRecall includes NEW cards even when dueAt is non-null', () => {
  const importedNew = createCard({ id: 'new-due', status: 'NEW', dueAt: BASE_TIME + 86_400_000 });
  const futureReview = createCard({ id: 'rev-future', status: 'REVIEW', dueAt: BASE_TIME + 86_400_000 });
  assert.equal(isCardDueForRecall(importedNew, BASE_TIME), true);
  assert.equal(isCardDueForRecall(futureReview, BASE_TIME), false);
});

test('computeScopeMetrics excludes CRAM history while preserving SCHEDULED and legacy undefined rows', () => {
  const card = createCard({ id: 'stat-card', status: 'REVIEW', reviewCount: 2, correctCount: 2, intervalDays: 3, lastReviewedAt: BASE_TIME });
  const legacyEntry = createHistoryEntry({ id: 'leg-1', cardId: 'stat-card', rating: 'GOOD' });
  delete legacyEntry.reviewType;
  const scheduledEntry = createHistoryEntry({ id: 'sch-1', cardId: 'stat-card', rating: 'GOOD', reviewType: 'SCHEDULED' });
  const cramAgainEntry = createHistoryEntry({ id: 'cram-1', cardId: 'stat-card', rating: 'AGAIN', reviewType: 'CRAM' });
  const metrics = computeScopeMetrics({
    cards: [card],
    reviewHistory: [legacyEntry, scheduledEntry, cramAgainEntry],
    nowMs: BASE_TIME,
  });
  assert.equal(metrics.accuracyPercent, 100);
});

test('25-review sequence matches unrounded FSRS-6 v6.1.3 reference with zero floating-point drift', () => {
  const W = [
    0.212, 1.2931, 2.3065, 8.2956,
    6.4133, 0.8334, 3.0194, 0.001,
    1.8722, 0.1666, 0.796,
    1.4835, 0.0614, 0.2629, 1.6483,
    0.6014, 1.8729,
    0.5425, 0.0912, 0.0658,
    0.1542,
  ];
  const DECAY = -W[20];
  const FACTOR = Math.pow(0.9, 1 / DECAY) - 1;
  const DAY_MS = 86_400_000;
  const refCurve = (t: number, s: number) => Math.pow(1 + (FACTOR * t) / s, DECAY);
  const refInitD = (g: number) => Math.max(1, Math.min(10, W[4] - Math.exp(W[5] * (g - 1)) + 1));
  const refInitS = (g: number) => Math.max(0.1, W[g - 1]);
  const refNextD = (d: number, g: number) => {
    const nd = d + (-W[6] * (g - 3)) * ((10 - d) / 9);
    return Math.max(1, Math.min(10, W[7] * refInitD(4) + (1 - W[7]) * nd));
  };
  const refShortS = (s: number, g: number) => {
    let sinc = Math.exp(W[17] * (g - 3 + W[18])) * Math.pow(s, -W[19]);
    if (g >= 3) sinc = Math.max(sinc, 1);
    return Math.max(0.1, s * sinc);
  };
  const refRecallS = (d: number, s: number, r: number, g: number) =>
    Math.max(
      0.1,
      s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * (g === 2 ? W[15] : 1) * (g === 4 ? W[16] : 1)),
    );
  const refForgetS = (d: number, s: number, r: number) =>
    Math.max(0.1, Math.min(W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]), s / Math.exp(W[17] * W[18])));
  const refIvl = (s: number) => Math.max(1, Math.min(36500, Math.round((s / FACTOR) * (Math.pow(0.9, 1 / DECAY) - 1))));

  const seq = ['AGAIN', 'HARD', 'GOOD', 'GOOD', 'GOOD', 'HARD', 'AGAIN', 'GOOD', 'EASY', 'GOOD', 'GOOD', 'AGAIN', 'GOOD', 'GOOD', 'GOOD', 'HARD', 'GOOD', 'EASY', 'GOOD', 'GOOD', 'GOOD', 'GOOD', 'GOOD', 'HARD', 'GOOD'] as const;
  const code = (r: (typeof seq)[number]) => (r === 'AGAIN' ? 1 : r === 'HARD' ? 2 : r === 'GOOD' ? 3 : 4);

  let card = createCard({ id: 'ref-25', status: 'NEW', difficulty: 5, stability: 0, reviewCount: 0, lastReviewedAt: null });
  let now = BASE_TIME;
  let d = 0;
  let s = 0;
  let st: 'NEW' | 'LEARNING' | 'REVIEW' | 'RELEARNING' = 'NEW';
  let step = 0;
  let last = 0;

  for (let i = 0; i < seq.length; i++) {
    const r = seq[i];
    const g = code(r);
    const out = scheduleRecallCard(card, r, now, { ...DEFAULT_RECALL_SCHEDULING_SETTINGS, enableFuzz: false });

    const elapsed = last ? Math.max(0, (now - last) / DAY_MS) : 0;
    const isNew = st === 'NEW';
    const isLearn = st === 'NEW' || st === 'LEARNING' || st === 'RELEARNING';
    const pd = d;
    const ps = s;
    if (isNew || s <= 0) {
      d = refInitD(g);
      s = refInitS(g);
    } else if (isLearn) {
      d = refNextD(pd, g);
      s = refShortS(ps, g);
    } else {
      const ret = refCurve(elapsed, ps);
      d = refNextD(pd, g);
      s = r === 'AGAIN' ? refForgetS(pd, ps, ret) : refRecallS(pd, ps, ret, g);
    }
    const steps = st === 'RELEARNING' ? [10] : [1, 10];
    if (isLearn && r === 'AGAIN') {
      st = st === 'NEW' ? 'LEARNING' : st;
      step = 0;
    } else if (isLearn && r === 'HARD') {
      st = st === 'NEW' ? 'LEARNING' : st;
    } else if (isLearn && r === 'GOOD' && step + 1 < steps.length) {
      st = st === 'NEW' ? 'LEARNING' : st;
      step++;
    } else if (r === 'AGAIN') {
      st = 'RELEARNING';
      step = 0;
    } else {
      st = 'REVIEW';
      step = 0;
      const goodS = isNew || ps <= 0 ? refInitS(3) : isLearn ? refShortS(ps, 3) : refRecallS(pd, ps, refCurve(elapsed, ps), 3);
      const goodBase = refIvl(goodS);
      let expectedIvl: number;
      if (r === 'HARD') {
        expectedIvl = Math.min(refIvl(s), goodBase);
      } else if (r === 'GOOD') {
        if (isLearn) {
          expectedIvl = goodBase;
        } else {
          const hardClamped = Math.min(refIvl(refRecallS(pd, ps, refCurve(elapsed, ps), 2)), goodBase);
          expectedIvl = Math.min(36500, Math.max(goodBase, hardClamped + 1));
        }
      } else {
        expectedIvl = Math.min(36500, Math.max(refIvl(s), goodBase + 1));
      }
      assert.equal(out.intervalDays, expectedIvl, `step ${i + 1} (${r}) interval mismatch`);
    }
    assert.ok(Math.abs(out.updatedCard.difficulty - d) < 1e-12, `step ${i + 1} D drift`);
    assert.ok(Math.abs(out.updatedCard.stability - s) < 1e-12, `step ${i + 1} S drift`);
    last = now;
    card = out.updatedCard;
    now = out.dueAt;
  }
});

test('resolveEffectiveFsrsWeights ignores PERSONALIZED and invalid sets and clamps maxIntervalDays', () => {
  const personalized: FsrsParameterSetEntity = {
    parameterSetId: 'pers_1',
    schedulerVersion: 'FSRS-6-pers',
    algorithmName: 'FSRS-6',
    parameters: Array(21).fill(0.5),
    source: 'PERSONALIZED',
    createdAt: BASE_TIME,
    activatedAt: BASE_TIME,
    isActive: true,
  };
  const invalidDefault: FsrsParameterSetEntity = {
    parameterSetId: 'bad_default',
    schedulerVersion: 'FSRS-6-bad',
    algorithmName: 'FSRS-6',
    parameters: [0.212, Number.NaN],
    source: 'DEFAULT',
    createdAt: BASE_TIME,
    activatedAt: BASE_TIME,
    isActive: true,
  };
  const validDefaultCustom: FsrsParameterSetEntity = {
    parameterSetId: 'default_custom',
    schedulerVersion: 'FSRS-6-custom-default',
    algorithmName: 'FSRS-6',
    parameters: [
      0.3, 1.3, 2.5, 9.0,
      6.4, 0.83, 3.0, 0.001,
      1.87, 0.16, 0.79,
      1.48, 0.06, 0.26, 1.64,
      0.6, 1.87,
      0.54, 0.09, 0.06,
      0.15,
    ],
    source: 'DEFAULT',
    createdAt: BASE_TIME,
    activatedAt: BASE_TIME,
    isActive: true,
  };

  const r1 = resolveEffectiveFsrsWeights([personalized]);
  assert.equal(r1.usedDefaultWeights, true);
  assert.equal(r1.activeSet, null);

  const r2 = resolveEffectiveFsrsWeights([invalidDefault]);
  assert.equal(r2.usedDefaultWeights, true);
  assert.equal(r2.activeSet, null);

  const r3 = resolveEffectiveFsrsWeights([validDefaultCustom]);
  assert.equal(r3.usedDefaultWeights, false);
  assert.equal(r3.activeSet?.parameterSetId, 'default_custom');

  // Verify maxIntervalDays caps scheduled interval strictly
  const longCard = createCard({
    id: 'cap-card',
    status: 'REVIEW',
    difficulty: 2.0,
    stability: 120.0,
    intervalDays: 120.0,
    reviewCount: 10,
    lastReviewedAt: BASE_TIME,
  });
  const capped = scheduleRecallCard(longCard, 'EASY', BASE_TIME + 120 * 86_400_000, {
    ...DEFAULT_RECALL_SCHEDULING_SETTINGS,
    maxIntervalDays: 30,
  });
  assert.equal(capped.intervalDays, 30);
});
