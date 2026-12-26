import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  ChevronRight,
  FolderOpen,
  FolderPlus,
  Layers,
  Pencil,
  Pin,
  Search,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  type CategoryEntity,
  type CategoryLevel,
  type DeckEntity,
  type RushCollection,
} from '../types/rush';
import {
  HIERARCHY_BATCH_SIZE,
  buildCollectionAnalyticsReport,
  computeHierarchyChildrenBatch,
  popHierarchyModalNode,
  pushHierarchyModalNode,
  reconcileHierarchyModalStack,
  type DeckMasteryOverviewItem,
  type HierarchyAnalyticsNode,
  type HierarchyChildrenBatch,
} from '../utils/analyticsEngine';
import { AdaptiveDeckCounters, AdaptiveFitText } from './AdaptiveFitText';
import { CreateCategoryModal } from './DeckModals';
import {
  HIERARCHY_LEVEL_ACCENTS,
  NestedCategoryModalStack,
  formatSubcategoryCount,
  sortCategoryNodes,
} from './NestedCategoryModalStack';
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
    <div className={`rounded-2xl p-3.5 sm:p-4 rush-card h-[104px] flex flex-col justify-between min-w-0 overflow-hidden ${className}`}>
      <div className="h-4 flex items-center">
        <AdaptiveFitText
          text={label}
          maxFontSize={11.5}
          minFontSize={9.5}
          maxLines={1}
          className="font-semibold uppercase tracking-wide"
          style={{ color: 'var(--rush-on-muted)' }}
        />
      </div>
      <div className={`text-2xl font-bold tabular-nums leading-none tracking-tight ${accentClass}`}>
        {value}
      </div>
      <div className="h-4 flex items-center">
        <AdaptiveFitText
          text={detail}
          maxFontSize={11}
          minFontSize={9.5}
          maxLines={1}
          className="tabular-nums"
          style={{ color: 'var(--rush-on-muted)' }}
        />
      </div>
    </div>
  );
}

interface ProgramProgressCardProps {
  node: HierarchyAnalyticsNode;
  deckEntity: DeckEntity | null;
  onOpenModalOrDeck: () => void;
  onOpenDeck: (deckId: string) => void;
  onCategorizeDeck: (deck: DeckEntity) => void;
  onTogglePin?: () => void;
  canPin: boolean;
}

