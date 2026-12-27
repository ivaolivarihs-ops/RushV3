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

export interface CollectionAnalyticsReport {
  overall: ScopeAnalyticsMetrics;
  coursesOverview: DeckMasteryOverviewItem[];
  topicsOverview: DeckMasteryOverviewItem[];
  hierarchyRoots: HierarchyAnalyticsNode[];
  hierarchyIndex: LazyHierarchyIndex;
  nodeIndex: Map<string, HierarchyAnalyticsNode>;
  strengths: DeckMasteryOverviewItem[];
  weaknesses: DeckMasteryOverviewItem[];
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
 * Computes FSRS-6 power-law retrievability R(t, S) = (1 + (19/81) * (t / S))^-0.5
 * for a reviewed card with positive stability.
 */
export function computeCardRetrievability(card: CardEntity, nowMs: number): number | null {
  if (card.stability <= 0 || card.lastReviewedAt === null) return null;
  const elapsedDays = Math.max(0, (nowMs - card.lastReviewedAt) / DAY_MS);
  const retrievability = Math.pow(1 + (19 / 81) * (elapsedDays / card.stability), -0.5);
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

  // Filter and sort history for these cards chronologically
  const scopedHistory = reviewHistory
    .filter((h) => !h.deletedAt && cardIdSet.has(h.cardId) && Number.isFinite(h.reviewedAt))
    .sort((a, b) => a.reviewedAt - b.reviewedAt);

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
      if (card.dueAt === null || card.dueAt <= nowMs) dueCards++;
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
): CollectionAnalyticsReport {
  const categorizationMetadata = reconcileCategorizationMetadata(collection, { nowMs });
  const activeDecks = collection.decks.filter((d) => !d.deletedAt && !d.isArchived);
  const activeDeckIds = new Set(activeDecks.map((d) => d.id));
  const activeCards = collection.cards.filter((c) => !c.deletedAt && activeDeckIds.has(c.deckId));
  const activeHistory = collection.reviewHistory.filter((h) => !h.deletedAt);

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

  const cardsForDeckScope = (deckIds: readonly string[]): CardEntity[] => {
    const scoped: CardEntity[] = [];
    for (const id of deckIds) {
      const list = cardsByDeck.get(id);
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
    const descendantIds = collectDescendantDeckIds(deck.id, activeDecks);
    const scopeCards = cardsForDeckScope(descendantIds);
    const metrics = computeScopeMetrics({
      cards: scopeCards,
      reviewHistory: activeHistory,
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
      for (const id of collectDescendantDeckIds(d.id, activeDecks)) {
        scopeDeckIdSet.add(id);
      }
    }
    const scopeIds = Array.from(scopeDeckIdSet);
    const metrics = computeScopeMetrics({
      cards: cardsForDeckScope(scopeIds),
      reviewHistory: activeHistory,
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

    const deckDescendantIds = collectDescendantDeckIds(deck.id, activeDecks);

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

  const historyByDeck = new Map<string, ReviewHistoryEntity[]>();
  for (const h of activeHistory) {
    const list = historyByDeck.get(h.deckId);
    if (list) list.push(h);
    else historyByDeck.set(h.deckId, [h]);
  }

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

  // --- 3. Strengths & Weaknesses (strictly grounded in real reviewed items) ---
  const allTopicItems = topicsOverview.length > 0 ? topicsOverview : coursesOverview;
  const strengths = sortDeckMasteryItems(
    allTopicItems.filter((item) => item.metrics.strengthStatus === 'STRENGTH'),
    'HIGHEST_MASTERY',
  );
  const weaknesses = sortDeckMasteryItems(
    allTopicItems.filter((item) => item.metrics.strengthStatus === 'NEEDS_REVIEW'),
    'LOWEST_MASTERY',
  );

  return {
    overall,
    coursesOverview: sortDeckMasteryItems(coursesOverview, 'HIGHEST_MASTERY'),
    topicsOverview: sortDeckMasteryItems(topicsOverview, 'HIGHEST_MASTERY'),
    hierarchyRoots,
    hierarchyIndex,
    nodeIndex,
    strengths,
    weaknesses,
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

export { formatHierarchyPath };

