import {
  HIERARCHY_LEVEL_LABELS,
  normalizeCategoryLevel,
  type CardEntity,
  type CategoryEntity,
  type DeckCategorizationRecord,
  type DeckEntity,
  type HierarchicalCategorizationMetadata,
  type HierarchyLevel,
  type HierarchyNodeRef,
  type ReviewHistoryEntity,
  type ReviewRating,
  type RushCollection,
} from '../types/rush';
import { collectDescendantDeckIds } from './deckOrganizer';
import { formatHierarchyPath, reconcileCategorizationMetadata } from './hierarchyCategorizer';
import { forgettingCurve } from './recallScheduler';

export const MIN_REVIEWS_FOR_PERFORMANCE = 3;
export const HIERARCHY_PROGRAM_BATCH_SIZE = 5;
export const HIERARCHY_BATCH_SIZE = 10;

export type DeckMasteryCategoryTab = 'COURSES' | 'TOPICS';

export type DeckMasterySortMode =
  | 'MOST_REVIEWED'
  | 'LEAST_REVIEWED'
  | 'HIGHEST_MASTERY'
  | 'LOWEST_MASTERY'
  | 'HIGHEST_ACCURACY'
  | 'LOWEST_ACCURACY'
  | 'MOST_IMPROVED'
  | 'LEAST_IMPROVED';

export const DECK_MASTERY_SORT_OPTIONS: ReadonlyArray<{
  mode: DeckMasterySortMode;
  label: string;
  shortLabel: string;
  metricGroup: 'REVIEWS' | 'MASTERY' | 'ACCURACY' | 'IMPROVEMENT';
  direction: 'DESC' | 'ASC';
}> = [
  { mode: 'MOST_REVIEWED', label: 'Most reviewed', shortLabel: 'Most reviewed', metricGroup: 'REVIEWS', direction: 'DESC' },
  { mode: 'LEAST_REVIEWED', label: 'Least reviewed', shortLabel: 'Least reviewed', metricGroup: 'REVIEWS', direction: 'ASC' },
  { mode: 'HIGHEST_MASTERY', label: 'Highest mastery', shortLabel: 'Highest mastery', metricGroup: 'MASTERY', direction: 'DESC' },
  { mode: 'LOWEST_MASTERY', label: 'Lowest mastery', shortLabel: 'Lowest mastery', metricGroup: 'MASTERY', direction: 'ASC' },
  { mode: 'HIGHEST_ACCURACY', label: 'Highest accuracy', shortLabel: 'Highest accuracy', metricGroup: 'ACCURACY', direction: 'DESC' },
  { mode: 'LOWEST_ACCURACY', label: 'Lowest accuracy', shortLabel: 'Lowest accuracy', metricGroup: 'ACCURACY', direction: 'ASC' },
  { mode: 'MOST_IMPROVED', label: 'Most improved', shortLabel: 'Most improved', metricGroup: 'IMPROVEMENT', direction: 'DESC' },
  { mode: 'LEAST_IMPROVED', label: 'Least improved', shortLabel: 'Least improved', metricGroup: 'IMPROVEMENT', direction: 'ASC' },
];

export type StrengthClassification =
  | 'STRENGTH'
  | 'IMPROVING'
  | 'NEEDS_REVIEW'
  | 'INSUFFICIENT_DATA';

export interface ScopeAnalyticsMetrics {
  totalCards: number;
  studiedCards: number;
  learnedCards: number;
  learningCards: number;
  newCards: number;
  difficultCards: number;
  dueCards: number;
  totalReviews: number;
  recentReviews7d: number;
  reviewProgressPercent: number;
  masteryPercent: number;
  accuracyPercent: number | null;
  retentionPercent: number | null;
  coveragePercent: number;
  improvementDeltaPercent: number | null;
  averageDifficulty: number | null;
  averageStabilityDays: number | null;
  strengthStatus: StrengthClassification;
  lastStudiedAt: number | null;
}

export interface DeckMasteryOverviewItem {
  id: string;
  deckId: string | null;
  deckIds: string[];
  title: string;
  subtitle: string;
  categoryTab: DeckMasteryCategoryTab;
  hierarchyLevel: HierarchyLevel;
  hierarchyLevelLabel: string;
  subdeckCount: number;
  metrics: ScopeAnalyticsMetrics;
  record: DeckCategorizationRecord | null;
}

export interface HierarchyAnalyticsNode {
  id: string;
  label: string;
  level: HierarchyLevel;
  levelLabel: string;
  deckId: string | null;
  categoryId: string | null;
  isPinned: boolean;
  deckIds: string[];
  metrics: ScopeAnalyticsMetrics;
  children: HierarchyAnalyticsNode[];
  childCount: number;
  path: Array<{ id: string; label: string; level: HierarchyLevel }>;
}

export interface LazyHierarchyEntry {
  id: string;
  label: string;
  level: HierarchyLevel;
  deckId: string | null;
  categoryId: string | null;
  isPinned: boolean;
  deckIds: string[];
  childIds: string[];
  totalCardsHint: number;
  path: Array<{ id: string; label: string; level: HierarchyLevel }>;
}

export interface LazyHierarchyIndex {
  entriesById: Map<string, LazyHierarchyEntry>;
  rootIds: string[];
  cardsByDeck: Map<string, CardEntity[]>;
  reviewHistoryByDeck: Map<string, ReviewHistoryEntity[]>;
  nowMs: number;
}

export interface HierarchyChildrenBatch {
  items: HierarchyAnalyticsNode[];
  totalCount: number;
  hasMore: boolean;
}

export interface ReviewRecommendationItem {
  deckId: string;
  /** Exact subtopic title stored in the database — never includes parent paths or category hierarchies. */
  subtopicTitle: string;
  priorityScore: number;
  reason: string;
  dueCount: number;
  overdueCount: number;
  repeatedMistakeCount: number;
  failedAttempts: number;
  totalReviews: number;
  accuracyPercent: number;
  avgFsrsDifficulty: number;
  totalCards: number;
  learnedCount: number;
  difficultCount: number;
  learnedPercent: number;
  difficultPercent: number;
}

export interface DailyRecommendationCacheState {
  /** Local calendar date key (YYYY-MM-DD) when recommendations were last calculated. */
  dateKey: string;
  /** Ordered list of subtopic deck IDs chosen for dateKey. */
  recommendedDeckIds: string[];
  /** Rolling history of previously recommended subtopic IDs keyed by YYYY-MM-DD (pruned to 7 days). */
  historyByDate: Record<string, string[]>;
}

export interface CourseAttentionItem {
  id: string;
  nodeId: string | null;
  deckId: string | null;
  courseTitle: string;
  programTitle: string | null;
  totalCards: number;
  learnedCards: number;
  learnedPercent: number;
  masteryPercent: number;
  accuracyPercent: number;
  totalReviews: number;
  failedAttempts: number;
  difficultCards: number;
  improvementDeltaPercent: number | null;
  severityScore: number;
  reason: string;
}

export interface MajorTopicAttentionItem {
  id: string;
  nodeId: string | null;
  deckId: string | null;
  majorTopicTitle: string;
  courseTitle: string | null;
  totalCards: number;
  learnedCards: number;
  learnedPercent: number;
  masteryPercent: number;
  accuracyPercent: number;
  totalReviews: number;
  failedAttempts: number;
  repeatedMistakeCards: number;
  difficultCards: number;
  improvementDeltaPercent: number | null;
  severityScore: number;
  reason: string;
}

export interface CollectionAnalyticsReport {
  overall: ScopeAnalyticsMetrics;
  coursesOverview: DeckMasteryOverviewItem[];
  topicsOverview: DeckMasteryOverviewItem[];
  hierarchyRoots: HierarchyAnalyticsNode[];
  programRootsHighest: HierarchyAnalyticsNode[];
  programRootsLowest: HierarchyAnalyticsNode[];
  hierarchyIndex: LazyHierarchyIndex;
  nodeIndex: Map<string, HierarchyAnalyticsNode>;
  strengths: DeckMasteryOverviewItem[];
  weaknesses: DeckMasteryOverviewItem[];
  recommendations: ReviewRecommendationItem[];
  dailyRecommendationState: DailyRecommendationCacheState;
  coursesNeedingAttention: CourseAttentionItem[];
  majorTopicsNeedingAttention: MajorTopicAttentionItem[];
  categorizationMetadata: HierarchicalCategorizationMetadata;
}

const DAY_MS = 86_400_000;

function ratingQualityScore(rating: ReviewRating): number {
  switch (rating) {
    case 'AGAIN':
      return 0;
    case 'HARD':
      return 0.55;
    case 'GOOD':
      return 0.85;
    case 'EASY':
      return 1;
  }
}

/**
 * Computes individual card mastery (0..1) grounded strictly in FSRS stability,
 * recall accuracy, status, and lapse history — never raw review volume.
 */
export function computeCardMasteryScore(card: CardEntity): number {
  if (card.status === 'NEW' && card.reviewCount === 0 && card.cramReviewCount === 0) {
    return 0;
  }

  const stability = Math.max(0, Number.isFinite(card.stability) ? card.stability : 0);
  // Logarithmic maturity curve: stability=1d -> 0.20, 7d -> 0.60, 14d -> 0.79, 30d+ -> 1.0
  const stabilityScore = Math.min(1, Math.log1p(stability) / Math.log1p(30));

  const accuracyScore =
    card.reviewCount > 0
      ? Math.max(0, Math.min(1, card.correctCount / card.reviewCount))
      : card.cramDifficulty === 'EASY'
        ? 0.75
        : card.cramDifficulty === 'MODERATE'
          ? 0.5
          : 0.35;

  const lapseFactor = Math.max(0.25, 1 - Math.min(0.65, Math.max(0, card.lapses) * 0.14));

  const statusCap =
    card.status === 'REVIEW'
      ? 1.0
      : card.status === 'LEARNING'
        ? 0.55
        : card.status === 'RELEARNING'
          ? 0.45
          : 0.25;

  const raw = (0.58 * stabilityScore + 0.42 * accuracyScore) * lapseFactor;
  return Math.max(0, Math.min(statusCap, raw));
}

/**
 * Computes FSRS-6 power-law retrievability using the shared FSRS-6 scheduler curve
 * (decay = -w[20], factor = 0.9^(1/decay) - 1) for a reviewed card with positive stability.
 */