function ProgramProgressCard({
  node,
  deckEntity,
  onOpenModalOrDeck,
  onOpenDeck,
  onCategorizeDeck,
  onTogglePin,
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
      className="relative rounded-2xl p-3 sm:p-3.5 rush-card min-h-[152px] w-full min-w-0 flex flex-col justify-between gap-2 transition-colors"
      style={{
        borderColor: node.isPinned
          ? 'color-mix(in srgb, var(--rush-primary) 45%, var(--rush-border))'
          : undefined,
      }}
    >
      {/* Top Row: Clean unboxed level dot + subcategory count + compact icon actions */}
      <div className="flex items-center justify-between gap-1.5 h-6 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: visual.accent }}
            aria-hidden="true"
          />
          <AdaptiveFitText
            as="span"
            text={subLabel}
            maxFontSize={11}
            minFontSize={8.5}
            maxLines={1}
            className="font-semibold tracking-tight tabular-nums"
            style={{ color: visual.accent }}
          />
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {canPin && onTogglePin && (
            <button
              type="button"
              onClick={onTogglePin}
              aria-label={node.isPinned ? `Unpin ${node.label}` : `Pin ${node.label}`}
              title={node.isPinned ? 'Unpin' : 'Pin'}
              className="w-6 h-6 rounded-md inline-flex items-center justify-center hover:opacity-80"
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
                className="w-6 h-6 rounded-md inline-flex items-center justify-center hover:opacity-80"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onOpenDeck(deckEntity.id)}
                aria-label={`Open deck ${node.label}`}
                title="Open Deck"
                className="w-6 h-6 rounded-md inline-flex items-center justify-center hover:opacity-80"
                style={{ color: 'var(--rush-primary)' }}
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Primary Clickable Body: Adaptive Title + Cards & Mastered + 0/0/0 + Progress Bar */}
      <button
        type="button"
        onClick={onOpenModalOrDeck}
        data-testid={`hierarchy-open-${slugTestId(node.label)}`}
        className="w-full flex-1 min-h-0 flex flex-col justify-between gap-2 text-left focus:outline-none group"
      >
        <div className="min-w-0 space-y-1">
          <AdaptiveFitText
            as="div"
            text={node.label}
            maxFontSize={14.5}
            minFontSize={9.5}
            lineHeight={1.18}
            maxLines={2}
            maxHeight={36}
            className="font-bold tracking-tight"
          />
          <AdaptiveFitText
            text={`${node.metrics.totalCards} ${node.metrics.totalCards === 1 ? 'card' : 'cards'} · ${node.metrics.learnedCards} mastered`}
            maxFontSize={11.5}
            minFontSize={8.5}
            maxLines={1}
            className="font-medium tabular-nums"
            style={{ color: 'var(--rush-on-muted)' }}
          />
          <AdaptiveDeckCounters
            newCards={node.metrics.newCards}
            learningCards={node.metrics.learningCards}
            reviewCards={node.metrics.learnedCards}
            maxFontSize={11}
            minFontSize={8}
          />
        </div>

        <div className="space-y-1.5 pt-0.5">
          <div
            className="h-1.5 w-full rounded-full overflow-hidden"
            style={{ backgroundColor: 'color-mix(in srgb, var(--rush-on-surface) 10%, transparent)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${percent}%`, backgroundColor: visual.accent }}
            />
          </div>
          <div className="flex items-center justify-between gap-1.5 text-xs">
            <span className="font-bold tabular-nums">{percent}% mastery</span>
            {hasChildren && (
              <span
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold shrink-0 transition-transform group-hover:translate-x-0.5"
                style={{ color: visual.accent }}
              >
                <span className="hidden sm:inline">Explore</span>
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            )}
          </div>
        </div>
      </button>
    </div>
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
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateCategory, setShowCreateCategory] = useState(false);

  // Nested modal drill-down navigation stack (Program -> Course -> Major Topic -> Subtopic -> Specific Learning Area)
  const [modalStack, setModalStack] = useState<HierarchyAnalyticsNode[]>([]);
  // Persistent per-parent child cache across Back/Forward modal navigation (reconciled only when hierarchyIndex changes)
  const [loadedChildrenByParent, setLoadedChildrenByParent] = useState<
    Record<string, HierarchyChildrenBatch>
  >({});

  const report = useMemo(() => buildCollectionAnalyticsReport(collection), [collection]);
  const decksById = useMemo(
    () => new Map(collection.decks.filter((d) => !d.deletedAt).map((d) => [d.id, d])),
    [collection.decks],
  );
  const activeCardsCount = useMemo(
    () => collection.cards.filter((c) => !c.deletedAt).length,
    [collection.cards],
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

  const handleOpenTopicItem = (item: DeckMasteryOverviewItem) => {
    if (item.deckId) {
      onOpenDeck(item.deckId);
    }
  };

  // Search-only filter (checks root label and descendant entry labels cleanly) + mastery sort
  const filteredAndSortedRoots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matchesSubtree = (entryId: string, visited: Set<string>): boolean => {
      if (visited.has(entryId)) return false;
      visited.add(entryId);
      const entry = report.hierarchyIndex.entriesById.get(entryId);
      if (!entry) return false;
      const levelText = `${HIERARCHY_LEVEL_ACCENTS[entry.level].shortLabel} ${entry.level.replace(/_/g, ' ')}`.toLowerCase();
      if (entry.label.toLowerCase().includes(q) || levelText.includes(q)) {
        return true;
      }
      for (const childId of entry.childIds) {
        if (matchesSubtree(childId, visited)) return true;
      }
      return false;
    };

    const filtered = q
      ? report.hierarchyRoots.filter((root) => matchesSubtree(root.id, new Set()))
      : report.hierarchyRoots;
    return sortCategoryNodes(filtered, sortOrder);
  }, [report.hierarchyRoots, report.hierarchyIndex, searchQuery, sortOrder]);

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

      {/* Top KPI Grid — equal fixed-height boxes with adaptive text */}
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
        reviewHistory={collection.reviewHistory}
        totalCardsInCollection={activeCardsCount}
      />

      {/* Strengths & Weaknesses */}
      {(report.strengths.length > 0 || report.weaknesses.length > 0) && (
        <section aria-label="Strengths and areas needing review" className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-2xl p-4 rush-card space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold">
                <TrendingUp className="w-4 h-4 text-emerald-500" />
                <span>Mastered Strengths</span>
              </div>
              <span className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                {report.strengths.length} topic{report.strengths.length === 1 ? '' : 's'}
              </span>
            </div>
            {report.strengths.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                Complete at least 3 reviews with ≥70% mastery and ≥80% accuracy to surface strengths.
              </p>
            ) : (
              <div className="space-y-2">
                {report.strengths.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenTopicItem(item)}
                    className="w-full rounded-xl px-3 py-2.5 text-left flex items-center justify-between gap-3 transition-opacity hover:opacity-85"
                    style={{ backgroundColor: 'var(--rush-surface-2)' }}
                  >
                    <div className="min-w-0 flex-1">
                      <AdaptiveFitText
                        text={item.title}
                        maxFontSize={13}
                        minFontSize={10.5}
                        maxLines={1}
                        className="font-semibold"
                      />
                      <div className="text-[11px] truncate" style={{ color: 'var(--rush-on-muted)' }}>
                        {item.subtitle}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                        {item.metrics.masteryPercent}% mastery
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--rush-on-muted)' }}>
                        {formatPercent(item.metrics.accuracyPercent)} acc · {item.metrics.totalReviews} rev
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl p-4 rush-card space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold">
                <TrendingDown className="w-4 h-4 text-rose-500" />
                <span>Needs Additional Review</span>
              </div>
              <span className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                {report.weaknesses.length} topic{report.weaknesses.length === 1 ? '' : 's'}
              </span>
            </div>
            {report.weaknesses.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                No reviewed topics currently flagged as needing urgent review.
              </p>
            ) : (
              <div className="space-y-2">
                {report.weaknesses.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenTopicItem(item)}
                    className="w-full rounded-xl px-3 py-2.5 text-left flex items-center justify-between gap-3 transition-opacity hover:opacity-85"
                    style={{ backgroundColor: 'var(--rush-surface-2)' }}
                  >
                    <div className="min-w-0 flex-1">
                      <AdaptiveFitText
                        text={item.title}
                        maxFontSize={13}
                        minFontSize={10.5}
                        maxLines={1}
                        className="font-semibold"
                      />
                      <div className="text-[11px] truncate" style={{ color: 'var(--rush-on-muted)' }}>
                        {item.subtitle}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-xs font-bold text-rose-600 dark:text-rose-400">
                        {item.metrics.masteryPercent}% mastery
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--rush-on-muted)' }}>
                        {formatPercent(item.metrics.accuracyPercent)} acc · {item.metrics.difficultCards} difficult
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Categorical Learning Progress — Clean Programs Grid with Nested Modal Navigation */}
      <section
        aria-label="Categorical Learning Progress"
        data-testid="categorical-learning-progress-section"
        className="rounded-2xl p-4 sm:p-5 rush-card space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex-1 min-w-[200px] space-y-0.5">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-primary)' }} />
              <h2 className="text-lg font-bold tracking-tight">Categorical Learning Progress</h2>
              <span
                className="text-xs font-semibold tabular-nums"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                ({filteredAndSortedRoots.length})
              </span>
            </div>
            <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
              Select a program to drill down through Courses, Major Topics, Subtopics, and Specific Learning Areas.
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="categorical-sort-toggle"
              onClick={() => setSortOrder((prev) => (prev === 'highest' ? 'lowest' : 'highest'))}
              className="h-8 px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity"
              style={{
                borderColor: 'var(--rush-border)',
                backgroundColor: 'var(--rush-surface-2)',
                color: 'var(--rush-on-surface)',
              }}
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
                className="h-8 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity"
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

        {/* Search-Only Filter (never creates categories) */}
        <div
          className="relative flex items-center rounded-xl border px-3 h-9 w-full sm:max-w-xs"
          style={{
            borderColor: 'var(--rush-border)',
            backgroundColor: 'var(--rush-surface-2)',
          }}
        >
          <Search className="w-3.5 h-3.5 shrink-0 mr-2" style={{ color: 'var(--rush-on-muted)' }} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter programs or topics..."
            aria-label="Filter categorical learning progress"
            data-testid="categorical-search-input"
            className="w-full bg-transparent text-xs outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear filter"
              className="p-0.5 hover:opacity-75"
            >
              <X className="w-3.5 h-3.5" style={{ color: 'var(--rush-on-muted)' }} />
            </button>
          )}
        </div>

        {/* Programs Grid */}
        {filteredAndSortedRoots.length === 0 ? (
          <div
            className="rounded-xl p-6 text-center text-xs"
            style={{ backgroundColor: 'var(--rush-surface-2)', color: 'var(--rush-on-muted)' }}
          >
            {searchQuery.trim()
              ? `No programs or topics match "${searchQuery.trim()}".`
              : 'No categorized programs or courses yet. Create a category or import decks to track learning progress.'}
          </div>
        ) : (
          <div
            data-testid="categorical-programs-grid"
            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
          >
            {filteredAndSortedRoots.map((node) => {
              const deckEntity = node.deckId ? decksById.get(node.deckId) ?? null : null;
              const canPinDeck = Boolean(deckEntity && onTogglePinDeck);
              const canPinCategory = Boolean(!canPinDeck && node.categoryId && onTogglePinCategory);
              const canPin = canPinDeck || canPinCategory;
              const handleTogglePin = () => {
                if (deckEntity && onTogglePinDeck) {
                  onTogglePinDeck(deckEntity.id);
                } else if (node.categoryId && onTogglePinCategory) {
                  onTogglePinCategory(node.categoryId);
                }
              };
              const handlePrimaryClick = () => {
                if (node.childCount > 0) {
                  handlePushModalNode(node);
                } else if (deckEntity) {
                  onOpenDeck(deckEntity.id);
                }
              };

              return (
                <ProgramProgressCard
                  key={node.id}
                  node={node}
                  deckEntity={deckEntity}
                  onOpenModalOrDeck={handlePrimaryClick}
                  onOpenDeck={onOpenDeck}
                  onCategorizeDeck={onCategorizeDeck}
                  onTogglePin={canPin ? handleTogglePin : undefined}
                  canPin={canPin}
                />
              );
            })}
          </div>
        )}
      </section>

      {/* Nested Drill-Down Modal Stack */}
      {modalStack.length > 0 && (
        <NestedCategoryModalStack
          modalStack={modalStack}
          loadedChildrenByParent={loadedChildrenByParent}
          decksById={decksById}
          sortOrder={sortOrder}
          onToggleSortOrder={() => setSortOrder((prev) => (prev === 'highest' ? 'lowest' : 'highest'))}
          onPushNode={handlePushModalNode}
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
