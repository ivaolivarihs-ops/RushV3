import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownUp,
  BookOpen,
  ChevronRight,
  FolderOpen,
  FolderPlus,
  Layers,
  Pencil,
  Pin,
  Sparkles,
  TrendingDown,
} from 'lucide-react';
import {
  type CategoryEntity,
  type CategoryLevel,
  type DeckEntity,
  type RushCollection,
} from '../types/rush';
import {
  HIERARCHY_BATCH_SIZE,
  MIN_REVIEWS_FOR_PERFORMANCE,
  buildCollectionAnalyticsReport,
  computeHierarchyChildrenBatch,
  findHierarchyNode,
  loadDailyRecommendationCache,
  popHierarchyModalNode,
  pushHierarchyModalNode,
  reconcileHierarchyModalStack,
  saveDailyRecommendationCache,
  type CourseAttentionItem,
  type DailyRecommendationCacheState,
  type HierarchyAnalyticsNode,
  type HierarchyChildrenBatch,
  type MajorTopicAttentionItem,
  type ReviewRecommendationItem,
} from '../utils/analyticsEngine';
import { CreateCategoryModal } from './DeckModals';
import {
  HIERARCHY_LEVEL_ACCENTS,
  NestedCategoryModalStack,
  formatSubcategoryCount,
} from './NestedCategoryModalStack';
import { AdaptiveFitText } from './AdaptiveFitText';
import { StudyHeatmap } from './StudyHeatmap';

interface StatisticsViewProps {
  collection: RushCollection;
  onOpenDeck: (deckId: string) => void;
  onCategorizeDeck: (deck: DeckEntity) => void;
  onTogglePinDeck?: (deckId: string) => void;
  onTogglePinCategory?: (categoryId: string) => void;
  onCreateCategory?: (name: string, level: CategoryLevel, parentId: string | null) => CategoryEntity;
}

function formatPercent(val: number | null): string {
  return val === null ? '—' : `${val}%`;
}

function formatDelta(val: number | null): string {
  if (val === null) return '—';
  if (val > 0) return `+${val}%`;
  return `${val}%`;
}

