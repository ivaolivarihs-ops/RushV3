import type { CardEntity, CardStatus, CramDifficulty, FsrsParameterSetEntity, FsrsUserSettings, RecallReviewOrder, ReviewHistoryEntity, ReviewRating } from '../types/rush';

export interface RecallSchedulingSettings {
  fsrsEnabled: boolean;
  desiredRetention: number;
  learningStepsMinutes: readonly number[];
  relearningStepsMinutes: readonly number[];
  maxIntervalDays: number;
  enableFuzz?: boolean;
  reviewOrder?: RecallReviewOrder;
  newCardsPerDay?: number;
  maxReviewsPerDay?: number;
  learnAheadMinutes?: number;
}

export const SM2_FALLBACK_SCHEDULER_VERSION = 'SM-2-fallback';
export const SM2_FALLBACK_PARAMETER_SET_ID = 'sm2_fallback_v1';

export const DEFAULT_RECALL_SCHEDULING_SETTINGS: FsrsUserSettings = {
  fsrsEnabled: true,
  desiredRetention: 0.9,
  learningStepsMinutes: [1, 10],
  relearningStepsMinutes: [10],
  maxIntervalDays: 36500,
  enableFuzz: false,
  reviewOrder: 'DUE_FIRST',
  newCardsPerDay: 20,
  maxReviewsPerDay: 200,
  learnAheadMinutes: 20,
};

export function sanitizeRecallSchedulingSettings(
  raw?: Partial<RecallSchedulingSettings> | null,
): FsrsUserSettings {
  const cleanLearning = (raw?.learningStepsMinutes ?? [])
    .map((v) => Math.max(1, Math.min(1440, Math.round(Number(v)))))
    .filter((v) => Number.isFinite(v) && v >= 1);
  const cleanRelearning = (raw?.relearningStepsMinutes ?? [])
    .map((v) => Math.max(1, Math.min(1440, Math.round(Number(v)))))
    .filter((v) => Number.isFinite(v) && v >= 1);
  const rawOrder = raw?.reviewOrder;
  const reviewOrder: RecallReviewOrder =
    rawOrder === 'NEW_FIRST' || rawOrder === 'MIXED' || rawOrder === 'DUE_FIRST'
      ? rawOrder
      : DEFAULT_RECALL_SCHEDULING_SETTINGS.reviewOrder;
  const rawRetention = Number(raw?.desiredRetention);
  const desiredRetention = Number.isFinite(rawRetention)
    ? Math.max(0.7, Math.min(0.99, Math.round(rawRetention * 100) / 100))
    : DEFAULT_RECALL_SCHEDULING_SETTINGS.desiredRetention;
  const clampInt = (val: unknown, fallback: number, min: number, max: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
  };
  return {
    fsrsEnabled: typeof raw?.fsrsEnabled === 'boolean' ? raw.fsrsEnabled : true,
    desiredRetention,
    learningStepsMinutes:
      cleanLearning.length > 0 ? cleanLearning : [...DEFAULT_RECALL_SCHEDULING_SETTINGS.learningStepsMinutes],
    relearningStepsMinutes:
      cleanRelearning.length > 0 ? cleanRelearning : [...DEFAULT_RECALL_SCHEDULING_SETTINGS.relearningStepsMinutes],
    maxIntervalDays: clampInt(raw?.maxIntervalDays, 36500, 1, 36500),
    enableFuzz: Boolean(raw?.enableFuzz ?? false),
    reviewOrder,
    newCardsPerDay: clampInt(raw?.newCardsPerDay, 20, 0, 9999),
    maxReviewsPerDay: clampInt(raw?.maxReviewsPerDay, 200, 0, 9999),
    learnAheadMinutes: clampInt(raw?.learnAheadMinutes, 20, 0, 120),
  };
}

export function computeTodayScheduledStudyCounts(
  history: readonly ReviewHistoryEntity[],
  scopeDeckIds: ReadonlySet<string>,
  nowMs = Date.now(),
): { newDoneToday: number; reviewsDoneToday: number } {
  const startOfDay = new Date(nowMs);
  startOfDay.setHours(0, 0, 0, 0);
  const startOfDayMs = startOfDay.getTime();
  const earliestByCard = new Map<string, number>();
  for (const h of history) {
    if (h.deletedAt || h.reviewType !== 'SCHEDULED' || !scopeDeckIds.has(h.deckId)) continue;
    const prev = earliestByCard.get(h.cardId);
    if (prev === undefined || h.reviewedAt < prev) earliestByCard.set(h.cardId, h.reviewedAt);
  }
  const newToday = new Set<string>();
  const reviewsToday = new Set<string>();
  for (const h of history) {
    if (h.deletedAt || h.reviewType !== 'SCHEDULED' || !scopeDeckIds.has(h.deckId)) continue;
    if (h.reviewedAt < startOfDayMs) continue;
    const firstAt = earliestByCard.get(h.cardId) ?? h.reviewedAt;
    if (firstAt >= startOfDayMs) newToday.add(h.cardId);
    else reviewsToday.add(h.cardId);
  }
  return { newDoneToday: newToday.size, reviewsDoneToday: reviewsToday.size };
}

