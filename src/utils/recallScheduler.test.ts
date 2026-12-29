import test from 'node:test';
import assert from 'node:assert/strict';
import type { CardEntity } from '../types/rush';
import {
  buildRecallStudyQueue,
  collectNewlyDueMinuteCards,
  collectPendingMinuteCards,
  computeRecallSessionStatus,
  isMinuteBasedLearningCard,
  remainingSecondsUntil,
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

test('FSRS-6 learning steps schedule 1m, 5m (custom), and 10m as minute-based learning cards', () => {
  const fresh = createCard({ id: 'c1', status: 'NEW' });

  // Default steps [1, 10]: AGAIN -> 1m, GOOD -> 10m, EASY -> day-based REVIEW
  const again = scheduleRecallCard(fresh, 'AGAIN', BASE_TIME);
  assert.equal(again.isMinuteStep, true);
  assert.equal(again.updatedCard.status, 'LEARNING');
  assert.equal(again.dueAt, BASE_TIME + 60_000);
  assert.equal(again.previewLabel, '1m');
  assert.equal(isMinuteBasedLearningCard(again.updatedCard), true);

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
  const step5m = scheduleRecallCard(again.updatedCard, 'GOOD', BASE_TIME + 60_000, customSettings);
  assert.equal(step5m.isMinuteStep, true);
  assert.equal(step5m.updatedCard.status, 'LEARNING');
  assert.equal(step5m.previewLabel, '5m');
  assert.equal(step5m.dueAt, BASE_TIME + 60_000 + 5 * 60_000);
  assert.equal(isMinuteBasedLearningCard(step5m.updatedCard), true);
});

test('graduating from final minute step produces day-based REVIEW card that never waits in active session', () => {
  const fresh = createCard({ id: 'grad', status: 'NEW' });
  // Step 1: GOOD -> 10m learning
  const at10m = scheduleRecallCard(fresh, 'GOOD', BASE_TIME);
  assert.equal(isMinuteBasedLearningCard(at10m.updatedCard), true);

  // Step 2: 10 minutes later, rate GOOD -> graduates to day-based REVIEW (>= 1d)
  const graduated = scheduleRecallCard(at10m.updatedCard, 'GOOD', BASE_TIME + 10 * 60_000);
  assert.equal(graduated.isMinuteStep, false);
  assert.equal(graduated.updatedCard.status, 'REVIEW');
  assert.ok(graduated.intervalDays >= 1);
  assert.equal(isMinuteBasedLearningCard(graduated.updatedCard), false);

  // Active Recall queue & pending minute queue both exclude the day-based card
  const nowAfter = BASE_TIME + 10 * 60_000;
  assert.deepEqual(buildRecallStudyQueue([graduated.updatedCard], nowAfter), []);
  assert.deepEqual(collectPendingMinuteCards([graduated.updatedCard], nowAfter), []);

  const status = computeRecallSessionStatus([graduated.updatedCard], nowAfter);
  assert.equal(status.upcomingMinuteCards.length, 0);
  assert.equal(status.pendingMinuteCount, 0);
  assert.equal(status.nextDayDueAtMs, graduated.dueAt);
});

test('lapsing a REVIEW card creates a minute-based RELEARNING card that returns automatically at dueAt', () => {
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

  // Before 10m expires: NOT in immediate queue, IS in pendingMinuteCards
  assert.deepEqual(buildRecallStudyQueue([lapsed.updatedCard], BASE_TIME + 5 * 60_000), []);
  assert.deepEqual(
    collectPendingMinuteCards([lapsed.updatedCard], BASE_TIME + 5 * 60_000).map((c) => c.id),
    ['rev'],
  );
  assert.equal(remainingSecondsUntil(lapsed.dueAt, BASE_TIME + 5 * 60_000), 300);

  // Exactly when 10m elapses: promoted automatically
  const promoted = collectNewlyDueMinuteCards([lapsed.updatedCard], new Set(), BASE_TIME + 10 * 60_000);
  assert.deepEqual(promoted.map((c) => c.id), ['rev']);
});

test('multi-card minute progression promotes strictly in dueAt order with zero duplicates and preserves FSRS previews', () => {
  const card1 = createCard({ id: 'card-1', status: 'NEW' });
  const card2 = createCard({ id: 'card-2', status: 'NEW' });
  const card3 = createCard({ id: 'card-3', status: 'NEW' });

  const previews = previewRecallCardRatings(card1, BASE_TIME);
  assert.equal(previews.AGAIN.previewLabel, '1m');
  assert.equal(previews.GOOD.previewLabel, '10m');
  assert.equal(previews.EASY.isMinuteStep, false);
  assert.equal(formatSchedulingInterval(5 / 1440), '5m');
  assert.equal(formatSchedulingInterval(3), '3d');

  // User rates card-1 -> 10m (GOOD), card-2 -> 1m (AGAIN), card-3 -> day-based (EASY)
  const r1 = scheduleRecallCard(card1, 'GOOD', BASE_TIME).updatedCard;
  const r2 = scheduleRecallCard(card2, 'AGAIN', BASE_TIME + 5_000).updatedCard;
  const r3 = scheduleRecallCard(card3, 'EASY', BASE_TIME + 10_000).updatedCard;

  const tCheck = BASE_TIME + 15_000;
  // Immediate queue is empty; pendingMinuteCards has card-2 (due at +65s) then card-1 (due at +600s)
  assert.deepEqual(buildRecallStudyQueue([r1, r2, r3], tCheck), []);
  const pending = collectPendingMinuteCards([r1, r2, r3], tCheck);
  assert.deepEqual(pending.map((c) => c.id), ['card-2', 'card-1']);

  // At +65s: only card-2 becomes due; card-1 still waits; card-3 stays day-locked
  const dueAt65s = collectNewlyDueMinuteCards([r1, r2, r3], new Set(), BASE_TIME + 65_000);
  assert.deepEqual(dueAt65s.map((c) => c.id), ['card-2']);

  // If card-2 is already in the unreviewed queue, duplicate prevention skips it
  const dupCheck = collectNewlyDueMinuteCards([r1, r2, r3], new Set(['card-2']), BASE_TIME + 65_000);
  assert.deepEqual(dupCheck, []);

  // Simulated background resume after 12 minutes catches up both minute cards chronologically, never day-based r3
  const resumed = collectNewlyDueMinuteCards([r1, r2, r3], new Set(), BASE_TIME + 12 * 60_000);
  assert.deepEqual(resumed.map((c) => c.id), ['card-2', 'card-1']);
});
