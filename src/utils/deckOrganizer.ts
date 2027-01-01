import {
  normalizeCategoryLevel,
  type CardEntity,
  type CategoryEntity,
  type DeckEntity,
  type ReviewHistoryEntity,
} from '../types/rush';

export interface DeckWithStats {
  deck: DeckEntity;
  totalCards: number;
  knownCards: number;
  difficultCards: number;
  newCards: number;
  learningCards: number;
  reviewCards: number;
  dueCards: number;
  subdeckCount: number;
  programName: string | null;
  courseName: string | null;
  topicName: string | null;
  categoryName: string | null;
}

export interface YearlyHeatmapStats {
  year: number;
  totalCardsInCollection: number;
  activeStudyDays: number;
  currentStreak: number;
  cardsStudiedInYear: number;
}

export interface HeatmapCellData {
  dateKey: string;
  inSelectedYear: boolean;
  isFuture: boolean;
  count: number;
  level: -2 | -1 | 0 | 1 | 2 | 3 | 4;
}

export interface HeatmapGridData {
  weekCount: number;
  cells: HeatmapCellData[];
  monthLabels: { weekIndex: number; label: string }[];
  indexByDateKey: Map<string, { col: number; row: number }>;
}

export function collectDescendantDeckIds(
  rootDeckId: string,
  allDecks: readonly DeckEntity[],
  options?: { includeArchived?: boolean },
): string[] {
  const includeArchived = options?.includeArchived ?? false;
  const active = allDecks.filter((d) => !d.deletedAt && (includeArchived || !d.isArchived));
  const childrenByParent = new Map<string | null, DeckEntity[]>();
  for (const d of active) {
    const key = d.parentDeckId ?? null;
    const list = childrenByParent.get(key);
    if (list) list.push(d);
    else childrenByParent.set(key, [d]);
  }
  const result: string[] = [];
  const visited = new Set<string>();
  const queue: string[] = [rootDeckId];
  visited.add(rootDeckId);
  while (queue.length > 0) {
    const current = queue.shift()!;
    result.push(current);
    for (const child of childrenByParent.get(current) ?? []) {
      if (!visited.has(child.id)) {
        visited.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return result;
}

export function buildDeckBreadcrumbs(
  deckId: string,
  allDecks: readonly DeckEntity[],
): DeckEntity[] {
  const byId = new Map(allDecks.filter((d) => !d.deletedAt).map((d) => [d.id, d]));
  const path: DeckEntity[] = [];
  const visited = new Set<string>();
  let current = byId.get(deckId);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    path.push(current);
    current = current.parentDeckId ? byId.get(current.parentDeckId) : undefined;
  }
  return path.reverse();
}

export function wouldCreateDeckCycle(
  movingDeckId: string,
  targetParentId: string | null,
  allDecks: readonly DeckEntity[],
): boolean {
  if (!targetParentId) return false;
  if (movingDeckId === targetParentId) return true;
  const descendants = new Set(
    collectDescendantDeckIds(movingDeckId, allDecks, { includeArchived: true }),
  );
  return descendants.has(targetParentId);
}

/**
 * Resolves explicit + ancestor-inferred Program, Course, and Topic IDs for a deck.
 * Guarantees that both explicit v4 fields and legacy `categoryId` chains work together cleanly.
 */
export function resolveDeckCategorizationIds(
  deck: Pick<
    DeckEntity,
    'categoryId' | 'programCategoryId' | 'courseCategoryId' | 'topicCategoryId'
  >,
  categoriesById: ReadonlyMap<string, CategoryEntity>,
): {
  categoryId: string | null;
  programCategoryId: string | null;
  courseCategoryId: string | null;
  topicCategoryId: string | null;
} {
  let programId = deck.programCategoryId && categoriesById.has(deck.programCategoryId)
    ? deck.programCategoryId
    : null;
  let courseId = deck.courseCategoryId && categoriesById.has(deck.courseCategoryId)
    ? deck.courseCategoryId
    : null;
  let topicId = deck.topicCategoryId && categoriesById.has(deck.topicCategoryId)
    ? deck.topicCategoryId
    : null;

  // Walk up from any assigned category ID to infer missing parent tiers cleanly
  const seeds = [topicId, courseId, programId, deck.categoryId].filter(
    (id): id is string => Boolean(id && categoriesById.has(id)),
  );
  for (const startId of seeds) {
    let curId: string | null = startId;
    const visited = new Set<string>();
    while (curId && !visited.has(curId)) {
      visited.add(curId);
      const cat = categoriesById.get(curId);
      if (!cat || cat.deletedAt) break;
      const lvl = normalizeCategoryLevel(cat.level);
      if (lvl === 'PROGRAM' && !programId) programId = cat.id;
      else if (lvl === 'COURSE' && !courseId) courseId = cat.id;
      else if (lvl === 'TOPIC' && !topicId) topicId = cat.id;
      curId = cat.parentCategoryId ?? null;
    }
  }

  const effectiveCategoryId =
    (deck.categoryId && categoriesById.has(deck.categoryId) ? deck.categoryId : null) ??
    topicId ??
    courseId ??
    programId ??
    null;

  return {
    categoryId: effectiveCategoryId,
    programCategoryId: programId,
    courseCategoryId: courseId,
    topicCategoryId: topicId,
  };
}

export function buildDeckCategorizationLabel(
  deck: Pick<
    DeckEntity,
    'categoryId' | 'programCategoryId' | 'courseCategoryId' | 'topicCategoryId'
  >,
  categoriesById: ReadonlyMap<string, CategoryEntity>,
): string | null {
  const resolved = resolveDeckCategorizationIds(deck, categoriesById);
  const rawNames = [
    resolved.programCategoryId ? categoriesById.get(resolved.programCategoryId)?.name?.trim() : undefined,
    resolved.courseCategoryId ? categoriesById.get(resolved.courseCategoryId)?.name?.trim() : undefined,
    resolved.topicCategoryId ? categoriesById.get(resolved.topicCategoryId)?.name?.trim() : undefined,
  ].filter((n): n is string => Boolean(n && n.length > 0));
  const uniqueNames = Array.from(new Set(rawNames));
  if (uniqueNames.length > 0) return uniqueNames.join(' › ');

  if (resolved.categoryId) {
    const chain: string[] = [];
    let cur: string | null = resolved.categoryId;
    const visited = new Set<string>();
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const cat = categoriesById.get(cur);
      if (!cat || cat.deletedAt) break;
      const clean = cat.name.trim();
      if (clean) chain.unshift(clean);
      cur = cat.parentCategoryId ?? null;
    }
    if (chain.length > 0) return chain.join(' › ');
  }
  return null;
}

export function completionPercent(totalCards: number, knownCards: number): number {
  if (totalCards <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((knownCards / totalCards) * 100)));
}