export function computeCardRetrievability(card: CardEntity, nowMs: number): number | null {
  if (card.stability <= 0 || card.lastReviewedAt === null) return null;
  const elapsedDays = Math.max(0, (nowMs - card.lastReviewedAt) / DAY_MS);
  const retrievability = forgettingCurve(elapsedDays, card.stability);
  return Math.max(0, Math.min(1, retrievability));
}

/**
 * Computes real, deduplicated analytics metrics for any set of cards and review history.
 */
export function computeScopeMetrics(params: {
  cards: readonly CardEntity[];
  reviewHistory: readonly ReviewHistoryEntity[];
  nowMs?: number;
}): ScopeAnalyticsMetrics {
  const { cards, reviewHistory, nowMs = Date.now() } = params;

  // Deduplicate cards by ID
  const uniqueCardsMap = new Map<string, CardEntity>();
  for (const c of cards) {
    if (!c.deletedAt && !uniqueCardsMap.has(c.id)) {
      uniqueCardsMap.set(c.id, c);
    }
  }
  const uniqueCards = Array.from(uniqueCardsMap.values());
  const cardIdSet = new Set(uniqueCardsMap.keys());

  // Deduplicate by ID, exclude soft-deleted tombstones and non-destructive CRAM practice, then sort chronologically
  const seenHistoryIds = new Set<string>();
  const scopedHistory: ReviewHistoryEntity[] = [];
  for (const h of reviewHistory) {
    if (
      !h ||
      h.deletedAt ||
      (h.reviewType && h.reviewType !== 'SCHEDULED') ||
      !cardIdSet.has(h.cardId) ||
      !Number.isFinite(h.reviewedAt)
    ) {
      continue;
    }
    if (h.id) {
      if (seenHistoryIds.has(h.id)) continue;
      seenHistoryIds.add(h.id);
    }
    scopedHistory.push(h);
  }
  scopedHistory.sort((a, b) => a.reviewedAt - b.reviewedAt);

  const historyCountByCard = new Map<string, number>();
  for (const h of scopedHistory) {
    historyCountByCard.set(h.cardId, (historyCountByCard.get(h.cardId) ?? 0) + 1);
  }

  let studiedCards = 0;
  let learnedCards = 0;
  let learningCards = 0;
  let newCards = 0;
  let difficultCards = 0;
  let dueCards = 0;
  let masterySum = 0;
  let retrievabilitySum = 0;
  let retrievabilityCount = 0;
  let difficultySum = 0;
  let difficultyCount = 0;
  let stabilitySum = 0;
  let stabilityCount = 0;
  let totalReviews = 0;
  let fallbackPassed = 0;
  let fallbackTotal = 0;
  let lastStudiedAt: number | null = null;

  for (const card of uniqueCards) {
    const histCount = historyCountByCard.get(card.id) ?? 0;
    const cardTotalReviews = Math.max(histCount, card.reviewCount);
    totalReviews += cardTotalReviews;

    if (histCount === 0 && card.reviewCount > 0) {
      fallbackTotal += card.reviewCount;
      fallbackPassed += Math.min(card.reviewCount, card.correctCount);
    }

    const isStudied = cardTotalReviews > 0 || card.cramReviewCount > 0 || card.status !== 'NEW';
    if (isStudied) {
      studiedCards++;
      difficultySum += card.difficulty;
      difficultyCount++;
    }

    if (card.status === 'NEW') {
      newCards++;
      if (card.dueAt === null || card.dueAt <= nowMs) dueCards++;
    } else if (card.status === 'REVIEW') {
      learnedCards++;
      if (card.dueAt !== null && card.dueAt <= nowMs) dueCards++;
    } else {
      learningCards++;
      if (card.dueAt !== null && card.dueAt <= nowMs) dueCards++;
    }

    if (
      card.status === 'RELEARNING' ||
      (card.status === 'LEARNING' && card.lapses > 0) ||
      (isStudied && card.difficulty >= 7.0)
    ) {
      difficultCards++;
    }

    masterySum += computeCardMasteryScore(card);

    const r = computeCardRetrievability(card, nowMs);
    if (r !== null) {
      retrievabilitySum += r;
      retrievabilityCount++;
    }
    if (card.stability > 0) {
      stabilitySum += card.stability;
      stabilityCount++;
    }

    const cardLast = Math.max(card.lastReviewedAt ?? 0, card.lastCramStudiedAt ?? 0);
    if (cardLast > 0 && (lastStudiedAt === null || cardLast > lastStudiedAt)) {
      lastStudiedAt = cardLast;
    }
  }

  for (const h of scopedHistory) {
    if (lastStudiedAt === null || h.reviewedAt > lastStudiedAt) {
      lastStudiedAt = h.reviewedAt;
    }
  }

  const totalCards = uniqueCards.length;
  const coveragePercent = totalCards > 0 ? Math.round((studiedCards / totalCards) * 100) : 0;
  const reviewProgressPercent =
    totalCards > 0
      ? Math.max(
          0,
          Math.min(100, Math.round(((learnedCards + learningCards * 0.4) / totalCards) * 100)),
        )
      : 0;
  const masteryPercent = totalCards > 0 ? Math.round((masterySum / totalCards) * 100) : 0;

  // Accuracy from actual graded reviews (history + fallback for cards without history rows)
  const historyPassed = scopedHistory.filter((h) => h.rating !== 'AGAIN').length;
  const gradedTotal = scopedHistory.length + fallbackTotal;
  const gradedPassed = historyPassed + fallbackPassed;
  const accuracyPercent =
    gradedTotal > 0 ? Math.round((gradedPassed / gradedTotal) * 100) : null;

  // Retention: FSRS retrievability blended with review-stage recall rate
  const reviewStageHistory = scopedHistory.filter((h) => h.previousIntervalDays >= 1);
  const reviewStagePassRate =
    reviewStageHistory.length > 0
      ? reviewStageHistory.filter((h) => h.rating !== 'AGAIN').length / reviewStageHistory.length
      : null;
  const avgRetrievability =
    retrievabilityCount > 0 ? retrievabilitySum / retrievabilityCount : null;

  let retentionPercent: number | null = null;
  if (avgRetrievability !== null && reviewStagePassRate !== null) {
    retentionPercent = Math.round((0.6 * avgRetrievability + 0.4 * reviewStagePassRate) * 100);
  } else if (avgRetrievability !== null) {
    retentionPercent = Math.round(avgRetrievability * 100);
  } else if (reviewStagePassRate !== null) {
    retentionPercent = Math.round(reviewStagePassRate * 100);
  }

  // Improvement over time: compare chronological earlier half vs recent half of review history
  let improvementDeltaPercent: number | null = null;
  if (scopedHistory.length >= 2) {
    const mid = Math.floor(scopedHistory.length / 2);
    const earlier = scopedHistory.slice(0, mid);
    const recent = scopedHistory.slice(mid);

    const earlierAcc =
      (earlier.filter((h) => h.rating !== 'AGAIN').length / earlier.length) * 100;
    const recentAcc = (recent.filter((h) => h.rating !== 'AGAIN').length / recent.length) * 100;
    const accDelta = recentAcc - earlierAcc;

    const earlierQual =
      (earlier.reduce((sum, h) => sum + ratingQualityScore(h.rating), 0) / earlier.length) * 100;
    const recentQual =
      (recent.reduce((sum, h) => sum + ratingQualityScore(h.rating), 0) / recent.length) * 100;
    const qualDelta = recentQual - earlierQual;

    // Blend accuracy shift (primary) with rating quality progression (captures HARD -> GOOD/EASY growth)
    improvementDeltaPercent = Math.round(accDelta * 0.7 + qualDelta * 0.3);
  }

  const sevenDaysAgo = nowMs - 7 * DAY_MS;
  const recentReviews7d = scopedHistory.filter((h) => h.reviewedAt >= sevenDaysAgo).length;

  let strengthStatus: StrengthClassification;
  if (totalReviews < MIN_REVIEWS_FOR_PERFORMANCE) {
    strengthStatus = 'INSUFFICIENT_DATA';
  } else if (
    masteryPercent >= 70 &&
    (accuracyPercent ?? 0) >= 80 &&
    (retentionPercent ?? 80) >= 75
  ) {
    strengthStatus = 'STRENGTH';
  } else if (
    masteryPercent < 55 ||
    (accuracyPercent !== null && accuracyPercent < 70) ||
    (improvementDeltaPercent !== null && improvementDeltaPercent <= -10)
  ) {
    strengthStatus = 'NEEDS_REVIEW';
  } else {
    strengthStatus = 'IMPROVING';
  }

  return {
    totalCards,
    studiedCards,
    learnedCards,
    learningCards,
    newCards,
    difficultCards,
    dueCards,
    totalReviews,
    recentReviews7d,
    reviewProgressPercent,
    masteryPercent,
    accuracyPercent,
    retentionPercent,
    coveragePercent,
    improvementDeltaPercent,
    averageDifficulty:
      difficultyCount > 0 ? Number((difficultySum / difficultyCount).toFixed(2)) : null,
    averageStabilityDays:
      stabilityCount > 0 ? Number((stabilitySum / stabilityCount).toFixed(1)) : null,
    strengthStatus,
    lastStudiedAt,
  };
}

/**
 * Sorts Deck Mastery Overview items according to all 8 interactive sort criteria.
 * Keeps unstudied null-metric items cleanly positioned without drowning out real weak topics.
 */
export function sortDeckMasteryItems(
  items: readonly DeckMasteryOverviewItem[],
  mode: DeckMasterySortMode,
): DeckMasteryOverviewItem[] {
  const copy = [...items];

  const compareNullable = (
    a: number | null,
    b: number | null,
    direction: 'ASC' | 'DESC',
  ): number => {
    if (a === null && b === null) return 0;
    if (a === null) return 1; // Always push missing/ungraded values to the end
    if (b === null) return -1;
    return direction === 'DESC' ? b - a : a - b;
  };

  copy.sort((a, b) => {
    let cmp = 0;
    switch (mode) {
      case 'MOST_REVIEWED':
        cmp = b.metrics.totalReviews - a.metrics.totalReviews;
        break;
      case 'LEAST_REVIEWED':
        cmp = a.metrics.totalReviews - b.metrics.totalReviews;
        break;
      case 'HIGHEST_MASTERY':
        cmp = b.metrics.masteryPercent - a.metrics.masteryPercent;
        break;
      case 'LOWEST_MASTERY':
        cmp = a.metrics.masteryPercent - b.metrics.masteryPercent;
        break;
      case 'HIGHEST_ACCURACY':
        cmp = compareNullable(a.metrics.accuracyPercent, b.metrics.accuracyPercent, 'DESC');
        break;
      case 'LOWEST_ACCURACY':
        cmp = compareNullable(a.metrics.accuracyPercent, b.metrics.accuracyPercent, 'ASC');
        break;
      case 'MOST_IMPROVED':
        cmp = compareNullable(
          a.metrics.improvementDeltaPercent,
          b.metrics.improvementDeltaPercent,
          'DESC',
        );
        break;
      case 'LEAST_IMPROVED':
        cmp = compareNullable(
          a.metrics.improvementDeltaPercent,
          b.metrics.improvementDeltaPercent,
          'ASC',
        );
        break;
    }
    if (cmp !== 0) return cmp;
    // Deterministic secondary tie-breakers
    const masteryTie = b.metrics.masteryPercent - a.metrics.masteryPercent;
    if (masteryTie !== 0) return masteryTie;
    return a.title.localeCompare(b.title);
  });

  return copy;
}