function slugTestId(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function DualConcentricRing({
  learnedPercent,
  difficultPercent,
}: {
  learnedPercent: number;
  difficultPercent: number;
}) {
  const outerR = 20;
  const innerR = 13;
  const outerC = 2 * Math.PI * outerR;
  const innerC = 2 * Math.PI * innerR;
  const outerDash = (Math.max(0, Math.min(100, learnedPercent)) / 100) * outerC;
  const innerDash = (Math.max(0, Math.min(100, difficultPercent)) / 100) * innerC;

  return (
    <svg
      width="50"
      height="50"
      viewBox="0 0 50 50"
      className="shrink-0 -rotate-90"
      aria-hidden="true"
    >
      <circle
        cx="25"
        cy="25"
        r={outerR}
        fill="none"
        stroke="color-mix(in srgb, var(--rush-on-surface) 14%, transparent)"
        strokeWidth="4.5"
      />
      {outerDash > 0 && (
        <circle
          cx="25"
          cy="25"
          r={outerR}
          fill="none"
          stroke="var(--rush-known)"
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={`${outerDash} ${outerC}`}
        />
      )}
      <circle
        cx="25"
        cy="25"
        r={innerR}
        fill="none"
        stroke="color-mix(in srgb, var(--rush-on-surface) 14%, transparent)"
        strokeWidth="4.5"
      />
      {innerDash > 0 && (
        <circle
          cx="25"
          cy="25"
          r={innerR}
          fill="none"
          stroke="#f87171"
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={`${innerDash} ${innerC}`}
        />
      )}
    </svg>
  );
}

function StatMetricBox({
  label,
  value,
  detail,
  accentClass = '',
  className = '',
}: {
  label: string;
  value: string;
  detail: string;
  accentClass?: string;
  className?: string;
}) {
  return (
    <div
      data-testid={`stat-metric-${slugTestId(label)}`}
      className={`rounded-2xl p-3.5 sm:p-4 rush-card min-h-[6.5rem] h-full flex flex-col justify-between gap-1.5 min-w-0 ${className}`}
    >
      <AdaptiveFitText
        text={label}
        maxFontSize={11}
        minFontSize={9.5}
        maxLines={2}
        allowEllipsis={false}
        className="font-semibold uppercase tracking-wide"
        style={{ color: 'var(--rush-on-muted)' }}
      />
      <AdaptiveFitText
        text={value}
        maxFontSize={24}
        minFontSize={16}
        maxLines={1}
        allowEllipsis={false}
        className={`font-bold tabular-nums tracking-tight ${accentClass}`}
      />
      <AdaptiveFitText
        text={detail}
        maxFontSize={11}
        minFontSize={9.5}
        maxLines={3}
        allowEllipsis={false}
        className="tabular-nums"
        style={{ color: 'var(--rush-on-muted)' }}
      />
    </div>
  );
}

interface ProgramProgressCardProps {
  node: HierarchyAnalyticsNode;
  deckEntity: DeckEntity | null;
  onPrimaryAction: (node: HierarchyAnalyticsNode, deckEntity: DeckEntity | null) => void;
  onOpenDeck: (deckId: string) => void;
  onCategorizeDeck: (deck: DeckEntity) => void;
  onPinAction?: (node: HierarchyAnalyticsNode, deckEntity: DeckEntity | null) => void;
  canPin: boolean;
}

const PROGRAM_RENDER_BATCH_SIZE = 30;

const ProgramProgressCard = React.memo(function ProgramProgressCard({
  node,
  deckEntity,
  onPrimaryAction,
  onOpenDeck,
  onCategorizeDeck,
  onPinAction,
  canPin,
}: ProgramProgressCardProps) {
  const hasChildren = node.childCount > 0;
  const percent = Math.max(0, Math.min(100, node.metrics.masteryPercent));
  const visual = HIERARCHY_LEVEL_ACCENTS[node.level] ?? HIERARCHY_LEVEL_ACCENTS.UNCLASSIFIED;
  const subLabel = hasChildren
    ? formatSubcategoryCount(node.level, node.childCount)
    : visual.shortLabel;

  return (
    <div
      data-testid={`hierarchy-node-${slugTestId(node.label)}`}
      data-level={node.level}
      className="rush-program-item relative px-4 sm:px-5 py-3.5 w-full min-w-0 flex flex-col gap-2"
    >
      {/* Top Row: Clean unboxed level dot + subcategory count + compact icon actions */}
      <div className="flex items-center justify-between gap-2 min-h-[1.5rem] shrink-0">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: visual.accent }}
            aria-hidden="true"
          />
          <span
            className="text-[0.6875rem] font-semibold tracking-tight tabular-nums leading-snug"
            style={{ color: visual.accent }}
          >
            {subLabel}
          </span>
          {node.isPinned && (
            <span
              className="text-[0.625rem] font-semibold uppercase tracking-wide shrink-0"
              style={{ color: visual.accent }}
            >
              · Pinned
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {canPin && onPinAction && (
            <button
              type="button"
              onClick={() => onPinAction(node, deckEntity)}
              aria-label={node.isPinned ? `Unpin ${node.label}` : `Pin ${node.label}`}
              title={node.isPinned ? 'Unpin' : 'Pin'}
              className="w-6.5 h-6.5 rounded-md inline-flex items-center justify-center hover:opacity-80"
              style={{
                color: node.isPinned ? visual.accent : 'var(--rush-on-muted)',
              }}
            >
              <Pin className={`w-3.5 h-3.5 ${node.isPinned ? 'fill-current' : ''}`} />
            </button>
          )}
          {deckEntity && (
            <>
              <button
                type="button"
                onClick={() => onCategorizeDeck(deckEntity)}
                aria-label={`Edit category for ${node.label}`}
                title="Edit Deck Category"
                className="w-6.5 h-6.5 rounded-md inline-flex items-center justify-center hover:opacity-80"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onOpenDeck(deckEntity.id)}
                aria-label={`Open deck ${node.label}`}
                title="Open Deck"
                className="w-6.5 h-6.5 rounded-md inline-flex items-center justify-center hover:opacity-80"
                style={{ color: 'var(--rush-primary)' }}
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Primary Clickable Body: Zero-reflow Title + Stats + Progress Bar */}
      <button
        type="button"
        onClick={() => onPrimaryAction(node, deckEntity)}
        data-testid={`hierarchy-open-${slugTestId(node.label)}`}
        className="w-full min-h-0 flex flex-col gap-2 text-left focus:outline-none group"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 min-w-0">
          <div className="min-w-0 flex-1 text-[0.9375rem] font-bold tracking-tight leading-snug rush-word-wrap">
            {node.label}
          </div>
          <span className="text-xs sm:text-sm font-bold tabular-nums shrink-0">
            {percent}% mastery
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span
            className="text-xs font-medium tabular-nums"
            style={{ color: 'var(--rush-on-muted)' }}
          >
            {node.metrics.totalCards} {node.metrics.totalCards === 1 ? 'card' : 'cards'} · {node.metrics.learnedCards} mastered
          </span>
          <div className="inline-flex items-center gap-1.5 text-[0.6875rem] font-bold tabular-nums leading-none whitespace-nowrap shrink-0">
            <span style={{ color: 'var(--rush-new)' }} title="New cards">{node.metrics.newCards}</span>
            <span style={{ color: 'var(--rush-on-muted)', opacity: 0.45 }}>·</span>
            <span style={{ color: 'var(--rush-amber)' }} title="Learning cards">{node.metrics.learningCards}</span>
            <span style={{ color: 'var(--rush-on-muted)', opacity: 0.45 }}>·</span>
            <span style={{ color: 'var(--rush-known)' }} title="Review cards">{node.metrics.learnedCards}</span>
          </div>
        </div>

        <div className="flex items-center gap-3 pt-0.5">
          <div
            className="h-1.5 flex-1 rounded-full overflow-hidden"
            style={{ backgroundColor: 'color-mix(in srgb, var(--rush-on-surface) 10%, transparent)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${percent}%`, backgroundColor: visual.accent }}
            />
          </div>
          {hasChildren && (
            <span
              className="inline-flex items-center gap-0.5 text-[0.6875rem] font-semibold shrink-0 transition-transform group-hover:translate-x-0.5"
              style={{ color: visual.accent }}
            >
              <span>Explore</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          )}
        </div>
      </button>
    </div>
  );
});

function RecommendationRow({
  rec,
  onOpenDeck,
}: {
  rec: ReviewRecommendationItem;
  onOpenDeck: (deckId: string) => void;
}) {
  return (
    <div
      data-testid={`recommendation-item-${slugTestId(rec.subtopicTitle)}`}
      className="rounded-xl px-3.5 py-3 flex flex-col sm:flex-row sm:items-center gap-3 transition-opacity hover:opacity-90 cursor-pointer"
      style={{ backgroundColor: 'var(--rush-surface-2)' }}
      onClick={() => onOpenDeck(rec.deckId)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenDeck(rec.deckId);
        }
      }}
    >
      <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
        <DualConcentricRing
          learnedPercent={rec.learnedPercent}
          difficultPercent={rec.difficultPercent}
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div
            data-testid="recommendation-subtopic-title"
            className="text-sm font-semibold leading-snug rush-word-wrap"
          >
            {rec.subtopicTitle}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.6875rem] tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: 'var(--rush-known)' }} />
              Learned {rec.learnedPercent}%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full inline-block bg-rose-400" />
              Difficult {rec.difficultPercent}%
            </span>
          </div>
          <div className="text-[0.6875rem] leading-snug rush-word-wrap" style={{ color: 'var(--rush-on-muted)' }}>
            {rec.reason}
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpenDeck(rec.deckId);
        }}
        className="self-end sm:self-center shrink-0 min-h-[2rem] py-1.5 px-3.5 rounded-xl rush-gloss-btn text-xs font-semibold hover:opacity-85 transition-opacity"
      >
        Review
      </button>
    </div>
  );
}