/**
 * Identifies minute-based learning/relearning steps (`intervalDays < 1.0`) strictly from
 * scheduling state rather than display labels. Day-based intervals (`REVIEW` or
 * `intervalDays >= 1.0`) remain strictly excluded from in-session waiting.
 */
export function isMinuteBasedLearningCard(card: Pick<CardEntity, 'status' | 'intervalDays'>): boolean {
  return (
    (card.status === 'LEARNING' || card.status === 'RELEARNING') &&
    card.intervalDays < 1.0
  );
}

export function isPendingMinuteLearningCard(
  card: Pick<CardEntity, 'status' | 'intervalDays' | 'dueAt'>,
  nowMs = Date.now(),
): boolean {
  return isMinuteBasedLearningCard(card) && card.dueAt !== null && card.dueAt > nowMs;
}

/** @deprecated Alias preserved for compatibility; prefer isPendingMinuteLearningCard */
export const isEarlyMinuteLearningCard = isPendingMinuteLearningCard;

export function isCardDueForRecall(
  card: Pick<CardEntity, 'status' | 'dueAt'>,
  nowMs = Date.now(),
): boolean {
  return (
    card.status === 'NEW' ||
    (card.dueAt !== null && card.dueAt <= nowMs)
  );
}

/**
 * Returns true if a card participates in an active Recall session—either immediately
 * due/new OR a pending minute-based learning/relearning step that will auto-continue when due.
 */
export function isCardAvailableForRecall(
  card: Pick<CardEntity, 'status' | 'intervalDays' | 'dueAt'>,
  nowMs = Date.now(),
): boolean {
  return isCardDueForRecall(card, nowMs) || isMinuteBasedLearningCard(card);
}