export function toggleSortDirection(mode: DeckMasterySortMode): DeckMasterySortMode {
  switch (mode) {
    case 'MOST_REVIEWED':
      return 'LEAST_REVIEWED';
    case 'LEAST_REVIEWED':
      return 'MOST_REVIEWED';
    case 'HIGHEST_MASTERY':
      return 'LOWEST_MASTERY';
    case 'LOWEST_MASTERY':
      return 'HIGHEST_MASTERY';
    case 'HIGHEST_ACCURACY':
      return 'LOWEST_ACCURACY';
    case 'LOWEST_ACCURACY':
      return 'HIGHEST_ACCURACY';
    case 'MOST_IMPROVED':
      return 'LEAST_IMPROVED';
    case 'LEAST_IMPROVED':
      return 'MOST_IMPROVED';
  }
}

/**
 * Builds the complete RUSH Analytics Report:
 * - Overall collection metrics
 * - Unified Deck Mastery Overview partitioned into Courses and Topics
 * - Interactive 5-level Hierarchical Drill-Down Tree (skipping absent levels cleanly)
 * - Strengths & Weaknesses lists grounded in real FSRS + review history
 */
export function buildCollectionAnalyticsReport(
  collection: RushCollection,
  nowMs = Date.now(),
  dailyCache: DailyRecommendationCacheState | null = null,
): CollectionAnalyticsReport {
  const categorizationMetadata = reconcileCategorizationMetadata(collection, { nowMs });
  const activeDecks = collection.decks.filter((d) => !d.deletedAt && !d.isArchived);
  const activeDeckIds = new Set(activeDecks.map((d) => d.id));
  const activeCards = collection.cards.filter((c) => !c.deletedAt && activeDeckIds.has(c.deckId));
  const activeHistory = collection.reviewHistory.filter(
    (h) => !h.deletedAt && (!h.reviewType || h.reviewType === 'SCHEDULED') && activeDeckIds.has(h.deckId),
  );

  const cardsByDeck = new Map<string, CardEntity[]>();
  for (const c of activeCards) {
    const list = cardsByDeck.get(c.deckId);
    if (list) list.push(c);
    else cardsByDeck.set(c.deckId, [c]);
  }

  const directChildrenByDeck = new Map<string, DeckEntity[]>();
  for (const d of activeDecks) {
    if (d.parentDeckId && activeDeckIds.has(d.parentDeckId)) {
      const list = directChildrenByDeck.get(d.parentDeckId);
      if (list) list.push(d);
      else directChildrenByDeck.set(d.parentDeckId, [d]);
    }
  }

  const historyByDeck = new Map<string, ReviewHistoryEntity[]>();
  for (const h of activeHistory) {
    const list = historyByDeck.get(h.deckId);
    if (list) list.push(h);
    else historyByDeck.set(h.deckId, [h]);
  }

  const descendantsCache = new Map<string, string[]>();
  const getDescendantDeckIdsIndexed = (rootId: string): string[] => {
    const cached = descendantsCache.get(rootId);
    if (cached) return cached;
    const out: string[] = [];
    const visited = new Set<string>();
    const stack: string[] = [rootId];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      out.push(curr);
      const children = directChildrenByDeck.get(curr);
      if (children) {
        for (let i = children.length - 1; i >= 0; i--) {
          const childId = children[i].id;
          if (!visited.has(childId)) stack.push(childId);
        }
      }
    }
    descendantsCache.set(rootId, out);
    return out;
  };

  const cardsForDeckScope = (deckIds: readonly string[]): CardEntity[] => {
    const scoped: CardEntity[] = [];
    for (const id of deckIds) {
      const list = cardsByDeck.get(id);
      if (list) scoped.push(...list);
    }
    return scoped;
  };

  const historyForDeckScope = (deckIds: readonly string[]): ReviewHistoryEntity[] => {
    const scoped: ReviewHistoryEntity[] = [];
    for (const id of deckIds) {
      const list = historyByDeck.get(id);
      if (list) scoped.push(...list);
    }
    return scoped;
  };

  const overall = computeScopeMetrics({
    cards: activeCards,
    reviewHistory: activeHistory,
    nowMs,
  });

  // --- 1. Build Unified Deck Mastery Overview (Courses vs Topics) ---
  const coursesOverview: DeckMasteryOverviewItem[] = [];
  const topicsOverview: DeckMasteryOverviewItem[] = [];
  const representedCourseGroupIds = new Set<string>();

  // First, include every categorized deck (strictly skip UNCLASSIFIED / normal decks)
  for (const deck of activeDecks) {
    const rec = categorizationMetadata.records[deck.id] ?? null;
    if (
      !rec ||
      rec.assignedLevel === 'UNCLASSIFIED' ||
      rec.source === 'UNCATEGORIZED' ||
      rec.source === 'NORMAL'
    ) {
      continue;
    }
    const lvl = rec.assignedLevel;
    const descendantIds = getDescendantDeckIdsIndexed(deck.id);
    const scopeCards = cardsForDeckScope(descendantIds);
    const metrics = computeScopeMetrics({
      cards: scopeCards,
      reviewHistory: historyForDeckScope(descendantIds),
      nowMs,
    });

    if (lvl === 'COURSE') {
      const courseKey = rec?.course?.id ?? `deck:${deck.id}`;
      representedCourseGroupIds.add(courseKey);
      coursesOverview.push({
        id: `course:${deck.id}`,
        deckId: deck.id,
        deckIds: descendantIds,
        title: deck.title,
        subtitle: rec?.program?.label ?? 'Course',
        categoryTab: 'COURSES',
        hierarchyLevel: 'COURSE',
        hierarchyLevelLabel: HIERARCHY_LEVEL_LABELS.COURSE,
        subdeckCount: Math.max(0, descendantIds.length - 1),
        metrics,
        record: rec,
      });
    } else if (lvl === 'PROGRAM') {
      // Program container decks are shown in drill-down; only surface in Courses if it has direct cards and no child courses
      const directCards = cardsByDeck.get(deck.id) ?? [];
      if (directCards.length > 0 && descendantIds.length === 1) {
        coursesOverview.push({
          id: `course:${deck.id}`,
          deckId: deck.id,
          deckIds: descendantIds,
          title: deck.title,
          subtitle: 'Program',
          categoryTab: 'COURSES',
          hierarchyLevel: 'PROGRAM',
          hierarchyLevelLabel: HIERARCHY_LEVEL_LABELS.PROGRAM,
          subdeckCount: 0,
          metrics,
          record: rec,
        });
      }
    } else {
      // MAJOR_TOPIC, SUBTOPIC, SPECIFIC_LEARNING_AREA, UNCLASSIFIED -> Topics tab
      const parentLabels = [
        rec?.course?.label,
        lvl !== 'MAJOR_TOPIC' ? rec?.majorTopic?.label : null,
        lvl === 'SPECIFIC_LEARNING_AREA' ? rec?.subtopic?.label : null,
      ].filter((v): v is string => Boolean(v && v.trim().length > 0 && v.trim() !== deck.title.trim()));

      topicsOverview.push({
        id: `topic:${deck.id}`,
        deckId: deck.id,
        deckIds: descendantIds,
        title: deck.title,
        subtitle:
          parentLabels.length > 0
            ? Array.from(new Set(parentLabels)).join(' › ')
            : (rec?.program?.label ?? HIERARCHY_LEVEL_LABELS[lvl]),
        categoryTab: 'TOPICS',
        hierarchyLevel: lvl,
        hierarchyLevelLabel: HIERARCHY_LEVEL_LABELS[lvl],
        subdeckCount: Math.max(0, descendantIds.length - 1),
        metrics,
        record: rec,
      });
    }
  }

  // Also include synthetic Course groups from CategoryEntity assignments that don't have a dedicated Course deck
  const groupedDecksByCourseRef = new Map<
    string,
    { ref: HierarchyNodeRef; programLabel: string | null; decks: DeckEntity[] }
  >();
  for (const deck of activeDecks) {
    const rec = categorizationMetadata.records[deck.id];
    if (!rec?.course) continue;
    if (representedCourseGroupIds.has(rec.course.id)) continue;
    const entry = groupedDecksByCourseRef.get(rec.course.id);
    if (entry) {
      entry.decks.push(deck);
    } else {
      groupedDecksByCourseRef.set(rec.course.id, {
        ref: rec.course,
        programLabel: rec.program?.label ?? null,
        decks: [deck],
      });
    }
  }

  for (const { ref, programLabel, decks: groupedDecks } of groupedDecksByCourseRef.values()) {
    const scopeDeckIdSet = new Set<string>();
    for (const d of groupedDecks) {
      for (const id of getDescendantDeckIdsIndexed(d.id)) {
        scopeDeckIdSet.add(id);
      }
    }
    const scopeIds = Array.from(scopeDeckIdSet);
    const metrics = computeScopeMetrics({
      cards: cardsForDeckScope(scopeIds),
      reviewHistory: historyForDeckScope(scopeIds),
      nowMs,
    });
    coursesOverview.push({
      id: `course-group:${ref.id}`,
      deckId: groupedDecks.length === 1 ? groupedDecks[0].id : null,
      deckIds: scopeIds,
      title: ref.label,
      subtitle: programLabel ?? 'Course',
      categoryTab: 'COURSES',
      hierarchyLevel: 'COURSE',
      hierarchyLevelLabel: HIERARCHY_LEVEL_LABELS.COURSE,
      subdeckCount: scopeIds.length,
      metrics,
      record: null,
    });
  }

  // --- 2. Build 5-Level Hierarchical Drill-Down Tree (skipping absent levels cleanly) ---
  interface MutableTreeNode {
    id: string;
    label: string;
    level: HierarchyLevel;
    deckId: string | null;
    categoryId: string | null;
    deckIdSet: Set<string>;
    children: Map<string, MutableTreeNode>;
  }

  const activeDecksById = new Map<string, DeckEntity>();
  for (const d of activeDecks) activeDecksById.set(d.id, d);

  const activeCategories = collection.categories.filter((c) => !c.deletedAt);
  const categoriesById = new Map(activeCategories.map((c) => [c.id, c]));
  const categoryByLevelAndName = new Map<string, (typeof activeCategories)[number]>();
  for (const c of activeCategories) {
    const key = `${c.level}::${c.name.trim().toLowerCase()}`;
    if (!categoryByLevelAndName.has(key)) {
      categoryByLevelAndName.set(key, c);
    }
  }
  const mapHierarchyToCategoryLevel = (lvl: HierarchyLevel): string | null => {
    if (lvl === 'PROGRAM') return 'PROGRAM';
    if (lvl === 'COURSE') return 'COURSE';
    if (lvl === 'MAJOR_TOPIC') return 'TOPIC';
    return null;
  };

  const rootMap = new Map<string, MutableTreeNode>();
  const findExistingChildByLevelAndLabel = (
    map: Map<string, MutableTreeNode>,
    lvl: HierarchyLevel,
    labelLower: string,
  ): MutableTreeNode | undefined => {
    for (const candidate of map.values()) {
      if (candidate.level === lvl && candidate.label.trim().toLowerCase() === labelLower) {
        return candidate;
      }
    }
    return undefined;
  };

  interface ChainStep {
    id: string;
    label: string;
    level: HierarchyLevel;
    deckId: string | null;
    categoryId: string | null;
  }

  const resolveCategoryAncestors = (
    catId: string | null | undefined,
  ): {
    program: CategoryEntity | null;
    course: CategoryEntity | null;
    topic: CategoryEntity | null;
  } => {
    let program: CategoryEntity | null = null;
    let course: CategoryEntity | null = null;
    let topic: CategoryEntity | null = null;
    let curId = catId ?? null;
    const seen = new Set<string>();
    while (curId && !seen.has(curId)) {
      seen.add(curId);
      const cat = categoriesById.get(curId);
      if (!cat) break;
      const lvl = normalizeCategoryLevel(cat.level);
      if (lvl === 'PROGRAM' && !program) program = cat;
      else if (lvl === 'COURSE' && !course) course = cat;
      else if ((lvl === 'TOPIC' || lvl === 'GENERAL') && !topic) topic = cat;
      curId = cat.parentCategoryId ?? null;
    }
    return { program, course, topic };
  };

  const makeCategoryStep = (cat: CategoryEntity, lvl: HierarchyLevel): ChainStep => ({
    id: `cat:${cat.id}`,
    label: cat.name.trim(),
    level: lvl,
    deckId: null,
    categoryId: cat.id,
  });

  const orphanDeckChains: Array<{ steps: ChainStep[]; deckDescendantIds: string[] }> = [];

  for (const deck of activeDecks) {
    const rec = categorizationMetadata.records[deck.id];
    if (
      !rec ||
      rec.assignedLevel === 'UNCLASSIFIED' ||
      rec.source === 'UNCATEGORIZED' ||
      rec.source === 'NORMAL'
    ) {
      continue;
    }

    const extractExplicitCatId = (ref: HierarchyNodeRef | null | undefined): string | null => {
      if (!ref) return null;
      if (ref.id.startsWith('category:')) return ref.id.slice(9);
      if (ref.id.startsWith('cat:')) return ref.id.slice(4);
      return null;
    };

    const makeStepFromRef = (
      ref: HierarchyNodeRef | null | undefined,
      matchLevel: HierarchyLevel,
    ): ChainStep | null => {
      if (!ref || !ref.label.trim()) return null;
      const isSelfDeck = rec.assignedLevel === matchLevel && ref.id === `deck:${deck.id}`;
      const explicitCatId = extractExplicitCatId(ref);
      const catLevel = mapHierarchyToCategoryLevel(matchLevel);
      const matchedCategory =
        (explicitCatId ? categoriesById.get(explicitCatId) : null) ??
        (catLevel ? categoryByLevelAndName.get(`${catLevel}::${ref.label.trim().toLowerCase()}`) : null) ??
        null;
      const resolvedCatId = matchedCategory?.id ?? explicitCatId;
      return {
        id: ref.id,
        label: ref.label.trim(),
        level: matchLevel,
        deckId: isSelfDeck ? deck.id : ref.id.startsWith('deck:') ? ref.id.slice(5) : null,
        categoryId: resolvedCatId,
      };
    };

    let programStep = makeStepFromRef(rec.program, 'PROGRAM');
    let courseStep = makeStepFromRef(rec.course, 'COURSE');
    const majorTopicStep = makeStepFromRef(rec.majorTopic, 'MAJOR_TOPIC');
    const subtopicStep = makeStepFromRef(rec.subtopic, 'SUBTOPIC');
    const specificStep = makeStepFromRef(rec.specificLearningArea, 'SPECIFIC_LEARNING_AREA');

    // Backfill missing Program/Course ancestors from deck category IDs & CategoryEntity.parentCategoryId
    if (!programStep || !courseStep) {
      const candidateCatIds = [
        deck.topicCategoryId,
        deck.courseCategoryId,
        deck.programCategoryId,
        deck.categoryId,
        majorTopicStep?.categoryId,
        courseStep?.categoryId,
        programStep?.categoryId,
      ];
      for (const cid of candidateCatIds) {
        if (!cid) continue;
        const ancestors = resolveCategoryAncestors(cid);
        if (!programStep && ancestors.program && ancestors.program.name.trim()) {
          programStep = makeCategoryStep(ancestors.program, 'PROGRAM');
        }
        if (!courseStep && ancestors.course && ancestors.course.name.trim()) {
          courseStep = makeCategoryStep(ancestors.course, 'COURSE');
        }
        if (programStep && courseStep) break;
      }
    }

    const chainRefs: ChainStep[] = [];
    for (const candidate of [programStep, courseStep, majorTopicStep, subtopicStep, specificStep]) {
      if (!candidate || !candidate.label) continue;
      if (chainRefs.length > 0 && chainRefs[chainRefs.length - 1].id === candidate.id) {
        if (candidate.deckId && !chainRefs[chainRefs.length - 1].deckId) {
          chainRefs[chainRefs.length - 1].deckId = candidate.deckId;
        }
        if (candidate.categoryId && !chainRefs[chainRefs.length - 1].categoryId) {
          chainRefs[chainRefs.length - 1].categoryId = candidate.categoryId;
        }
        continue;
      }
      chainRefs.push(candidate);
    }

    if (chainRefs.length === 0) {
      continue;
    }

    const deckDescendantIds = getDescendantDeckIdsIndexed(deck.id);

    // Strictly prevent non-Program items (Courses, Major Topics, Subtopics) from entering rootMap
    if (chainRefs[0].level !== 'PROGRAM') {
      orphanDeckChains.push({ steps: chainRefs, deckDescendantIds });
      continue;
    }

    let currentChildren = rootMap;
    for (let i = 0; i < chainRefs.length; i++) {
      const step = chainRefs[i];
      const nodeKey = `${step.level}::${step.id}`;
      let node =
        currentChildren.get(nodeKey) ??
        findExistingChildByLevelAndLabel(currentChildren, step.level, step.label.toLowerCase());
      if (!node) {
        node = {
          id: nodeKey,
          label: step.label,
          level: step.level,
          deckId: step.deckId,
          categoryId: step.categoryId,
          deckIdSet: new Set<string>(),
          children: new Map<string, MutableTreeNode>(),
        };
        currentChildren.set(nodeKey, node);
      } else {
        if (!node.deckId && step.deckId) node.deckId = step.deckId;
        if (!node.categoryId && step.categoryId) node.categoryId = step.categoryId;
      }
      for (const did of deckDescendantIds) {
        node.deckIdSet.add(did);
      }
      currentChildren = node.children;
    }
  }

  // Also surface user-created categories that have 0 decks yet so "+ Create Category" appears immediately,
  // while keeping ONLY Program categories at the top level of Categorical Learning Progress.
  const userCategories = activeCategories.filter((c) => !c.id.startsWith('auto-cat:'));
  const catDepth = (c: (typeof userCategories)[number]): number => {
    let d = 0;
    let cur = c.parentCategoryId;
    const seen = new Set<string>([c.id]);
    while (cur && categoriesById.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      d += 1;
      cur = categoriesById.get(cur)?.parentCategoryId ?? null;
    }
    return d;
  };
  const categoryNodeById = new Map<string, MutableTreeNode>();
  // Pre-seed categoryNodeById with any existing tree nodes already created from deck records
  const indexCategoryNodes = (map: Map<string, MutableTreeNode>) => {
    for (const node of map.values()) {
      if (node.categoryId && !categoryNodeById.has(node.categoryId)) {
        categoryNodeById.set(node.categoryId, node);
      }
      indexCategoryNodes(node.children);
    }
  };
  indexCategoryNodes(rootMap);

  for (const cat of [...userCategories].sort((a, b) => catDepth(a) - catDepth(b))) {
    const cleanName = cat.name.trim();
    if (!cleanName) continue;
    const d = catDepth(cat);
    const catLevel: HierarchyLevel =
      d === 0
        ? cat.level === 'COURSE'
          ? 'COURSE'
          : cat.level === 'TOPIC'
            ? 'MAJOR_TOPIC'
            : 'PROGRAM'
        : d === 1
          ? 'COURSE'
          : d === 2
            ? 'MAJOR_TOPIC'
            : d === 3
              ? 'SUBTOPIC'
              : 'SPECIFIC_LEARNING_AREA';
    const parentNode = cat.parentCategoryId ? categoryNodeById.get(cat.parentCategoryId) : undefined;
    // Never insert non-Program categories into rootMap; only attach them under an existing parent node
    if (!parentNode && catLevel !== 'PROGRAM') {
      continue;
    }
    const targetMap = parentNode ? parentNode.children : rootMap;
    const existing = findExistingChildByLevelAndLabel(targetMap, catLevel, cleanName.toLowerCase());
    if (existing) {
      if (!existing.categoryId) existing.categoryId = cat.id;
      categoryNodeById.set(cat.id, existing);
      continue;
    }
    const nodeKey = `${catLevel}::cat:${cat.id}`;
    const createdNode: MutableTreeNode = {
      id: nodeKey,
      label: cleanName,
      level: catLevel,
      deckId: null,
      categoryId: cat.id,
      deckIdSet: new Set<string>(),
      children: new Map<string, MutableTreeNode>(),
    };
    targetMap.set(nodeKey, createdNode);
    categoryNodeById.set(cat.id, createdNode);
  }

  // Re-attach any orphan Course/Major Topic deck chains into existing nested Program subtrees
  // when a matching (level, normalizedName) node exists (preventing both top-level leakage & duplication).
  if (orphanDeckChains.length > 0 && rootMap.size > 0) {
    const nestedByLevelAndLabel = new Map<string, MutableTreeNode[]>();
    const collectNested = (
      map: Map<string, MutableTreeNode>,
      ancestors: MutableTreeNode[],
    ) => {
      for (const node of map.values()) {
        if (ancestors.length > 0) {
          const key = `${node.level}::${node.label.trim().toLowerCase()}`;
          if (!nestedByLevelAndLabel.has(key)) {
            nestedByLevelAndLabel.set(key, [...ancestors, node]);
          }
        }
        collectNested(node.children, [...ancestors, node]);
      }
    };
    collectNested(rootMap, []);

    for (const orphan of orphanDeckChains) {
      const first = orphan.steps[0];
      const matchedPath = nestedByLevelAndLabel.get(
        `${first.level}::${first.label.toLowerCase()}`,
      );
      if (!matchedPath) continue;
      for (const ancestorNode of matchedPath) {
        for (const did of orphan.deckDescendantIds) {
          ancestorNode.deckIdSet.add(did);
        }
      }
      let currentChildren = matchedPath[matchedPath.length - 1].children;
      for (let i = 1; i < orphan.steps.length; i++) {
        const step = orphan.steps[i];
        const nodeKey = `${step.level}::${step.id}`;
        let node =
          currentChildren.get(nodeKey) ??
          findExistingChildByLevelAndLabel(currentChildren, step.level, step.label.toLowerCase());
        if (!node) {
          node = {
            id: nodeKey,
            label: step.label,
            level: step.level,
            deckId: step.deckId,
            categoryId: step.categoryId,
            deckIdSet: new Set<string>(),
            children: new Map<string, MutableTreeNode>(),
          };
          currentChildren.set(nodeKey, node);
        }
        for (const did of orphan.deckDescendantIds) {
          node.deckIdSet.add(did);
        }
        currentChildren = node.children;
      }
    }
  }

  // historyByDeck was hoisted above the overview loops (P-04) so every scope runs in O(D + H).

  const entriesById = new Map<string, LazyHierarchyEntry>();
  const registerIndex = (
    map: Map<string, MutableTreeNode>,
    parentPath: Array<{ id: string; label: string; level: HierarchyLevel }>,
  ): string[] => {
    const ids: string[] = [];
    for (const raw of map.values()) {
      const currentPath = [
        ...parentPath,
        { id: raw.id, label: raw.label, level: raw.level },
      ];
      const deckIds = Array.from(raw.deckIdSet);
      let totalCardsHint = 0;
      for (const did of deckIds) {
        totalCardsHint += cardsByDeck.get(did)?.length ?? 0;
      }
      const childIds = registerIndex(raw.children, currentPath);
      const deckPinned = raw.deckId ? Boolean(activeDecksById.get(raw.deckId)?.isPinned) : false;
      const categoryPinned = raw.categoryId
        ? Boolean(categoriesById.get(raw.categoryId)?.isPinned)
        : false;
      entriesById.set(raw.id, {
        id: raw.id,
        label: raw.label,
        level: raw.level,
        deckId: raw.deckId,
        categoryId: raw.categoryId,
        isPinned: deckPinned || categoryPinned,
        deckIds,
        childIds,
        totalCardsHint,
        path: currentPath,
      });
      ids.push(raw.id);
    }
    ids.sort((a, b) => {
      const ea = entriesById.get(a)!;
      const eb = entriesById.get(b)!;
      const pinCmp = Number(eb.isPinned) - Number(ea.isPinned);
      if (pinCmp !== 0) return pinCmp;
      if (eb.totalCardsHint !== ea.totalCardsHint) {
        return eb.totalCardsHint - ea.totalCardsHint;
      }
      return ea.label.localeCompare(eb.label);
    });
    return ids;
  };

  // Guarantee ONLY Program nodes appear at the top level of Categorical Learning Progress
  const rootIds = registerIndex(rootMap, []).filter(
    (id) => entriesById.get(id)?.level === 'PROGRAM',
  );
  const hierarchyIndex: LazyHierarchyIndex = {
    entriesById,
    rootIds,
    cardsByDeck,
    reviewHistoryByDeck: historyByDeck,
    nowMs,
  };

  const nodeIndex = new Map<string, HierarchyAnalyticsNode>();
  const materializeSingleNode = (entry: LazyHierarchyEntry): HierarchyAnalyticsNode => {
    const scopedHistory: ReviewHistoryEntity[] = [];
    for (const did of entry.deckIds) {
      const list = historyByDeck.get(did);
      if (list) scopedHistory.push(...list);
    }
    const metrics = computeScopeMetrics({
      cards: cardsForDeckScope(entry.deckIds),
      reviewHistory: scopedHistory,
      nowMs,
    });
    const built: HierarchyAnalyticsNode = {
      id: entry.id,
      label: entry.label,
      level: entry.level,
      levelLabel: HIERARCHY_LEVEL_LABELS[entry.level],
      deckId: entry.deckId,
      categoryId: entry.categoryId,
      isPinned: entry.isPinned,
      deckIds: entry.deckIds,
      metrics,
      children: [],
      childCount: entry.childIds.length,
      path: entry.path,
    };
    nodeIndex.set(built.id, built);
    return built;
  };

  // Materialize ONLY top-level roots initially; children load lazily in batches of 10 on expand
  const hierarchyRoots = rootIds
    .map((id) => entriesById.get(id))
    .filter((e): e is LazyHierarchyEntry => Boolean(e))
    .map(materializeSingleNode);

  // --- 3. Strengths & Weaknesses (legacy compatibility) ---
  const allTopicItems = topicsOverview.length > 0 ? topicsOverview : coursesOverview;
  const strengths = sortDeckMasteryItems(
    allTopicItems.filter((item) => item.metrics.strengthStatus === 'STRENGTH'),
    'HIGHEST_MASTERY',
  );
  const weaknesses = sortDeckMasteryItems(
    allTopicItems.filter((item) => item.metrics.strengthStatus === 'NEEDS_REVIEW'),
    'LOWEST_MASTERY',
  );

  // --- 4. Daily Subtopic Recommendations (exact subtopic titles, daily persistent, non-repetitive) ---
  const { recommendations, nextCache: dailyRecommendationState } = computeDailyRecommendations({
    decks: activeDecks,
    cardsByDeck,
    historyByDeck,
    categorizationMetadata,
    nowMs,
    cachedState: dailyCache,
  });

  // --- 5. Study Improvement & Performance: Courses & Major Topics That Need More Attention ---
  const { coursesNeedingAttention, majorTopicsNeedingAttention } = buildStudyAttentionGroups({
    entriesById,
    cardsByDeck,
    historyByDeck,
    activeDecksById,
    categorizationMetadata,
    nowMs,
  });

  // --- 6. Pre-sorted Program root lists (eliminates UI-thread sorting during scroll / toggle) ---
  const sortPrograms = (order: 'highest' | 'lowest'): HierarchyAnalyticsNode[] =>
    [...hierarchyRoots].sort((a, b) => {
      const pinDiff = Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned));
      if (pinDiff !== 0) return pinDiff;
      const masteryDiff =
        order === 'highest'
          ? b.metrics.masteryPercent - a.metrics.masteryPercent
          : a.metrics.masteryPercent - b.metrics.masteryPercent;
      if (masteryDiff !== 0) return masteryDiff;
      return a.label.localeCompare(b.label);
    });
  const programRootsHighest = sortPrograms('highest');
  const programRootsLowest = sortPrograms('lowest');

  return {
    overall,
    coursesOverview: sortDeckMasteryItems(coursesOverview, 'HIGHEST_MASTERY'),
    topicsOverview: sortDeckMasteryItems(topicsOverview, 'HIGHEST_MASTERY'),
    hierarchyRoots,
    programRootsHighest,
    programRootsLowest,
    hierarchyIndex,
    nodeIndex,
    strengths,
    weaknesses,
    recommendations,
    dailyRecommendationState,
    coursesNeedingAttention,
    majorTopicsNeedingAttention,
    categorizationMetadata,
  };
}