function CourseAttentionCard({
  item,
  onSelect,
}: {
  item: CourseAttentionItem;
  onSelect: () => void;
}) {
  const accuracy = item.accuracyPercent;
  const barColor = accuracy < 60 ? '#f87171' : accuracy < 75 ? '#fbbf24' : 'var(--rush-known)';
  return (
    <button
      type="button"
      data-testid={`course-attention-${slugTestId(item.courseTitle)}`}
      onClick={onSelect}
      className="w-full rounded-xl px-3.5 py-3 text-left space-y-2 transition-opacity hover:opacity-85"
      style={{ backgroundColor: 'var(--rush-surface-2)' }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="text-[0.8125rem] font-semibold leading-snug rush-word-wrap">{item.courseTitle}</div>
          {item.programTitle && (
            <div className="text-[0.6875rem] leading-snug break-normal [overflow-wrap:break-word]" style={{ color: 'var(--rush-on-muted)' }}>
              {item.programTitle}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0 tabular-nums">
          <span className="text-xs font-bold" style={{ color: barColor }}>
            {accuracy}% acc
          </span>
          <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--rush-on-muted)' }} />
        </div>
      </div>

      <div
        className="h-1.5 w-full rounded-full overflow-hidden"
        style={{ backgroundColor: 'color-mix(in srgb, var(--rush-on-surface) 10%, transparent)' }}
      >
        <div
          className="h-full rounded-full"
          style={{ width: `${Math.max(4, Math.min(100, accuracy))}%`, backgroundColor: barColor }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[0.6875rem] tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
        <span className="leading-snug break-normal [overflow-wrap:break-word]">{item.reason}</span>
        <span className="shrink-0">{item.masteryPercent}% mastered</span>
      </div>
    </button>
  );
}

function MajorTopicAttentionCard({
  item,
  onSelect,
}: {
  item: MajorTopicAttentionItem;
  onSelect: () => void;
}) {
  const accuracy = item.accuracyPercent;
  const barColor = accuracy < 60 ? '#f87171' : accuracy < 75 ? '#fbbf24' : 'var(--rush-known)';
  return (
    <button
      type="button"
      data-testid={`major-topic-attention-${slugTestId(item.majorTopicTitle)}`}
      onClick={onSelect}
      className="w-full rounded-xl px-3.5 py-3 text-left space-y-2 transition-opacity hover:opacity-85"
      style={{ backgroundColor: 'var(--rush-surface-2)' }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          {item.courseTitle && (
            <div
              className="text-[0.6875rem] font-medium leading-snug break-normal [overflow-wrap:break-word]"
              style={{ color: 'var(--rush-primary)' }}
            >
              {item.courseTitle}
            </div>
          )}
          <div className="text-[0.8125rem] font-semibold leading-snug rush-word-wrap">
            {item.majorTopicTitle}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0 tabular-nums">
          <span className="text-xs font-bold" style={{ color: barColor }}>
            {accuracy}% acc
          </span>
          <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--rush-on-muted)' }} />
        </div>
      </div>

      <div
        className="h-1.5 w-full rounded-full overflow-hidden"
        style={{ backgroundColor: 'color-mix(in srgb, var(--rush-on-surface) 10%, transparent)' }}
      >
        <div
          className="h-full rounded-full"
          style={{ width: `${Math.max(4, Math.min(100, accuracy))}%`, backgroundColor: barColor }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[0.6875rem] tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
        <span className="leading-snug break-normal [overflow-wrap:break-word]">{item.reason}</span>
        <span className="shrink-0">{item.masteryPercent}% mastered</span>
      </div>
    </button>
  );
}

export function StatisticsView({
  collection,
  onOpenDeck,
  onCategorizeDeck,
  onTogglePinDeck,
  onTogglePinCategory,
  onCreateCategory,
}: StatisticsViewProps) {
  const [sortOrder, setSortOrder] = useState<'highest' | 'lowest'>('highest');
  const [showCreateCategory, setShowCreateCategory] = useState(false);
  const [visibleProgramCount, setVisibleProgramCount] = useState(PROGRAM_RENDER_BATCH_SIZE);
  const [dailyCache, setDailyCache] = useState<DailyRecommendationCacheState | null>(() =>
    loadDailyRecommendationCache(),
  );
  const lastSavedCacheKeyRef = useRef<string | null>(
    dailyCache ? `${dailyCache.dateKey}:${dailyCache.recommendedDeckIds.join(',')}` : null,
  );

  // Nested modal drill-down navigation stack (Program -> Course -> Major Topic -> Subtopic -> Specific Learning Area)
  const [modalStack, setModalStack] = useState<HierarchyAnalyticsNode[]>([]);
  // Persistent per-parent child cache across Back/Forward modal navigation (reconciled only when hierarchyIndex changes)
  const [loadedChildrenByParent, setLoadedChildrenByParent] = useState<
    Record<string, HierarchyChildrenBatch>
  >({});

  const report = useMemo(
    () => buildCollectionAnalyticsReport(collection, undefined, dailyCache),
    [collection, dailyCache],
  );

  // Persist today's calculated daily recommendation state once per day (avoid repetitive writes/recalculations)
  useEffect(() => {
    const nextState = report.dailyRecommendationState;
    const signature = `${nextState.dateKey}:${nextState.recommendedDeckIds.join(',')}`;
    if (signature !== lastSavedCacheKeyRef.current) {
      lastSavedCacheKeyRef.current = signature;
      saveDailyRecommendationCache(nextState);
      setDailyCache(nextState);
    }
  }, [report.dailyRecommendationState]);

  const decksById = useMemo(
    () => new Map(collection.decks.filter((d) => !d.deletedAt).map((d) => [d.id, d])),
    [collection.decks],
  );
  const activeDeckIds = useMemo(
    () => new Set(collection.decks.filter((d) => !d.deletedAt && !d.isArchived).map((d) => d.id)),
    [collection.decks],
  );
  const activeCardsCount = useMemo(
    () => collection.cards.filter((c) => !c.deletedAt && activeDeckIds.has(c.deckId)).length,
    [collection.cards, activeDeckIds],
  );
  const heatmapHistory = useMemo(
    () =>
      collection.reviewHistory.filter(
        (h) => !h.deletedAt && (!h.reviewType || h.reviewType === 'SCHEDULED') && activeDeckIds.has(h.deckId),
      ),
    [collection.reviewHistory, activeDeckIds],
  );

  // Live-reconcile any open modals and cached parent batches whenever the collection/hierarchyIndex updates
  useEffect(() => {
    setModalStack((prev) => reconcileHierarchyModalStack(prev, report.hierarchyIndex));
    setLoadedChildrenByParent((prev) => {
      const cachedParentIds = Object.keys(prev);
      if (cachedParentIds.length === 0) return prev;
      const next: Record<string, HierarchyChildrenBatch> = {};
      for (const parentId of cachedParentIds) {
        if (!report.hierarchyIndex.entriesById.has(parentId)) continue;
        const previousCount = prev[parentId]?.items.length ?? HIERARCHY_BATCH_SIZE;
        const batchSize = Math.max(HIERARCHY_BATCH_SIZE, previousCount);
        next[parentId] = computeHierarchyChildrenBatch(
          report.hierarchyIndex,
          parentId,
          0,
          batchSize,
        );
      }
      return next;
    });
  }, [report.hierarchyIndex]);

  const ensureChildrenLoaded = useCallback(
    (parentId: string) => {
      setLoadedChildrenByParent((cur) => {
        if (cur[parentId]) return cur;
        return {
          ...cur,
          [parentId]: computeHierarchyChildrenBatch(
            report.hierarchyIndex,
            parentId,
            0,
            HIERARCHY_BATCH_SIZE,
          ),
        };
      });
    },
    [report.hierarchyIndex],
  );

  const handlePushModalNode = useCallback(
    (node: HierarchyAnalyticsNode) => {
      setModalStack((prev) => pushHierarchyModalNode(prev, node));
      ensureChildrenLoaded(node.id);
    },
    [ensureChildrenLoaded],
  );

  const handleNavigateToPath = useCallback(
    (nodes: HierarchyAnalyticsNode[]) => {
      if (nodes.length === 0) return;
      setModalStack(nodes);
      const target = nodes[nodes.length - 1];
      if (target) ensureChildrenLoaded(target.id);
    },
    [ensureChildrenLoaded],
  );

  const handleJumpToStackIndex = useCallback(
    (targetIndex: number) => {
      setModalStack((prev) => {
        if (targetIndex < 0 || targetIndex >= prev.length) return prev;
        const sliced = prev.slice(0, targetIndex + 1);
        const target = sliced[sliced.length - 1];
        if (target) ensureChildrenLoaded(target.id);
        return sliced;
      });
    },
    [ensureChildrenLoaded],
  );

  const handlePopModal = useCallback(() => {
    setModalStack((prev) => popHierarchyModalNode(prev));
  }, []);

  const handleCloseAllModals = useCallback(() => {
    setModalStack([]);
  }, []);

  const handleLoadMoreChildren = useCallback(
    (parentId: string) => {
      setLoadedChildrenByParent((cur) => {
        const existing = cur[parentId];
        if (existing && !existing.hasMore) return cur;
        const offset = existing?.items.length ?? 0;
        const nextBatch = computeHierarchyChildrenBatch(
          report.hierarchyIndex,
          parentId,
          offset,
          HIERARCHY_BATCH_SIZE,
        );
        const existingIds = new Set((existing?.items ?? []).map((i) => i.id));
        const appended = nextBatch.items.filter((i) => !existingIds.has(i.id));
        const merged = [...(existing?.items ?? []), ...appended];
        return {
          ...cur,
          [parentId]: {
            items: merged,
            totalCount: nextBatch.totalCount,
            hasMore: merged.length < nextBatch.totalCount,
          },
        };
      });
    },
    [report.hierarchyIndex],
  );

  const handleOpenAttentionTarget = useCallback(
    (nodeId: string | null, deckId: string | null) => {
      const node = nodeId ? findHierarchyNode(report.hierarchyIndex, nodeId) : null;
      if (node && node.childCount > 0) {
        const stackNodes: HierarchyAnalyticsNode[] = [];
        for (const segment of node.path) {
          const fresh = findHierarchyNode(report.hierarchyIndex, segment.id);
          if (fresh) stackNodes.push(fresh);
        }
        if (stackNodes.length > 0) {
          handleNavigateToPath(stackNodes);
          return;
        }
      }
      if (deckId) {
        onOpenDeck(deckId);
      } else if (node?.deckId) {
        onOpenDeck(node.deckId);
      }
    },
    [handleNavigateToPath, onOpenDeck, report.hierarchyIndex],
  );

  const handleProgramPrimaryAction = useCallback(
    (node: HierarchyAnalyticsNode, deckEntity: DeckEntity | null) => {
      if (node.childCount > 0) {
        handlePushModalNode(node);
      } else if (deckEntity) {
        onOpenDeck(deckEntity.id);
      }
    },
    [handlePushModalNode, onOpenDeck],
  );

  const handleProgramPinAction = useCallback(
    (node: HierarchyAnalyticsNode, deckEntity: DeckEntity | null) => {
      if (deckEntity && onTogglePinDeck) {
        onTogglePinDeck(deckEntity.id);
      } else if (node.categoryId && onTogglePinCategory) {
        onTogglePinCategory(node.categoryId);
      }
    },
    [onTogglePinDeck, onTogglePinCategory],
  );

  // Pre-sorted top-level Programs from the analytics engine (zero render-time sorting)
  const sortedRoots =
    sortOrder === 'highest' ? report.programRootsHighest : report.programRootsLowest;
  const visibleRoots = useMemo(
    () => sortedRoots.slice(0, visibleProgramCount),
    [sortedRoots, visibleProgramCount],
  );

  return (
    <div className="px-4 sm:px-6 py-6 max-w-5xl mx-auto space-y-6 pb-24">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Statistics &amp; Mastery</h1>
          <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
            Real FSRS mastery, accuracy, retention, and categorical learning progress across your collection.
          </p>
        </div>
        <div className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
          {report.overall.totalReviews} reviews · {report.overall.studiedCards}/{report.overall.totalCards} cards covered
        </div>
      </div>

      {/* Top KPI Grid — equal fixed-height boxes with zero-reflow typography */}
      <section
        aria-label="Collection summary metrics"
        className="grid grid-cols-2 sm:grid-cols-5 gap-3"
      >
        <StatMetricBox
          label="Mastery"
          value={`${report.overall.masteryPercent}%`}
          detail={`${report.overall.learnedCards} in review stage`}
        />
        <StatMetricBox
          label="Accuracy"
          value={formatPercent(report.overall.accuracyPercent)}
          detail={`${report.overall.totalReviews} total reviews`}
        />
        <StatMetricBox
          label="Retention"
          value={formatPercent(report.overall.retentionPercent)}
          detail={
            report.overall.averageStabilityDays !== null
              ? `Avg ${report.overall.averageStabilityDays}d stability`
              : 'No scheduled stability'
          }
        />
        <StatMetricBox
          label="Coverage"
          value={`${report.overall.coveragePercent}%`}
          detail={`${report.overall.studiedCards}/${report.overall.totalCards} cards studied`}
        />
        <StatMetricBox
          label="Improvement"
          value={formatDelta(report.overall.improvementDeltaPercent)}
          detail="Recent vs earlier"
          className="col-span-2 sm:col-span-1"
          accentClass={
            (report.overall.improvementDeltaPercent ?? 0) > 0
              ? 'text-emerald-600 dark:text-emerald-400'
              : (report.overall.improvementDeltaPercent ?? 0) < 0
                ? 'text-rose-600 dark:text-rose-400'
                : ''
          }
        />
      </section>

      {/* Study Activity Heatmap */}
      <StudyHeatmap
        reviewHistory={heatmapHistory}
        totalCardsInCollection={activeCardsCount}
        className="rush-stats-section"
      />

      {/* Recommended to Review — Exact Subtopic Titles, Daily Recalculated & Persisted */}
      <section
        aria-label="Recommended to Review"
        data-testid="recommended-to-review-section"
        className="rounded-2xl p-4 sm:p-5 rush-card rush-stats-section space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-primary)' }} />
            <h2 className="text-base sm:text-lg font-bold tracking-tight leading-snug rush-word-wrap">
              Recommended to Review
            </h2>
          </div>
          <span
            className="text-[0.6875rem] font-medium shrink-0"
            style={{ color: 'var(--rush-on-muted)' }}
          >
            Refreshes daily
          </span>
        </div>

        {report.recommendations.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
            You&apos;re caught up — no subtopics need urgent review today.
          </p>
        ) : (
          <div className="space-y-2">
            {report.recommendations.map((rec) => (
              <RecommendationRow key={rec.deckId} rec={rec} onOpenDeck={onOpenDeck} />
            ))}
          </div>
        )}
      </section>

      {/* Categorical Learning Progress — ONE Unified Visual Container */}
      <section
        aria-label="Categorical Learning Progress"
        data-testid="categorical-learning-progress-section"
        className="rounded-2xl rush-card rush-stats-section overflow-hidden"
      >
        {/* Unified Header Band */}
        <div className="px-4 sm:px-5 py-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex-1 min-w-[200px] space-y-0.5">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-primary)' }} />
              <h2 className="text-lg font-bold tracking-tight">Categorical Learning Progress</h2>
              <span
                className="text-xs font-semibold tabular-nums"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                ({sortedRoots.length})
              </span>
            </div>
            <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
              Select a program to search and drill down through Courses, Major Topics, Subtopics, and Specific Learning Areas.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="categorical-sort-toggle"
              onClick={() => setSortOrder((prev) => (prev === 'highest' ? 'lowest' : 'highest'))}
              className="min-h-[2rem] py-1.5 px-2.5 rounded-xl rush-gloss-btn text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity"
              title="Toggle mastery sort order"
            >
              <ArrowDownUp className="w-3.5 h-3.5" style={{ color: 'var(--rush-primary)' }} />
              <span>{sortOrder === 'highest' ? 'Highest %' : 'Lowest %'}</span>
            </button>

            {onCreateCategory && (
              <button
                type="button"
                data-testid="categorical-create-category-btn"
                onClick={() => setShowCreateCategory(true)}
                className="min-h-[2rem] py-1.5 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity"
                style={{
                  backgroundColor: 'var(--rush-primary)',
                  color: 'var(--rush-on-primary)',
                }}
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Create Category</span>
              </button>
            )}
          </div>
        </div>

        {/* All Programs directly inside the same outer card container separated by clean hairlines */}
        {sortedRoots.length === 0 ? (
          <div
            className="px-4 sm:px-5 py-6 text-center text-xs border-t"
            style={{
              borderColor: 'var(--rush-border)',
              color: 'var(--rush-on-muted)',
            }}
          >
            No categorized programs or courses yet. Create a category or import decks to track learning progress.
          </div>
        ) : (
          <div data-testid="categorical-programs-grid">
            {visibleRoots.map((node) => {
              const deckEntity = node.deckId ? decksById.get(node.deckId) ?? null : null;
              const canPinDeck = Boolean(deckEntity && onTogglePinDeck);
              const canPinCategory = Boolean(!canPinDeck && node.categoryId && onTogglePinCategory);
              const canPin = canPinDeck || canPinCategory;

              return (
                <ProgramProgressCard
                  key={node.id}
                  node={node}
                  deckEntity={deckEntity}
                  onPrimaryAction={handleProgramPrimaryAction}
                  onOpenDeck={onOpenDeck}
                  onCategorizeDeck={onCategorizeDeck}
                  onPinAction={canPin ? handleProgramPinAction : undefined}
                  canPin={canPin}
                />
              );
            })}
            {sortedRoots.length > visibleProgramCount && (
              <div className="p-3 text-center border-t" style={{ borderColor: 'var(--rush-border)' }}>
                <button
                  type="button"
                  data-testid="categorical-show-more-programs"
                  onClick={() => setVisibleProgramCount((n) => n + PROGRAM_RENDER_BATCH_SIZE)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold border hover:opacity-85 tabular-nums"
                  style={{
                    borderColor: 'var(--rush-border)',
                    backgroundColor: 'var(--rush-surface-2)',
                    color: 'var(--rush-primary)',
                  }}
                >
                  Show more programs ({sortedRoots.length - visibleProgramCount} remaining)
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Study Improvement & Performance — Courses & Major Topics Needing Attention */}
      <section
        aria-label="Study Improvement and Performance"
        data-testid="study-improvement-section"
        className="rounded-2xl p-4 sm:p-5 rush-card rush-stats-section space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <TrendingDown className="w-4 h-4 shrink-0 text-rose-400" />
            <h2 className="text-base sm:text-lg font-bold tracking-tight leading-snug rush-word-wrap">
              Study Improvement &amp; Performance
            </h2>
          </div>
          <span className="text-[0.6875rem] tabular-nums shrink-0" style={{ color: 'var(--rush-on-muted)' }}>
            Min {MIN_REVIEWS_FOR_PERFORMANCE} reviews
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* A. Courses That Need More Attention */}
          <div data-testid="courses-needing-attention" className="space-y-2.5 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-bold text-rose-500 dark:text-rose-400 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span className="leading-snug rush-word-wrap">Courses That Need More Attention</span>
              </div>
              <span className="text-xs tabular-nums shrink-0" style={{ color: 'var(--rush-on-muted)' }}>
                {report.coursesNeedingAttention.length}
              </span>
            </div>
            {report.coursesNeedingAttention.length === 0 ? (
              <p
                className="text-xs rounded-xl px-3.5 py-3"
                style={{ backgroundColor: 'var(--rush-surface-2)', color: 'var(--rush-on-muted)' }}
              >
                {report.overall.totalReviews < MIN_REVIEWS_FOR_PERFORMANCE
                  ? `Complete at least ${MIN_REVIEWS_FOR_PERFORMANCE} Recall reviews in a course to identify courses needing attention.`
                  : 'No reviewed courses currently need extra attention — keep up the steady pace.'}
              </p>
            ) : (
              <div className="space-y-2">
                {report.coursesNeedingAttention.map((course) => (
                  <CourseAttentionCard
                    key={course.id}
                    item={course}
                    onSelect={() => handleOpenAttentionTarget(course.nodeId, course.deckId)}
                  />
                ))}
              </div>
            )}
          </div>

          {/* B. Major Topics That Need More Attention */}
          <div data-testid="major-topics-needing-attention" className="space-y-2.5 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-bold text-amber-500 dark:text-amber-400 min-w-0">
                <BookOpen className="w-4 h-4 shrink-0" />
                <span className="leading-snug rush-word-wrap">Major Topics That Need More Attention</span>
              </div>
              <span className="text-xs tabular-nums shrink-0" style={{ color: 'var(--rush-on-muted)' }}>
                {report.majorTopicsNeedingAttention.length}
              </span>
            </div>
            {report.majorTopicsNeedingAttention.length === 0 ? (
              <p
                className="text-xs rounded-xl px-3.5 py-3"
                style={{ backgroundColor: 'var(--rush-surface-2)', color: 'var(--rush-on-muted)' }}
              >
                {report.overall.totalReviews < MIN_REVIEWS_FOR_PERFORMANCE
                  ? `Complete at least ${MIN_REVIEWS_FOR_PERFORMANCE} Recall reviews in a major topic to surface weak areas.`
                  : 'No reviewed major topics currently show low accuracy or recurring mistakes.'}
              </p>
            ) : (
              <div className="space-y-2">
                {report.majorTopicsNeedingAttention.map((topic) => (
                  <MajorTopicAttentionCard
                    key={topic.id}
                    item={topic}
                    onSelect={() => handleOpenAttentionTarget(topic.nodeId, topic.deckId)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Nested Drill-Down Modal Stack */}
      {modalStack.length > 0 && (
        <NestedCategoryModalStack
          modalStack={modalStack}
          hierarchyIndex={report.hierarchyIndex}
          loadedChildrenByParent={loadedChildrenByParent}
          decksById={decksById}
          sortOrder={sortOrder}
          onToggleSortOrder={() => setSortOrder((prev) => (prev === 'highest' ? 'lowest' : 'highest'))}
          onPushNode={handlePushModalNode}
          onNavigateToPath={handleNavigateToPath}
          onJumpToStackIndex={handleJumpToStackIndex}
          onPopModal={handlePopModal}
          onCloseAll={handleCloseAllModals}
          onLoadMoreChildren={handleLoadMoreChildren}
          onOpenDeck={onOpenDeck}
          onCategorizeDeck={onCategorizeDeck}
          onTogglePinDeck={onTogglePinDeck}
          onTogglePinCategory={onTogglePinCategory}
        />
      )}

      {showCreateCategory && onCreateCategory && (
        <CreateCategoryModal
          categories={collection.categories}
          onCreate={onCreateCategory}
          onClose={() => setShowCreateCategory(false)}
        />
      )}
    </div>
  );
}