/**
 * Earliest future dueAt strictly among day-based locked cards (excludes minute-based
 * learning/relearning cards so they never trigger a day-based completion lock).
 */
export function nextDueTimestamp(
  cards: readonly Pick<CardEntity, 'status' | 'intervalDays' | 'dueAt'>[],
  nowMs = Date.now(),
): number | null {
  let min: number | null = null;
  for (const c of cards) {
    if (isMinuteBasedLearningCard(c)) continue;
    if (c.dueAt !== null && c.dueAt > nowMs && (min === null || c.dueAt < min)) {
      min = c.dueAt;
    }
  }
  return min;
}

/**
 * Remaining whole seconds until targetDueAtMs, rounding up while positive so
 * sub-second remainders never flash 0s before the card actually becomes due.
 */
export function remainingSecondsUntil(targetDueAtMs: number, nowMs = Date.now()): number {
  const diffMs = targetDueAtMs - nowMs;
  if (diffMs <= 0) return 0;
  return Math.ceil(diffMs / 1000);
}

export interface RecallSessionStatus<T extends CardEntity = CardEntity> {
  dueMinuteCards: T[];
  upcomingMinuteCards: T[];
  pendingMinuteCount: number;
  nextMinuteDueAtMs: number | null;
  nextDayDueAtMs: number | null;
}

/**
 * Separates pending minute-based learning/relearning cards (intervalDays < 1.0)
 * from strictly locked future day-based cards (REVIEW or intervalDays >= 1.0).
 */
export function computeRecallSessionStatus<T extends CardEntity>(
  cards: readonly T[],
  nowMs = Date.now(),
): RecallSessionStatus<T> {
  const dueMinuteCards: T[] = [];
  const upcomingMinuteCards: T[] = [];
  let nextDayDueAtMs: number | null = null;

  for (const card of cards) {
    if (card.dueAt === null) continue;
    if (isMinuteBasedLearningCard(card)) {
      if (card.dueAt <= nowMs) dueMinuteCards.push(card);
      else upcomingMinuteCards.push(card);
    } else if (card.dueAt > nowMs) {
      if (nextDayDueAtMs === null || card.dueAt < nextDayDueAtMs) {
        nextDayDueAtMs = card.dueAt;
      }
    }
  }

  dueMinuteCards.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0) || a.id.localeCompare(b.id));
  upcomingMinuteCards.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0) || a.id.localeCompare(b.id));

  return {
    dueMinuteCards,
    upcomingMinuteCards,
    pendingMinuteCount: upcomingMinuteCards.length,
    nextMinuteDueAtMs: upcomingMinuteCards[0]?.dueAt ?? null,
    nextDayDueAtMs,
  };
}

/**
 * Collects minute-based learning/relearning cards whose scheduled dueAt is still
 * in the future, ordered chronologically by dueAt, for automatic in-session waiting.
 */
export function collectPendingMinuteCards<T extends CardEntity>(
  cards: readonly T[],
  nowMs = Date.now(),
): T[] {
  const seen = new Set<string>();
  const pending: T[] = [];
  for (const card of cards) {
    if (!isPendingMinuteLearningCard(card, nowMs)) continue;
    if (seen.has(card.id)) continue;
    seen.add(card.id);
    pending.push(card);
  }
  pending.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0) || a.id.localeCompare(b.id));
  return pending;
}

/**
 * Selects all minute-based learning/relearning cards (`intervalDays < 1.0`) not already
 * sitting unreviewed in the active queue, ordered by their scheduled `dueAt` timestamp
 * (tiebreaker `id`) so Recall mode can continue immediately without waiting on short timers.
 */
export function collectContinuousMinuteCards<T extends CardEntity>(
  candidateCards: Iterable<T>,
  queuedUnreviewedCardIds: ReadonlySet<string>,
): T[] {
  const seen = new Set<string>();
  const eligible: T[] = [];
  for (const card of candidateCards) {
    if (!isMinuteBasedLearningCard(card)) continue;
    if (queuedUnreviewedCardIds.has(card.id) || seen.has(card.id)) continue;
    seen.add(card.id);
    eligible.push(card);
  }
  eligible.sort(
    (a, b) =>
      (a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.dueAt ?? Number.MAX_SAFE_INTEGER) ||
      a.id.localeCompare(b.id),
  );
  return eligible;
}