/**
 * Lazily computes analytics for a single batch (max 10) of child hierarchy nodes ONLY when expanded.
 */
export function computeHierarchyChildrenBatch(
  index: LazyHierarchyIndex,
  parentId: string | null,
  offset = 0,
  limit = HIERARCHY_BATCH_SIZE,
): HierarchyChildrenBatch {
  const childIds =
    parentId === null
      ? index.rootIds
      : (index.entriesById.get(parentId)?.childIds ?? []);
  if (childIds.length === 0 || offset >= childIds.length) {
    return { items: [], totalCount: childIds.length, hasMore: false };
  }
  const safeLimit = Math.max(1, limit);
  const end = Math.min(childIds.length, offset + safeLimit);
  const items: HierarchyAnalyticsNode[] = [];
  for (let i = offset; i < end; i++) {
    const entry = index.entriesById.get(childIds[i]);
    if (!entry) continue;
    const scopedCards: CardEntity[] = [];
    const scopedHistory: ReviewHistoryEntity[] = [];
    for (const did of entry.deckIds) {
      const cList = index.cardsByDeck.get(did);
      if (cList) scopedCards.push(...cList);
      const hList = index.reviewHistoryByDeck.get(did);
      if (hList) scopedHistory.push(...hList);
    }
    const metrics = computeScopeMetrics({
      cards: scopedCards,
      reviewHistory: scopedHistory,
      nowMs: index.nowMs,
    });
    items.push({
      id: entry.id,
      label: entry.label,
      level: entry.level,
      levelLabel: HIERARCHY_LEVEL_LABELS[entry.level],
      deckId: entry.deckId,
      categoryId: entry.categoryId,
      isPinned: entry.isPinned,
      deckIds: entry.deckIds,
      metrics,
      children: [],
      childCount: entry.childIds.length,
      path: entry.path,
    });
  }
  return {
    items,
    totalCount: childIds.length,
    hasMore: end < childIds.length,
  };
}

