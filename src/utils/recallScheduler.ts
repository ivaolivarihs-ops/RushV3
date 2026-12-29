import type { CardEntity, CardStatus, CramDifficulty, ReviewRating } from '../types/rush';

export interface RecallSchedulingSettings {
  fsrsEnabled: boolean;
  desiredRetention: number;
  learningStepsMinutes: readonly number[];
  relearningStepsMinutes: readonly number[];
  maxIntervalDays: number;
}

export const DEFAULT_RECALL_SCHEDULING_SETTINGS: RecallSchedulingSettings = {
  fsrsEnabled: true,
  desiredRetention: 0.9,
  learningStepsMinutes: [1, 10],
  relearningStepsMinutes: [10],
  maxIntervalDays: 36500,
};

export interface RecallSchedulingOutcome {
  updatedCard: CardEntity;
  intervalDays: number;
  dueAt: number;
  nextDueAt: number;
  previewLabel: string;
  isMinuteStep: boolean;
}

// Official FSRS4Anki v6.1.3 (FSRS-6, 21-parameter) default weights matching Android FsrsScheduler.W
const W: readonly number[] = [
  0.212, 1.2931, 2.3065, 8.2956,
  6.4133, 0.8334, 3.0194, 0.001,
  1.8722, 0.1666, 0.796,
  1.4835, 0.0614, 0.2629, 1.6483,
  0.6014, 1.8729,
  0.5425, 0.0912, 0.0658,
  0.1542,
];

const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