/**
 * Selects minute-based learning/relearning cards that are now due (`dueAt <= nowMs`)
 * and are not already queued unreviewed in the current session, preventing duplicates.
 */
export function collectNewlyDueMinuteCards<T extends CardEntity>(
  pendingMinuteCards: Iterable<T>,
  queuedUnreviewedCardIds: ReadonlySet<string>,
  nowMs = Date.now(),
): T[] {
  const seen = new Set<string>();
  const due: T[] = [];
  for (const card of pendingMinuteCards) {
    if (!isMinuteBasedLearningCard(card)) continue;
    if (card.dueAt === null || card.dueAt > nowMs) continue;
    if (queuedUnreviewedCardIds.has(card.id) || seen.has(card.id)) continue;
    seen.add(card.id);
    due.push(card);
  }
  due.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0) || a.id.localeCompare(b.id));
  return due;
}

/**
 * Builds the Recall study queue:
 * 1. Due cards (`dueAt <= nowMs`) ordered by `dueAt`
 * 2. Minute-based learning/relearning cards (`intervalDays < 1.0`) ordered by `dueAt` so
 *    short minute timers never block continuous studying
 * 3. Fresh `NEW` cards (`status === 'NEW' && dueAt === null`)
 * Day-based and week-based cards (`REVIEW` or `intervalDays >= 1.0` with `dueAt > nowMs`)
 * are strictly excluded until their actual scheduled due timestamp.
 */
export interface RecallQueueOptions {
  reviewOrder?: 'DUE_FIRST' | 'NEW_FIRST' | 'MIXED';
  newCardsPerDay?: number;
  maxReviewsPerDay?: number;
  learnAheadMinutes?: number;
  alreadyNewToday?: number;
  alreadyReviewsToday?: number;
}

export function buildRecallStudyQueue<T extends CardEntity>(
  cards: readonly T[],
  nowMs = Date.now(),
  options?: RecallQueueOptions,
): T[] {
  const learnAheadCutoff =
    options?.learnAheadMinutes !== undefined
      ? nowMs + Math.max(0, options.learnAheadMinutes) * 60_000
      : Number.POSITIVE_INFINITY;
  // S-03: Separate overdue LEARNING/RELEARNING steps (never capped by maxReviewsPerDay)
  // from overdue REVIEW cards (capped by maxReviewsPerDay).
  const dueLearning = cards
    .filter(
      (c) =>
        (c.status === 'LEARNING' || c.status === 'RELEARNING') &&
        c.dueAt !== null &&
        c.dueAt <= nowMs,
    )
    .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0) || a.id.localeCompare(b.id));
  const dueReviews = cards
    .filter((c) => c.status === 'REVIEW' && c.dueAt !== null && c.dueAt <= nowMs)
    .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0) || a.id.localeCompare(b.id));
  const minuteLearning = cards
    .filter(
      (c) =>
        isPendingMinuteLearningCard(c, nowMs) &&
        (c.dueAt ?? Number.POSITIVE_INFINITY) <= learnAheadCutoff,
    )
    .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0) || a.id.localeCompare(b.id));
  const freshAll = cards.filter((c) => c.status === 'NEW');

  const cappedDueReviews =
    options?.maxReviewsPerDay !== undefined
      ? dueReviews.slice(
          0,
          Math.max(0, options.maxReviewsPerDay - (options.alreadyReviewsToday ?? 0)),
        )
      : dueReviews;
  const cappedNew =
    options?.newCardsPerDay !== undefined
      ? freshAll.slice(0, Math.max(0, options.newCardsPerDay - (options.alreadyNewToday ?? 0)))
      : freshAll;

  let ordered: T[];
  if (options?.reviewOrder === 'NEW_FIRST') {
    ordered = [...cappedNew, ...dueLearning, ...minuteLearning, ...cappedDueReviews];
  } else if (options?.reviewOrder === 'MIXED') {
    ordered = [...dueLearning, ...minuteLearning];
    const maxLen = Math.max(cappedDueReviews.length, cappedNew.length);
    for (let i = 0; i < maxLen; i++) {
      if (i < cappedDueReviews.length) ordered.push(cappedDueReviews[i]);
      if (i < cappedNew.length) ordered.push(cappedNew[i]);
    }
  } else {
    ordered = [...dueLearning, ...cappedDueReviews, ...minuteLearning, ...cappedNew];
  }

  const seen = new Set<string>();
  const result: T[] = [];
  for (const card of ordered) {
    if (!seen.has(card.id)) {
      seen.add(card.id);
      result.push(card);
    }
  }
  return result;
}