/**
 * Re-materializes a single hierarchy node from a precomputed LazyHierarchyIndex without
 * rebuilding the whole analytics report.
 */
export function findHierarchyNode(
  index: LazyHierarchyIndex,
  nodeId: string,
): HierarchyAnalyticsNode | null {
  const entry = index.entriesById.get(nodeId);
  if (!entry) return null;
  const scopedCards: CardEntity[] = [];
  const scopedHistory: ReviewHistoryEntity[] = [];
  for (const did of entry.deckIds) {
    const cList = index.cardsByDeck.get(did);
    if (cList) scopedCards.push(...cList);
    const hList = index.reviewHistoryByDeck.get(did);
    if (hList) scopedHistory.push(...hList);
  }
  const metrics = computeScopeMetrics({
    cards: scopedCards,
    reviewHistory: scopedHistory,
    nowMs: index.nowMs,
  });
  return {
    id: entry.id,
    label: entry.label,
    level: entry.level,
    levelLabel: HIERARCHY_LEVEL_LABELS[entry.level],
    deckId: entry.deckId,
    categoryId: entry.categoryId,
    isPinned: entry.isPinned,
    deckIds: entry.deckIds,
    metrics,
    children: [],
    childCount: entry.childIds.length,
    path: entry.path,
  };
}