function ratingCode(rating: ReviewRating): number {
  switch (rating) {
    case 'AGAIN':
      return 1;
    case 'HARD':
      return 2;
    case 'GOOD':
      return 3;
    case 'EASY':
      return 4;
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function constrainDifficulty(d: number): number {
  return Math.max(1.0, Math.min(10.0, round2(d)));
}

function resolveWeights(candidate?: readonly number[]): readonly number[] {
  if (candidate && candidate.length === W.length && candidate.every((n) => Number.isFinite(n))) {
    return candidate;
  }
  return W;
}

function forgettingCurve(elapsedDays: number, stability: number, w: readonly number[]): number {
  if (stability <= 0) return 0.9;
  const decay = -w[20];
  const factor = Math.pow(0.9, 1.0 / decay) - 1.0;
  return Math.pow(1.0 + (factor * elapsedDays) / stability, decay);
}

function nextInterval(
  stability: number,
  settings: RecallSchedulingSettings,
  w: readonly number[],
): number {
  const r = Math.max(0.75, Math.min(0.95, settings.desiredRetention));
  const decay = -w[20];
  const factor = Math.pow(0.9, 1.0 / decay) - 1.0;
  const raw = (stability / factor) * (Math.pow(r, 1.0 / decay) - 1.0);
  return Math.max(1, Math.min(settings.maxIntervalDays, Math.round(raw)));
}

function initDifficulty(rating: ReviewRating, w: readonly number[]): number {
  return constrainDifficulty(w[4] - Math.exp(w[5] * (ratingCode(rating) - 1)) + 1.0);
}

function initStability(rating: ReviewRating, w: readonly number[]): number {
  return round2(Math.max(w[ratingCode(rating) - 1], 0.1));
}

function linearDamping(deltaD: number, oldD: number): number {
  return (deltaD * (10.0 - oldD)) / 9.0;
}

function nextDifficulty(d: number, rating: ReviewRating, w: readonly number[]): number {
  const deltaD = -w[6] * (ratingCode(rating) - 3);
  const nextD = d + linearDamping(deltaD, d);
  const meanReverted = w[7] * initDifficulty('EASY', w) + (1.0 - w[7]) * nextD;
  return constrainDifficulty(meanReverted);
}

function nextShortTermStability(s: number, rating: ReviewRating, w: readonly number[]): number {
  const code = ratingCode(rating);
  let sinc = Math.exp(w[17] * (code - 3 + w[18])) * Math.pow(s, -w[19]);
  if (code >= 3) sinc = Math.max(sinc, 1.0);
  return round2(Math.max(0.1, s * sinc));
}

function nextRecallStability(
  d: number,
  s: number,
  r: number,
  rating: ReviewRating,
  w: readonly number[],
): number {
  const hardPenalty = rating === 'HARD' ? w[15] : 1.0;
  const easyBonus = rating === 'EASY' ? w[16] : 1.0;
  const factor =
    1.0 +
    Math.exp(w[8]) *
      (11.0 - d) *
      Math.pow(s, -w[9]) *
      (Math.exp((1.0 - r) * w[10]) - 1.0) *
      hardPenalty *
      easyBonus;
  return round2(Math.max(0.1, s * factor));
}

function nextForgetStability(d: number, s: number, r: number, w: readonly number[]): number {
  const sMin = s / Math.exp(w[17] * w[18]);
  const next =
    w[11] *
    Math.pow(d, -w[12]) *
    (Math.pow(s + 1.0, w[13]) - 1.0) *
    Math.exp((1.0 - r) * w[14]);
  return round2(Math.max(0.1, Math.min(next, sMin)));
}

export function classifyRecallDifficulty(card: CardEntity): CramDifficulty {
  if (card.reviewCount <= 0) return 'NONE';
  const accuracy = card.correctCount / card.reviewCount;
  if (
    card.status === 'RELEARNING' ||
    card.lapses >= 2 ||
    card.difficulty >= 5.8 ||
    accuracy < 0.6
  ) {
    return 'DIFFICULT';
  }
  if (
    card.lapses === 0 &&
    card.difficulty <= 4.5 &&
    accuracy >= 0.85 &&
    card.status === 'REVIEW'
  ) {
    return 'EASY';
  }
  return 'MODERATE';
}

export function formatSchedulingInterval(days: number): string {
  const seconds = Math.round(days * 86400);
  const minutes = Math.round(days * 1440);
  if (seconds < 60) return `${Math.max(10, seconds)}s`;
  if (minutes < 60) return `${minutes}m`;
  if (days < 1.0) return `${Math.max(1, Math.round(days * 24))}h`;
  if (days < 7.0) return `${Math.max(1, Math.round(days))}d`;
  if (days < 30.0) return `${Math.max(1, Math.round(days / 7))}w`;
  if (days < 365.0) return `${(days / 30).toFixed(1)}mo`;
  return `${(days / 365).toFixed(1)}y`;
}

function buildOutcome(
  card: CardEntity,
  rating: ReviewRating,
  status: CardStatus,
  stepIndex: number,
  difficulty: number,
  stability: number,
  intervalDays: number,
  dueAt: number,
  nowMs: number,
): RecallSchedulingOutcome {
  const preliminary: CardEntity = {
    ...card,
    status,
    difficulty,
    stability,
    previousIntervalDays: card.intervalDays,
    intervalDays,
    learningStepIndex: stepIndex,
    reviewCount: card.reviewCount + 1,
    correctCount: card.correctCount + (rating !== 'AGAIN' ? 1 : 0),
    lapses: card.lapses + (rating === 'AGAIN' && card.reviewCount > 0 ? 1 : 0),
    lastReviewedAt: nowMs,
    dueAt,
    updatedAt: nowMs,
  };
  const updatedCard: CardEntity = {
    ...preliminary,
    cramDifficulty: classifyRecallDifficulty(preliminary),
  };
  return {
    updatedCard,
    intervalDays,
    dueAt,
    nextDueAt: dueAt,
    previewLabel: formatSchedulingInterval(intervalDays),
    isMinuteStep: (status === 'LEARNING' || status === 'RELEARNING') && intervalDays < 1.0,
  };
}

/**
 * Pure FSRS-6 Recall scheduler mirrored 1:1 from Android FsrsScheduler.kt.
 * Preserves learning/relearning minute steps (e.g. 1m, 5m, 10m) and day-based
 * spaced-repetition intervals (1d, 3d, 7d+) strictly from scheduling state.
 */
export function scheduleRecallCard(
  card: CardEntity,
  rating: ReviewRating,
  nowMs = Date.now(),
  settings: RecallSchedulingSettings = DEFAULT_RECALL_SCHEDULING_SETTINGS,
  weights?: readonly number[],
): RecallSchedulingOutcome {
  const w = resolveWeights(weights);
  const elapsedDays =
    card.lastReviewedAt != null ? Math.max(0, (nowMs - card.lastReviewedAt) / DAY_MS) : 0;

  const isNew = card.status === 'NEW' && card.reviewCount === 0;
  const isLearningOrRelearning =
    card.status === 'NEW' || card.status === 'LEARNING' || card.status === 'RELEARNING';

  const steps =
    card.status === 'RELEARNING' ? settings.relearningStepsMinutes : settings.learningStepsMinutes;

  let newDifficulty: number;
  let newStability: number;
  if (isNew || card.stability <= 0) {
    newDifficulty = initDifficulty(rating, w);
    newStability = initStability(rating, w);
  } else if (isLearningOrRelearning) {
    newDifficulty = nextDifficulty(card.difficulty, rating, w);
    newStability = nextShortTermStability(card.stability, rating, w);
  } else {
    const r = forgettingCurve(elapsedDays, card.stability, w);
    newDifficulty = nextDifficulty(card.difficulty, rating, w);
    newStability =
      rating === 'AGAIN'
        ? nextForgetStability(card.difficulty, card.stability, r, w)
        : nextRecallStability(card.difficulty, card.stability, r, rating, w);
  }

  const currentStepIdx = Number.isFinite(card.learningStepIndex) ? card.learningStepIndex : 0;

  if (isLearningOrRelearning && steps.length > 0) {
    if (rating === 'AGAIN') {
      const mins = Math.max(1, steps[0]);
      return buildOutcome(
        card,
        rating,
        card.status === 'NEW' ? 'LEARNING' : card.status,
        0,
        newDifficulty,
        newStability,
        mins / 1440,
        nowMs + mins * MIN_MS,
        nowMs,
      );
    }
    if (rating === 'HARD') {
      const clampedIdx = Math.max(0, Math.min(steps.length - 1, currentStepIdx));
      const currentStep = steps[clampedIdx];
      const mins = Math.max(1, Math.round(currentStep * 1.5));
      return buildOutcome(
        card,
        rating,
        card.status === 'NEW' ? 'LEARNING' : card.status,
        currentStepIdx,
        newDifficulty,
        newStability,
        mins / 1440,
        nowMs + mins * MIN_MS,
        nowMs,
      );
    }
    if (rating === 'GOOD') {
      const nextStepIdx = currentStepIdx + 1;
      if (nextStepIdx < steps.length) {
        const mins = Math.max(1, steps[nextStepIdx]);
        return buildOutcome(
          card,
          rating,
          card.status === 'NEW' ? 'LEARNING' : card.status,
          nextStepIdx,
          newDifficulty,
          newStability,
          mins / 1440,
          nowMs + mins * MIN_MS,
          nowMs,
        );
      }
    }
    // EASY or final GOOD step graduates to REVIEW below
  }

  if (rating === 'AGAIN') {
    const relearnMins = Math.max(1, settings.relearningStepsMinutes[0] ?? 10);
    return buildOutcome(
      card,
      rating,
      'RELEARNING',
      0,
      newDifficulty,
      newStability,
      relearnMins / 1440,
      nowMs + relearnMins * MIN_MS,
      nowMs,
    );
  }

  const goodS =
    isNew || card.stability <= 0
      ? initStability('GOOD', w)
      : isLearningOrRelearning
        ? nextShortTermStability(card.stability, 'GOOD', w)
        : nextRecallStability(
            card.difficulty,
            card.stability,
            forgettingCurve(elapsedDays, card.stability, w),
            'GOOD',
            w,
          );
  const goodBase = nextInterval(goodS, settings, w);

  let scheduledDays: number;
  if (rating === 'HARD') {
    scheduledDays = Math.min(nextInterval(newStability, settings, w), goodBase);
  } else if (rating === 'GOOD') {
    if (isLearningOrRelearning) {
      scheduledDays = goodBase;
    } else {
      const hardRaw = nextInterval(
        nextRecallStability(
          card.difficulty,
          card.stability,
          forgettingCurve(elapsedDays, card.stability, w),
          'HARD',
          w,
        ),
        settings,
        w,
      );
      const hardClamped = Math.min(hardRaw, goodBase);
      scheduledDays = Math.min(settings.maxIntervalDays, Math.max(goodBase, hardClamped + 1));
    }
  } else {
    const easyRaw = nextInterval(newStability, settings, w);
    scheduledDays = Math.min(settings.maxIntervalDays, Math.max(easyRaw, goodBase + 1));
  }

  return buildOutcome(
    card,
    rating,
    'REVIEW',
    0,
    newDifficulty,
    newStability,
    scheduledDays,
    nowMs + scheduledDays * DAY_MS,
    nowMs,
  );
}

export function previewRecallCardRatings(
  card: CardEntity,
  nowMs = Date.now(),
  settings: RecallSchedulingSettings = DEFAULT_RECALL_SCHEDULING_SETTINGS,
  weights?: readonly number[],
): Record<ReviewRating, RecallSchedulingOutcome> {
  return {
    AGAIN: scheduleRecallCard(card, 'AGAIN', nowMs, settings, weights),
    HARD: scheduleRecallCard(card, 'HARD', nowMs, settings, weights),
    GOOD: scheduleRecallCard(card, 'GOOD', nowMs, settings, weights),
    EASY: scheduleRecallCard(card, 'EASY', nowMs, settings, weights),
  };
}