export function computeHierarchicalDeckStats(
  allDecks: readonly DeckEntity[],
  allCards: readonly CardEntity[],
  allCategories: readonly CategoryEntity[],
  nowMs = Date.now(),
): Map<string, DeckWithStats> {
  const activeDecks = allDecks.filter((d) => !d.deletedAt && !d.isArchived);
  const activeCards = allCards.filter((c) => !c.deletedAt);
  const categoriesById = new Map(
    allCategories.filter((c) => !c.deletedAt).map((c) => [c.id, c]),
  );

  const cardsByDeck = new Map<string, CardEntity[]>();
  for (const card of activeCards) {
    const list = cardsByDeck.get(card.deckId);
    if (list) list.push(card);
    else cardsByDeck.set(card.deckId, [card]);
  }

  const directChildCountByParent = new Map<string, number>();
  for (const d of activeDecks) {
    if (d.parentDeckId) {
      directChildCountByParent.set(
        d.parentDeckId,
        (directChildCountByParent.get(d.parentDeckId) ?? 0) + 1,
      );
    }
  }

  const result = new Map<string, DeckWithStats>();
  for (const deck of activeDecks) {
    const scopeIds = collectDescendantDeckIds(deck.id, activeDecks);
    const seen = new Set<string>();
    const uniqueCards: CardEntity[] = [];
    for (const did of scopeIds) {
      for (const c of cardsByDeck.get(did) ?? []) {
        if (!seen.has(c.id)) {
          seen.add(c.id);
          uniqueCards.push(c);
        }
      }
    }

    let newCards = 0;
    let knownCards = 0;
    let learningCards = 0;
    let dueCards = 0;
    for (const c of uniqueCards) {
      if (c.status === 'NEW') {
        newCards++;
        if (!c.dueAt || c.dueAt <= nowMs) dueCards++;
      } else if (c.status === 'REVIEW') {
        knownCards++;
        if (c.dueAt !== null && c.dueAt <= nowMs) dueCards++;
      } else {
        learningCards++;
        if (c.dueAt !== null && c.dueAt <= nowMs) dueCards++;
      }
    }

    const resolvedIds = resolveDeckCategorizationIds(deck, categoriesById);
    const programName = resolvedIds.programCategoryId
      ? (categoriesById.get(resolvedIds.programCategoryId)?.name ?? null)
      : null;
    const courseName = resolvedIds.courseCategoryId
      ? (categoriesById.get(resolvedIds.courseCategoryId)?.name ?? null)
      : null;
    const topicName = resolvedIds.topicCategoryId
      ? (categoriesById.get(resolvedIds.topicCategoryId)?.name ?? null)
      : null;

    result.set(deck.id, {
      deck,
      totalCards: uniqueCards.length,
      knownCards,
      difficultCards: learningCards,
      newCards,
      learningCards,
      reviewCards: knownCards,
      dueCards,
      subdeckCount: directChildCountByParent.get(deck.id) ?? 0,
      programName,
      courseName,
      topicName,
      categoryName: buildDeckCategorizationLabel(deck, categoriesById),
    });
  }

  return result;
}