/** Returns the child hierarchy level one step deeper than parentLevel. */
export function nextHierarchyChildLevel(parentLevel: HierarchyLevel): HierarchyLevel {
  switch (parentLevel) {
    case 'PROGRAM':
      return 'COURSE';
    case 'COURSE':
      return 'MAJOR_TOPIC';
    case 'MAJOR_TOPIC':
      return 'SUBTOPIC';
    case 'SUBTOPIC':
      return 'SPECIFIC_LEARNING_AREA';
    case 'SPECIFIC_LEARNING_AREA':
      return 'SPECIFIC_LEARNING_AREA';
    case 'UNCLASSIFIED':
      return 'COURSE';
  }
}

/** Plural section title displayed in the header of each nested drill-down modal. */
export function getHierarchyLevelPluralTitle(level: HierarchyLevel): string {
  switch (level) {
    case 'PROGRAM':
      return 'Programs';
    case 'COURSE':
      return 'Courses';
    case 'MAJOR_TOPIC':
      return 'Major Topics';
    case 'SUBTOPIC':
      return 'Subtopics';
    case 'SPECIFIC_LEARNING_AREA':
      return 'Specific Learning Areas';
    case 'UNCLASSIFIED':
      return 'Subcategories';
  }
}

/**
 * Pushes a category node onto the nested modal navigation stack without duplicates or cycles.
 * If the node is already present in the stack, slices back to that level cleanly.
 */
export function pushHierarchyModalNode(
  stack: readonly HierarchyAnalyticsNode[],
  node: HierarchyAnalyticsNode,
): HierarchyAnalyticsNode[] {
  const existingIdx = stack.findIndex((item) => item.id === node.id);
  if (existingIdx >= 0) {
    return [...stack.slice(0, existingIdx), node];
  }
  return [...stack, node];
}

/** Pops the top modal level, returning an empty array when closing the root modal. */
export function popHierarchyModalNode(
  stack: readonly HierarchyAnalyticsNode[],
): HierarchyAnalyticsNode[] {
  if (stack.length <= 1) return [];
  return stack.slice(0, -1);
}

/**
 * Reconciles an open modal stack against a refreshed LazyHierarchyIndex so live updates
 * (edits, pins, reviews) reflect immediately while preserving the user's current modal depth.
 */
export function reconcileHierarchyModalStack(
  stack: readonly HierarchyAnalyticsNode[],
  index: LazyHierarchyIndex,
): HierarchyAnalyticsNode[] {
  if (stack.length === 0) return [];
  const next: HierarchyAnalyticsNode[] = [];
  for (const node of stack) {
    const fresh = findHierarchyNode(index, node.id);
    if (!fresh) break;
    next.push(fresh);
  }
  return next;
}

export const MAX_DAILY_RECOMMENDATIONS = 5;
export const DAILY_RECOMMENDATIONS_STORAGE_KEY = 'rush_daily_review_recommendations_v1';

/** Formats a timestamp into a deterministic local calendar day key (YYYY-MM-DD). */
export function formatLocalDateKey(nowMs: number): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function loadDailyRecommendationCache(): DailyRecommendationCacheState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(DAILY_RECOMMENDATIONS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DailyRecommendationCacheState>;
    if (typeof parsed.dateKey !== 'string' || !Array.isArray(parsed.recommendedDeckIds)) {
      return null;
    }
    const historyByDate: Record<string, string[]> = {};
    if (parsed.historyByDate && typeof parsed.historyByDate === 'object') {
      for (const [k, v] of Object.entries(parsed.historyByDate)) {
        if (typeof k === 'string' && Array.isArray(v)) {
          historyByDate[k] = v.filter((id): id is string => typeof id === 'string');
        }
      }
    }
    return {
      dateKey: parsed.dateKey,
      recommendedDeckIds: parsed.recommendedDeckIds.filter((id): id is string => typeof id === 'string'),
      historyByDate,
    };
  } catch {
    return null;
  }
}

export function saveDailyRecommendationCache(state: DailyRecommendationCacheState): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(DAILY_RECOMMENDATIONS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / private mode failures gracefully
  }
}