/**
 * Safely resolves effective 21-parameter FSRS-6 weights matching Android
 * RushRepository.getEffectiveActiveFsrsWeights(): only applies an active DEFAULT-source
 * 21-parameter set with finite values, never applying PERSONALIZED sets globally.
 */
export function resolveEffectiveFsrsWeights(
  parameterSets?: readonly FsrsParameterSetEntity[],
): { weights: readonly number[]; activeSet: FsrsParameterSetEntity | null; usedDefaultWeights: boolean } {
  const active = parameterSets?.find((s) => s.isActive);
  const canUse =
    active != null &&
    active.source === 'DEFAULT' &&
    Array.isArray(active.parameters) &&
    active.parameters.length === W.length &&
    active.parameters.every((v) => typeof v === 'number' && Number.isFinite(v));
  if (canUse && active) {
    const isBuiltIn = active.parameters.every((v, idx) => v === W[idx]);
    return { weights: active.parameters, activeSet: active, usedDefaultWeights: isBuiltIn };
  }
  return { weights: W, activeSet: null, usedDefaultWeights: true };
}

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

function constrainDifficulty(d: number): number {
  return Math.max(1.0, Math.min(10.0, d));
}

function resolveWeights(candidate?: readonly number[]): readonly number[] {
  if (candidate && candidate.length === W.length && candidate.every((n) => Number.isFinite(n))) {
    return candidate;
  }
  return W;
}

export function forgettingCurve(
  elapsedDays: number,
  stability: number,
  weights?: readonly number[],
): number {
  if (stability <= 0) return 0.9;
  const w = resolveWeights(weights);
  const decay = -w[20];
  const factor = Math.pow(0.9, 1.0 / decay) - 1.0;
  return Math.pow(1.0 + (factor * Math.max(0, elapsedDays)) / stability, decay);
}

export function deterministicFuzzFactor(cardId: string, reviewCount: number): number {
  // 32-bit FNV-1a deterministic hash over UTF-16 code units matching Android FsrsScheduler.deterministicFuzzFactor
  let h = 0x811c9dc5;
  const key = `${cardId}:${reviewCount}`;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0) % 1_000_000) / 1_000_000;
}

/**
 * Deterministic interval fuzzing adapted from FSRS-6 reference logic.
 */
export function applyFuzz(
  interval: number,
  fuzzFactor: number,
  enableFuzz: boolean,
  isReviewCard: boolean,
  scheduledDays = 0,
): number {
  if (!enableFuzz || interval < 2.5) return interval;
  const ivl = Math.round(interval);
  let minIvl = Math.max(2, Math.round(ivl * 0.95 - 1));
  const maxIvl = Math.max(minIvl, Math.round(ivl * 1.05 + 1));
  if (isReviewCard && ivl > scheduledDays) {
    minIvl = Math.max(minIvl, scheduledDays + 1);
  }
  const clampedMax = Math.max(minIvl, maxIvl);
  const f = Math.max(0, Math.min(0.999999, fuzzFactor));
  return Math.floor(f * (clampedMax - minIvl + 1) + minIvl);
}

function nextInterval(
  stability: number,
  settings: RecallSchedulingSettings,
  w: readonly number[],
  isReviewCard = false,
  scheduledDays = 0,
  fuzzFactor?: number,
): number {
  const r = Math.max(0.7, Math.min(0.99, settings.desiredRetention));
  const decay = -w[20];
  const factor = Math.pow(0.9, 1.0 / decay) - 1.0;
  const raw = (stability / factor) * (Math.pow(r, 1.0 / decay) - 1.0);
  const fuzzed =
    settings.enableFuzz && fuzzFactor !== undefined
      ? applyFuzz(raw, fuzzFactor, true, isReviewCard, scheduledDays)
      : raw;
  return Math.max(1, Math.min(settings.maxIntervalDays, Math.round(fuzzed)));
}

function initDifficulty(rating: ReviewRating, w: readonly number[]): number {
  return constrainDifficulty(w[4] - Math.exp(w[5] * (ratingCode(rating) - 1)) + 1.0);
}