export function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseLocalDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function formatDateKeyLabel(dateKey: string): string {
  const d = parseLocalDateKey(dateKey);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

const LOCAL_DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function buildHeatmapCounts(
  reviewHistory: readonly ReviewHistoryEntity[],
): Map<string, number> {
  const counts = new Map<string, number>();
  const seenIds = new Set<string>();
  for (const h of reviewHistory) {
    if (!h || h.deletedAt || (h.reviewType && h.reviewType !== 'SCHEDULED')) continue;
    if (h.id) {
      if (seenIds.has(h.id)) continue;
      seenIds.add(h.id);
    }
    const explicitDate =
      typeof h.reviewedLocalDate === 'string' && LOCAL_DATE_KEY_RE.test(h.reviewedLocalDate)
        ? h.reviewedLocalDate
        : null;
    if (!explicitDate && !Number.isFinite(h.reviewedAt)) continue;
    const key = explicitDate ?? formatLocalDateKey(new Date(h.reviewedAt));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function computeYearlyHeatmapStats(
  dailyCounts: ReadonlyMap<string, number>,
  selectedYear: number,
  totalCardsInCollection: number,
  today = new Date(),
): YearlyHeatmapStats {
  const yearPrefix = `${selectedYear}-`;
  let activeStudyDays = 0;
  let cardsStudiedInYear = 0;
  for (const [dateKey, count] of dailyCounts.entries()) {
    if (dateKey.startsWith(yearPrefix) && count > 0) {
      activeStudyDays++;
      cardsStudiedInYear += count;
    }
  }

  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12, 0, 0, 0);
  const todayKey = formatLocalDateKey(todayMidnight);
  let cursor = new Date(todayMidnight);
  if ((dailyCounts.get(todayKey) ?? 0) <= 0) {
    cursor.setDate(cursor.getDate() - 1);
  }
  let currentStreak = 0;
  while ((dailyCounts.get(formatLocalDateKey(cursor)) ?? 0) > 0) {
    currentStreak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  return {
    year: selectedYear,
    totalCardsInCollection,
    activeStudyDays,
    currentStreak,
    cardsStudiedInYear,
  };
}

export function buildYearHeatmapGrid(
  dailyCounts: ReadonlyMap<string, number>,
  selectedYear: number,
  today = new Date(),
): HeatmapGridData {
  const todayKey = formatLocalDateKey(today);
  const jan1 = new Date(selectedYear, 0, 1, 12, 0, 0, 0);
  const dec31 = new Date(selectedYear, 11, 31, 12, 0, 0, 0);

  // Align Monday = 0 .. Sunday = 6
  const jan1Dow = (jan1.getDay() + 6) % 7;
  const gridStartMonday = new Date(jan1);
  gridStartMonday.setDate(jan1.getDate() - jan1Dow);

  const dec31Dow = (dec31.getDay() + 6) % 7;
  const gridEndSunday = new Date(dec31);
  gridEndSunday.setDate(dec31.getDate() + (6 - dec31Dow));

  const cells: HeatmapCellData[] = [];
  const monthLabels: { weekIndex: number; label: string }[] = [];
  const indexByDateKey = new Map<string, { col: number; row: number }>();

  let lastMonth = -1;
  let weekIndex = 0;
  const weekMonday = new Date(gridStartMonday);

  while (weekMonday.getTime() <= gridEndSunday.getTime()) {
    const weekSunday = new Date(weekMonday);
    weekSunday.setDate(weekMonday.getDate() + 6);
    const labelDate =
      weekMonday.getFullYear() === selectedYear
        ? weekMonday
        : weekSunday.getFullYear() === selectedYear
          ? weekSunday
          : null;

    if (labelDate && labelDate.getMonth() !== lastMonth) {
      lastMonth = labelDate.getMonth();
      monthLabels.push({
        weekIndex,
        label: labelDate.toLocaleDateString(undefined, { month: 'short' }),
      });
    }

    for (let d = 0; d < 7; d++) {
      const cellDate = new Date(weekMonday);
      cellDate.setDate(weekMonday.getDate() + d);
      const dateKey = formatLocalDateKey(cellDate);
      const inSelectedYear = cellDate.getFullYear() === selectedYear;
      const isFuture = dateKey > todayKey;
      const count = !inSelectedYear || isFuture ? 0 : (dailyCounts.get(dateKey) ?? 0);
      const level: HeatmapCellData['level'] = !inSelectedYear
        ? -2
        : isFuture
          ? -1
          : count === 0
            ? 0
            : count <= 4
              ? 1
              : count <= 14
                ? 2
                : count <= 29
                  ? 3
                  : 4;

      cells.push({
        dateKey,
        inSelectedYear,
        isFuture,
        count,
        level,
      });
      if (inSelectedYear) {
        indexByDateKey.set(dateKey, { col: weekIndex, row: d });
      }
    }

    weekMonday.setDate(weekMonday.getDate() + 7);
    weekIndex++;
  }

  return {
    weekCount: weekIndex,
    cells,
    monthLabels,
    indexByDateKey,
  };
}