function stableHash32(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pruneHistoryByDate(
  historyByDate: Record<string, string[]>,
  todayKey: string,
  maxDays = 7,
): Record<string, string[]> {
  const sortedKeys = Object.keys(historyByDate)
    .filter((k) => k <= todayKey)
    .sort()
    .slice(-maxDays);
  const pruned: Record<string, string[]> = {};
  for (const key of sortedKeys) {
    pruned[key] = historyByDate[key];
  }
  return pruned;
}

interface ScoredSubtopicCandidate {
  item: ReviewRecommendationItem;
  baseScore: number;
  isCriticallyUrgent: boolean;
}

function evaluateSubtopicDeck(
  deck: DeckEntity,
  deckCards: readonly CardEntity[],
  deckHistory: readonly ReviewHistoryEntity[],
  nowMs: number,
  forceInclude = false,
): ScoredSubtopicCandidate | null {
  if (deckCards.length === 0) return null;

  const sortedHistory = [...deckHistory].sort((a, b) => a.reviewedAt - b.reviewedAt);
  const historyByCard = new Map<string, ReviewHistoryEntity[]>();
  for (const h of sortedHistory) {
    const list = historyByCard.get(h.cardId);
    if (list) list.push(h);
    else historyByCard.set(h.cardId, [h]);
  }

  let dueCards = 0;
  let overdueCards = 0;
  let reviewedCardsCount = 0;
  let difficultySum = 0;
  let lowStabilityCount = 0;
  let repeatedMistakeCount = 0;
  let learnedCount = 0;
  let difficultCount = 0;

  for (const card of deckCards) {
    const cardHist = historyByCard.get(card.id) ?? [];
    const cardAgainCount = cardHist.filter((h) => h.rating === 'AGAIN').length;
    const isDue = card.status === 'NEW' || (card.dueAt !== null && card.dueAt <= nowMs);
    const isOverdue = card.status !== 'NEW' && card.dueAt !== null && card.dueAt <= nowMs;
    if (isDue) dueCards++;
    if (isOverdue) overdueCards++;

    if (card.reviewCount > 0 || cardHist.length > 0) {
      reviewedCardsCount++;
      difficultySum += card.difficulty;
      if (card.stability < 3.0) lowStabilityCount++;
    }

    const hasRepeatedMistakes =
      cardAgainCount >= 2 || card.lapses >= 2 || card.status === 'RELEARNING';
    if (hasRepeatedMistakes) {
      repeatedMistakeCount++;
    }

    if (cardAgainCount >= 2 || (card.lapses >= 2 && card.difficulty >= 5.5) || card.status === 'RELEARNING') {
      difficultCount++;
    } else if (
      card.reviewCount > 0 &&
      card.status === 'REVIEW' &&
      (card.stability >= 3.0 || card.intervalDays >= 3.0) &&
      cardAgainCount < 2
    ) {
      learnedCount++;
    }
  }

  const totalReviews = sortedHistory.length;
  const failedAttempts = sortedHistory.filter((h) => h.rating === 'AGAIN').length;
  const failRate = totalReviews > 0 ? failedAttempts / totalReviews : 0;
  const accuracyPercent =
    totalReviews > 0 ? Math.round(((totalReviews - failedAttempts) / totalReviews) * 100) : 100;
  const avgDifficulty = reviewedCardsCount > 0 ? difficultySum / reviewedCardsCount : 5.0;

  // Chronological accuracy trend
  let accuracyDelta = 0;
  if (sortedHistory.length >= 4) {
    const mid = Math.floor(sortedHistory.length / 2);
    const earlier = sortedHistory.slice(0, mid);
    const recent = sortedHistory.slice(mid);
    const earlierAcc = (earlier.filter((h) => h.rating !== 'AGAIN').length / earlier.length) * 100;
    const recentAcc = (recent.filter((h) => h.rating !== 'AGAIN').length / recent.length) * 100;
    accuracyDelta = Math.round(recentAcc - earlierAcc);
  }
  const decliningAccuracy = totalReviews >= 4 && accuracyDelta <= -10;

  const lastReviewedAt =
    sortedHistory.length > 0
      ? sortedHistory[sortedHistory.length - 1].reviewedAt
      : deck.lastStudiedAt;
  const daysSinceReview =
    lastReviewedAt !== null ? Math.floor(Math.max(0, nowMs - lastReviewedAt) / DAY_MS) : null;
  const isStale = daysSinceReview !== null && daysSinceReview >= 7;

  // Guard: do NOT recommend subtopics that are already performing consistently well unless overdue!
  const isConsistentlyStrong =
    totalReviews >= 4 &&
    accuracyPercent >= 85 &&
    avgDifficulty < 5.2 &&
    repeatedMistakeCount === 0 &&
    overdueCards === 0 &&
    !decliningAccuracy;

  if (isConsistentlyStrong && !forceInclude) {
    return null;
  }

  let score = 0;
  const reasons: string[] = [];

  // 1. Persistent learning difficulties / repeated mistakes (highest priority)
  if (repeatedMistakeCount > 0) {
    score += Math.min(32, repeatedMistakeCount * 8.0 + failedAttempts * 1.2);
    reasons.push(
      `${repeatedMistakeCount} repeated mistake${repeatedMistakeCount === 1 ? '' : 's'}`,
    );
  }

  // 2. Low accuracy / high incorrect answer rate
  if (totalReviews > 0 && failRate >= 0.2) {
    score += failRate * 34.0 + Math.min(10.0, failedAttempts * 1.0);
    reasons.push(`${accuracyPercent}% accuracy`);
  }

  // 3. Overdue scheduled reviews
  if (overdueCards > 0) {
    score += Math.min(26.0, overdueCards * 3.5);
    reasons.push(`${overdueCards} overdue`);
  } else if (dueCards > 0 && (totalReviews === 0 || failRate >= 0.12 || isStale)) {
    score += Math.min(9.0, dueCards * 1.1);
    reasons.push(`${dueCards} due`);
  }

  // 4. High FSRS difficulty on reviewed cards
  if (reviewedCardsCount > 0 && avgDifficulty >= 5.5 && (failRate >= 0.1 || repeatedMistakeCount > 0)) {
    score += Math.min(16.0, (avgDifficulty - 4.5) * 3.8);
    if (reasons.length < 3) {
      reasons.push(`Difficulty ${avgDifficulty.toFixed(1)}`);
    }
  }

  // 5. Declining recent accuracy
  if (decliningAccuracy) {
    score += 12.0;
    if (reasons.length < 3) {
      reasons.push(`Accuracy ${accuracyDelta}%`);
    }
  }

  // 6. Fragile low-stability cards
  if (lowStabilityCount > 0 && !isConsistentlyStrong) {
    score += Math.min(10.0, lowStabilityCount * 1.5);
  }

  // 7. Stale review history
  if (isStale && daysSinceReview !== null && (overdueCards > 0 || avgDifficulty >= 5.2 || dueCards > 0)) {
    score += Math.min(10.0, daysSinceReview * 0.8);
    if (reasons.length < 3) {
      reasons.push(`${daysSinceReview}d since review`);
    }
  }

  if (!forceInclude && (score <= 0.5 || reasons.length === 0)) {
    return null;
  }

  const totalDeckCards = Math.max(1, deckCards.length);
  const learnedPercent = Math.round((learnedCount / totalDeckCards) * 100);
  const difficultPercent = Math.round((difficultCount / totalDeckCards) * 100);
  const isCriticallyUrgent =
    repeatedMistakeCount >= 2 || failRate >= 0.45 || overdueCards >= 5;

  return {
    baseScore: score,
    isCriticallyUrgent,
    item: {
      deckId: deck.id,
      subtopicTitle: deck.title.trim(),
      priorityScore: Number(score.toFixed(2)),
      reason:
        reasons.length > 0
          ? reasons.slice(0, 3).join(' · ')
          : overdueCards > 0
            ? `${overdueCards} overdue`
            : 'Scheduled review',
      dueCount: dueCards,
      overdueCount: overdueCards,
      repeatedMistakeCount,
      failedAttempts,
      totalReviews,
      accuracyPercent,
      avgFsrsDifficulty: Number(avgDifficulty.toFixed(2)),
      totalCards: deckCards.length,
      learnedCount,
      difficultCount,
      learnedPercent,
      difficultPercent,
    },
  };
}

/**
 * Selects eligible subtopic decks and computes daily persistent, non-repetitive recommendations.
 * - Uses ONLY exact subtopic deck titles (never parent paths or broad categories).
 * - Reuses today's cached recommendations when already calculated for todayKey (zero lag/shuffling).
 * - Recalculates once per day using latest performance + a multi-day cooldown to prevent repetition.
 */
export function computeDailyRecommendations(params: {
  decks: readonly DeckEntity[];
  cardsByDeck: Map<string, CardEntity[]>;
  historyByDeck: Map<string, ReviewHistoryEntity[]>;
  categorizationMetadata: HierarchicalCategorizationMetadata;
  nowMs?: number;
  cachedState?: DailyRecommendationCacheState | null;
  maxRecommendations?: number;
}): {
  recommendations: ReviewRecommendationItem[];
  nextCache: DailyRecommendationCacheState;
} {
  const {
    decks,
    cardsByDeck,
    historyByDeck,
    categorizationMetadata,
    nowMs = Date.now(),
    cachedState = null,
    maxRecommendations = MAX_DAILY_RECOMMENDATIONS,
  } = params;

  const todayKey = formatLocalDateKey(nowMs);
  const activeDecks = decks.filter((d) => !d.deletedAt && !d.isArchived);
  const activeDecksById = new Map(activeDecks.map((d) => [d.id, d]));

  // Identify decks that have card-bearing child subdecks so we prefer specific subtopics over broad parent containers
  const parentsWithCardBearingChildren = new Set<string>();
  const childrenByParent = new Map<string, DeckEntity[]>();
  for (const d of activeDecks) {
    if (d.parentDeckId && activeDecksById.has(d.parentDeckId)) {
      const list = childrenByParent.get(d.parentDeckId);
      if (list) list.push(d);
      else childrenByParent.set(d.parentDeckId, [d]);
    }
  }
  const hasCardInSubtreeCache = new Map<string, boolean>();
  const hasCardsInSubtree = (deckId: string, visiting = new Set<string>()): boolean => {
    if (hasCardInSubtreeCache.has(deckId)) return hasCardInSubtreeCache.get(deckId)!;
    if (visiting.has(deckId)) return false;
    visiting.add(deckId);
    let result = (cardsByDeck.get(deckId)?.length ?? 0) > 0;
    if (!result) {
      for (const child of childrenByParent.get(deckId) ?? []) {
        if (hasCardsInSubtree(child.id, visiting)) {
          result = true;
          break;
        }
      }
    }
    visiting.delete(deckId);
    hasCardInSubtreeCache.set(deckId, result);
    return result;
  };
  for (const d of activeDecks) {
    const children = childrenByParent.get(d.id) ?? [];
    if (children.some((c) => hasCardsInSubtree(c.id))) {
      parentsWithCardBearingChildren.add(d.id);
    }
  }

  const decksWithDirectCards = activeDecks.filter((d) => (cardsByDeck.get(d.id)?.length ?? 0) > 0);

  // Strict subtopic preference:
  // 1. Leaf studyable subtopic decks (not a Program/Course container, not a parent of card-bearing subdecks, not a main deck)
  const specificSubtopicDecks = decksWithDirectCards.filter((d) => {
    if (parentsWithCardBearingChildren.has(d.id)) return false;
    const rec = categorizationMetadata.records[d.id];
    const lvl = rec?.assignedLevel;
    if (lvl === 'PROGRAM' || lvl === 'COURSE') return false;
    if (lvl === 'SUBTOPIC' || lvl === 'SPECIFIC_LEARNING_AREA' || lvl === 'MAJOR_TOPIC') return true;
    return !d.isMainDeck;
  });

  // Fallback only if library has no nested/classified subtopics at all
  const eligibleDecks =
    specificSubtopicDecks.length > 0
      ? specificSubtopicDecks
      : decksWithDirectCards.filter((d) => !parentsWithCardBearingChildren.has(d.id));
  const eligibleIdSet = new Set(eligibleDecks.map((d) => d.id));

  // Fast path: reuse today's persisted recommendations so they stay stable all day without re-scoring the whole DB
  if (cachedState && cachedState.dateKey === todayKey && cachedState.recommendedDeckIds.length > 0) {
    const validIds = cachedState.recommendedDeckIds.filter((id) => eligibleIdSet.has(id));
    if (validIds.length > 0) {
      const hydrated: ReviewRecommendationItem[] = [];
      for (const deckId of validIds.slice(0, maxRecommendations)) {
        const deck = activeDecksById.get(deckId);
        if (!deck) continue;
        const evaluated = evaluateSubtopicDeck(
          deck,
          cardsByDeck.get(deckId) ?? [],
          historyByDeck.get(deckId) ?? [],
          nowMs,
          true,
        );
        if (evaluated) {
          hydrated.push(evaluated.item);
        }
      }
      if (hydrated.length > 0) {
        return {
          recommendations: hydrated,
          nextCache: {
            dateKey: todayKey,
            recommendedDeckIds: hydrated.map((r) => r.deckId),
            historyByDate: pruneHistoryByDate(
              { ...cachedState.historyByDate, [todayKey]: hydrated.map((r) => r.deckId) },
              todayKey,
            ),
          },
        };
      }
    }
  }

  // New day (or first calculation): score all eligible subtopics from actual performance data
  const candidates: ScoredSubtopicCandidate[] = [];
  for (const deck of eligibleDecks) {
    const scored = evaluateSubtopicDeck(
      deck,
      cardsByDeck.get(deck.id) ?? [],
      historyByDeck.get(deck.id) ?? [],
      nowMs,
      false,
    );
    if (scored) {
      candidates.push(scored);
    }
  }

  // Build recent recommendation appearance counts from prior days (strictly < todayKey)
  const priorHistory = cachedState?.historyByDate ?? {};
  const priorDayKeys = Object.keys(priorHistory)
    .filter((k) => k < todayKey)
    .sort()
    .slice(-3); // Look back 3 recent active days
  const yesterdayKey = priorDayKeys.length > 0 ? priorDayKeys[priorDayKeys.length - 1] : null;

  const recentAppearances = new Map<string, number>();
  const shownMostRecently = new Set<string>();
  for (const dayKey of priorDayKeys) {
    for (const id of priorHistory[dayKey] ?? []) {
      recentAppearances.set(id, (recentAppearances.get(id) ?? 0) + 1);
      if (dayKey === yesterdayKey) {
        shownMostRecently.add(id);
      }
    }
  }

  const hasAlternativePool = candidates.length > maxRecommendations;

  const ranked = candidates
    .map((candidate) => {
      const id = candidate.item.deckId;
      const recentCount = recentAppearances.get(id) ?? 0;
      const wasMostRecent = shownMostRecently.has(id);

      let rotationFactor = 1.0;
      if (hasAlternativePool && recentCount > 0) {
        if (candidate.isCriticallyUrgent) {
          // Persistent difficulties stay eligible, with gentle damping after 2+ recent days so other weak subtopics rotate in
          rotationFactor = recentCount >= 2 ? 0.72 : wasMostRecent ? 0.86 : 0.94;
        } else {
          // Standard anti-repetition cooldown so recommendations don't stagnate day after day
          rotationFactor = wasMostRecent ? 0.52 : Math.max(0.58, 1.0 - recentCount * 0.22);
        }
      }

      // Deterministic daily tie-breaker (±1.5%) to break exact score ties without randomizing priority
      const hashUnit = (stableHash32(`${todayKey}::${id}`) % 1000) / 1000;
      const tieNudge = 0.985 + hashUnit * 0.03;
      const adjustedScore = candidate.baseScore * rotationFactor * tieNudge;

      return {
        adjustedScore,
        item: {
          ...candidate.item,
          priorityScore: Number(adjustedScore.toFixed(2)),
        },
      };
    })
    .sort((a, b) => {
      if (b.adjustedScore !== a.adjustedScore) return b.adjustedScore - a.adjustedScore;
      return a.item.subtopicTitle.localeCompare(b.item.subtopicTitle);
    })
    .slice(0, maxRecommendations)
    .map((r) => r.item);

  const chosenIds = ranked.map((r) => r.deckId);
  const nextHistory = pruneHistoryByDate(
    { ...priorHistory, [todayKey]: chosenIds },
    todayKey,
  );

  return {
    recommendations: ranked,
    nextCache: {
      dateKey: todayKey,
      recommendedDeckIds: chosenIds,
      historyByDate: nextHistory,
    },
  };
}

/**
 * Computes actionable Courses That Need More Attention and Major Topics That Need More Attention
 * from real hierarchical review performance. Requires >= MIN_REVIEWS_FOR_PERFORMANCE so unstudied
 * items never produce misleading warnings.
 */
function buildStudyAttentionGroups(params: {
  entriesById: Map<string, LazyHierarchyEntry>;
  cardsByDeck: Map<string, CardEntity[]>;
  historyByDeck: Map<string, ReviewHistoryEntity[]>;
  activeDecksById: Map<string, DeckEntity>;
  categorizationMetadata: HierarchicalCategorizationMetadata;
  nowMs: number;
}): {
  coursesNeedingAttention: CourseAttentionItem[];
  majorTopicsNeedingAttention: MajorTopicAttentionItem[];
} {
  const { entriesById, cardsByDeck, historyByDeck, activeDecksById, nowMs } = params;

  const collectScope = (deckIds: readonly string[]) => {
    const cards: CardEntity[] = [];
    const history: ReviewHistoryEntity[] = [];
    for (const did of deckIds) {
      const c = cardsByDeck.get(did);
      if (c) cards.push(...c);
      const h = historyByDeck.get(did);
      if (h) history.push(...h);
    }
    const metrics = computeScopeMetrics({ cards, reviewHistory: history, nowMs });
    const historyByCard = new Map<string, number>();
    let failedAttempts = 0;
    for (const h of history) {
      if (h.rating === 'AGAIN') {
        failedAttempts++;
        historyByCard.set(h.cardId, (historyByCard.get(h.cardId) ?? 0) + 1);
      }
    }
    let repeatedMistakeCards = 0;
    for (const card of cards) {
      if (
        (historyByCard.get(card.id) ?? 0) >= 2 ||
        card.lapses >= 2 ||
        card.status === 'RELEARNING'
      ) {
        repeatedMistakeCards++;
      }
    }
    return { metrics, failedAttempts, repeatedMistakeCards };
  };

  const coursesNeedingAttention: CourseAttentionItem[] = [];
  const majorTopicsNeedingAttention: MajorTopicAttentionItem[] = [];
  const seenCourseKeys = new Set<string>();
  const seenMajorTopicKeys = new Set<string>();

  for (const entry of entriesById.values()) {
    if (entry.level === 'COURSE') {
      const dedupeKey = `${entry.label.trim().toLowerCase()}::${entry.path.find((p) => p.level === 'PROGRAM')?.label.toLowerCase() ?? ''}`;
      if (seenCourseKeys.has(dedupeKey)) continue;
      seenCourseKeys.add(dedupeKey);

      const { metrics, failedAttempts } = collectScope(entry.deckIds);
      if (metrics.totalReviews < MIN_REVIEWS_FOR_PERFORMANCE || metrics.accuracyPercent === null) {
        continue;
      }

      const failRate = metrics.totalReviews > 0 ? failedAttempts / metrics.totalReviews : 0;
      const needsAttention =
        metrics.accuracyPercent < 78 ||
        (metrics.masteryPercent < 45 && metrics.accuracyPercent < 85) ||
        (failedAttempts >= 3 && failRate >= 0.22) ||
        (metrics.difficultCards >= 2 && metrics.accuracyPercent < 85) ||
        (metrics.improvementDeltaPercent !== null &&
          metrics.improvementDeltaPercent <= -10 &&
          metrics.accuracyPercent < 85);

      if (!needsAttention) continue;

      const severityScore =
        (100 - metrics.accuracyPercent) * 1.15 +
        (100 - metrics.masteryPercent) * 0.65 +
        Math.min(30, failedAttempts * 2.2) +
        Math.min(20, metrics.difficultCards * 3.0) +
        (metrics.improvementDeltaPercent !== null && metrics.improvementDeltaPercent < 0
          ? Math.min(15, Math.abs(metrics.improvementDeltaPercent) * 0.5)
          : 0);

      const learnedPercent =
        metrics.totalCards > 0 ? Math.round((metrics.learnedCards / metrics.totalCards) * 100) : 0;
      const reasonParts: string[] = [`${metrics.accuracyPercent}% accuracy`];
      if (failedAttempts > 0) reasonParts.push(`${failedAttempts} incorrect`);
      if (metrics.difficultCards > 0) reasonParts.push(`${metrics.difficultCards} difficult`);
      else reasonParts.push(`${learnedPercent}% learned`);

      const programTitle = entry.path.find((p) => p.level === 'PROGRAM')?.label ?? null;
      const resolvedDeckId =
        (entry.deckId && activeDecksById.has(entry.deckId) ? entry.deckId : null) ??
        entry.deckIds.find((id) => activeDecksById.has(id)) ??
        null;

      coursesNeedingAttention.push({
        id: `course-attn:${entry.id}`,
        nodeId: entry.id,
        deckId: resolvedDeckId,
        courseTitle: entry.label,
        programTitle,
        totalCards: metrics.totalCards,
        learnedCards: metrics.learnedCards,
        learnedPercent,
        masteryPercent: metrics.masteryPercent,
        accuracyPercent: metrics.accuracyPercent,
        totalReviews: metrics.totalReviews,
        failedAttempts,
        difficultCards: metrics.difficultCards,
        improvementDeltaPercent: metrics.improvementDeltaPercent,
        severityScore: Number(severityScore.toFixed(2)),
        reason: reasonParts.slice(0, 3).join(' · '),
      });
    } else if (entry.level === 'MAJOR_TOPIC') {
      const courseTitle = entry.path.find((p) => p.level === 'COURSE')?.label ?? null;
      const dedupeKey = `${(courseTitle ?? '').toLowerCase()}::${entry.label.trim().toLowerCase()}`;
      if (seenMajorTopicKeys.has(dedupeKey)) continue;
      seenMajorTopicKeys.add(dedupeKey);

      const { metrics, failedAttempts, repeatedMistakeCards } = collectScope(entry.deckIds);
      if (metrics.totalReviews < MIN_REVIEWS_FOR_PERFORMANCE || metrics.accuracyPercent === null) {
        continue;
      }

      const failRate = metrics.totalReviews > 0 ? failedAttempts / metrics.totalReviews : 0;
      const needsAttention =
        metrics.accuracyPercent < 78 ||
        repeatedMistakeCards >= 1 ||
        (metrics.difficultCards >= 1 && metrics.accuracyPercent < 85) ||
        (failedAttempts >= 2 && failRate >= 0.2) ||
        (metrics.improvementDeltaPercent !== null &&
          metrics.improvementDeltaPercent <= -10 &&
          metrics.accuracyPercent < 85);

      if (!needsAttention) continue;

      const severityScore =
        (100 - metrics.accuracyPercent) * 1.2 +
        Math.min(32, repeatedMistakeCards * 8.0) +
        Math.min(24, failedAttempts * 2.0) +
        (100 - metrics.masteryPercent) * 0.5 +
        (metrics.improvementDeltaPercent !== null && metrics.improvementDeltaPercent < 0
          ? Math.min(15, Math.abs(metrics.improvementDeltaPercent) * 0.5)
          : 0);

      const learnedPercent =
        metrics.totalCards > 0 ? Math.round((metrics.learnedCards / metrics.totalCards) * 100) : 0;
      const reasonParts: string[] = [`${metrics.accuracyPercent}% accuracy`];
      if (repeatedMistakeCards > 0) {
        reasonParts.push(
          `${repeatedMistakeCards} recurring mistake${repeatedMistakeCards === 1 ? '' : 's'}`,
        );
      } else if (failedAttempts > 0) {
        reasonParts.push(`${failedAttempts} incorrect`);
      }
      reasonParts.push(`${metrics.totalReviews} reviews`);

      const resolvedDeckId =
        (entry.deckId && activeDecksById.has(entry.deckId) ? entry.deckId : null) ??
        entry.deckIds.find((id) => activeDecksById.has(id)) ??
        null;

      majorTopicsNeedingAttention.push({
        id: `topic-attn:${entry.id}`,
        nodeId: entry.id,
        deckId: resolvedDeckId,
        majorTopicTitle: entry.label,
        courseTitle,
        totalCards: metrics.totalCards,
        learnedCards: metrics.learnedCards,
        learnedPercent,
        masteryPercent: metrics.masteryPercent,
        accuracyPercent: metrics.accuracyPercent,
        totalReviews: metrics.totalReviews,
        failedAttempts,
        repeatedMistakeCards,
        difficultCards: metrics.difficultCards,
        improvementDeltaPercent: metrics.improvementDeltaPercent,
        severityScore: Number(severityScore.toFixed(2)),
        reason: reasonParts.slice(0, 3).join(' · '),
      });
    }
  }

  coursesNeedingAttention.sort((a, b) => {
    if (b.severityScore !== a.severityScore) return b.severityScore - a.severityScore;
    if (a.accuracyPercent !== b.accuracyPercent) return a.accuracyPercent - b.accuracyPercent;
    return a.courseTitle.localeCompare(b.courseTitle);
  });

  majorTopicsNeedingAttention.sort((a, b) => {
    if (b.severityScore !== a.severityScore) return b.severityScore - a.severityScore;
    if (b.repeatedMistakeCards !== a.repeatedMistakeCards) {
      return b.repeatedMistakeCards - a.repeatedMistakeCards;
    }
    return a.majorTopicTitle.localeCompare(b.majorTopicTitle);
  });

  return {
    coursesNeedingAttention: coursesNeedingAttention.slice(0, 8),
    majorTopicsNeedingAttention: majorTopicsNeedingAttention.slice(0, 8),
  };
}

export { formatHierarchyPath };


