import test from 'node:test';
import assert from 'node:assert/strict';
import type { CardEntity } from '../types/rush';
import {
  buildRecallStudyQueue,
  collectContinuousMinuteCards,
  computeRecallSessionStatus,
  isMinuteBasedLearningCard,
  nextDueTimestamp,
} from './deckOrganizer';
import {
  DEFAULT_RECALL_SCHEDULING_SETTINGS,
  formatSchedulingInterval,
  previewRecallCardRatings,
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

  // Default steps [1, 10]: AGAIN -> 1m, HARD -> 2m, GOOD -> 10m, EASY -> day/week REVIEW
  const again = scheduleRecallCard(fresh, 'AGAIN', BASE_TIME);
  assert.equal(again.isMinuteStep, true);
  assert.equal(again.updatedCard.status, 'LEARNING');
  assert.equal(again.dueAt, BASE_TIME + 60_000);
  assert.equal(again.previewLabel, '1m');
  assert.equal(isMinuteBasedLearningCard(again.updatedCard), true);

  const hard = scheduleRecallCard(fresh, 'HARD', BASE_TIME);
  assert.equal(hard.isMinuteStep, true);
  assert.equal(hard.updatedCard.status, 'LEARNING');
  assert.equal(hard.previewLabel, '2m');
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