function initStability(rating: ReviewRating, w: readonly number[]): number {
  return Math.max(w[ratingCode(rating) - 1], 0.1);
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
  return Math.max(0.1, s * sinc);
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
  return Math.max(0.1, s * factor);
}

function fallbackSm2Interval(currentDays: number, rating: ReviewRating): number {
  const base = Math.max(1.0, currentDays);
  switch (rating) {
    case 'AGAIN':
      return 1.0;
    case 'HARD':
      return base * 1.2;
    case 'GOOD':
      return base * 2.5;
    case 'EASY':
      return base * 3.2;
  }
}

function nextForgetStability(d: number, s: number, r: number, w: readonly number[]): number {
  const sMin = s / Math.exp(w[17] * w[18]);
  const next =
    w[11] *
    Math.pow(d, -w[12]) *
    (Math.pow(s + 1.0, w[13]) - 1.0) *
    Math.exp((1.0 - r) * w[14]);
  return Math.max(0.1, Math.min(next, sMin));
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
  const frozenContentUpdatedAt =
    card.contentUpdatedAt && card.contentUpdatedAt > 0
      ? card.contentUpdatedAt
      : card.updatedAt && card.updatedAt > 0
        ? card.updatedAt
        : card.createdAt;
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
    lapses: card.lapses + (rating === 'AGAIN' && card.status === 'REVIEW' ? 1 : 0),
    lastReviewedAt: nowMs,
    dueAt,
    contentUpdatedAt: frozenContentUpdatedAt,
    updatedAt: nowMs,
    fsrsStateUpdatedAt: nowMs,
  };
  // S-02: Preserve explicit user-assigned Cram difficulty tags (EASY/MODERATE/DIFFICULT);
  // only auto-classify cards that are still unassigned ('NONE').
  const updatedCard: CardEntity = {
    ...preliminary,
    cramDifficulty:
      card.cramDifficulty === 'NONE' ? classifyRecallDifficulty(preliminary) : card.cramDifficulty,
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
    card.lastReviewedAt != null
      ? Math.max(0, (nowMs - card.lastReviewedAt) / DAY_MS)
      : card.status === 'REVIEW' && card.intervalDays > 0
        ? card.intervalDays
        : 0;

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

  // Standard Anki FSRS convention: NEW cards begin at step 0, so GOOD advances to
  // currentStepIdx + 1; with a single step (e.g. [10]), AGAIN schedules 10m, HARD 15m,
  // and GOOD graduates directly to REVIEW.
  const currentStepIdx = Number.isFinite(card.learningStepIndex)
    ? Math.max(0, Math.floor(card.learningStepIndex))
    : 0;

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
      const mins =
        clampedIdx === 0 && steps.length >= 2
          ? Math.max(1, Math.round((steps[0] + steps[1]) / 2))
          : Math.max(1, Math.round(steps[clampedIdx] * 1.5));
      return buildOutcome(
        card,
        rating,
        card.status === 'NEW' ? 'LEARNING' : card.status,
        clampedIdx,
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

  let scheduledDays: number;
  if (settings.fsrsEnabled) {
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
    const isReviewCard = card.status === 'REVIEW';
    const prevIntervalInt = Math.max(0, Math.round(card.intervalDays));
    const fuzzFactor = settings.enableFuzz
      ? deterministicFuzzFactor(card.id, card.reviewCount)
      : undefined;
    const goodBase = nextInterval(goodS, settings, w, isReviewCard, prevIntervalInt, fuzzFactor);
    let goodFinal = goodBase;
    if (!isLearningOrRelearning) {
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
        isReviewCard,
        prevIntervalInt,
        fuzzFactor,
      );
      const hardClamped = Math.min(hardRaw, goodBase);
      goodFinal = Math.min(settings.maxIntervalDays, Math.max(goodBase, hardClamped + 1));
    }
    if (rating === 'HARD') {
      scheduledDays = Math.min(
        nextInterval(newStability, settings, w, isReviewCard, prevIntervalInt, fuzzFactor),
        goodBase,
      );
    } else if (rating === 'GOOD') {
      scheduledDays = goodFinal;
    } else {
      const easyRaw = nextInterval(
        newStability,
        settings,
        w,
        isReviewCard,
        prevIntervalInt,
        fuzzFactor,
      );
      scheduledDays = Math.min(settings.maxIntervalDays, Math.max(easyRaw, goodFinal + 1));
    }
  } else {
    scheduledDays = Math.max(
      1,
      Math.min(settings.maxIntervalDays, Math.round(fallbackSm2Interval(card.intervalDays, rating))),
    );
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
