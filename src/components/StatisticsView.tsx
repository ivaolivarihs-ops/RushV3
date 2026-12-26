import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FolderOpen,
  Layers,
  Pencil,
  Pin,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  type DeckEntity,
  type RushCollection,
} from '../types/rush';
import {
  HIERARCHY_BATCH_SIZE,
  buildCollectionAnalyticsReport,
  computeHierarchyChildrenBatch,
  type DeckMasteryOverviewItem,
  type HierarchyAnalyticsNode,
  type HierarchyChildrenBatch,
  type ScopeAnalyticsMetrics,
} from '../utils/analyticsEngine';
import { AdaptiveFitText } from './AdaptiveFitText';
import { StudyHeatmap } from './StudyHeatmap';

interface StatisticsViewProps {
  collection: RushCollection;
  onOpenDeck: (deckId: string) => void;
  onCategorizeDeck: (deck: DeckEntity) => void;
  onTogglePinDeck?: (deckId: string) => void;
  onTogglePinCategory?: (categoryId: string) => void;
}

function formatPercent(val: number | null): string {
  return val === null ? '—' : `${val}%`;
}

function formatDelta(val: number | null): string {
  if (val === null) return '—';
  if (val > 0) return `+${val}%`;
  return `${val}%`;
}

function strengthLabel(status: ScopeAnalyticsMetrics['strengthStatus']): {
  text: string;
  colorClass: string;
} {
  switch (status) {
    case 'STRENGTH':
      return { text: 'Strong mastery', colorClass: 'text-emerald-600 dark:text-emerald-400' };
    case 'NEEDS_REVIEW':
      return { text: 'Needs review', colorClass: 'text-rose-600 dark:text-rose-400' };
    case 'IMPROVING':
      return { text: 'Progressing', colorClass: 'text-amber-600 dark:text-amber-400' };
    case 'INSUFFICIENT_DATA':
      return { text: 'Not enough reviews', colorClass: 'opacity-65' };
  }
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

interface HierarchyTreeRowProps {
  node: HierarchyAnalyticsNode;
  depth: number;
  expandedIds: Set<string>;
  loadedChildrenByParent: Record<string, HierarchyChildrenBatch>;
  decksById: Map<string, DeckEntity>;
  onToggleExpand: (node: HierarchyAnalyticsNode) => void;
  onLoadMoreChildren: (parentId: string) => void;
  onCollapseMoreChildren: (parentId: string) => void;
  onOpenDeck: (deckId: string) => void;
  onCategorizeDeck: (deck: DeckEntity) => void;
  onTogglePinDeck?: (deckId: string) => void;
  onTogglePinCategory?: (categoryId: string) => void;
}

function HierarchyTreeRow({
  node,
  depth,
  expandedIds,
  loadedChildrenByParent,
  decksById,
  onToggleExpand,
  onLoadMoreChildren,
  onCollapseMoreChildren,
  onOpenDeck,
  onCategorizeDeck,
  onTogglePinDeck,
  onTogglePinCategory,
}: HierarchyTreeRowProps) {
  const isExpanded = expandedIds.has(node.id);
  const canExpand = node.childCount > 0;
  const childBatch = isExpanded ? loadedChildrenByParent[node.id] : undefined;
  const status = strengthLabel(node.metrics.strengthStatus);
  const deckEntity = node.deckId ? decksById.get(node.deckId) ?? null : null;
  const canPinDeck = Boolean(deckEntity && onTogglePinDeck);
  const canPinCategory = Boolean(!canPinDeck && node.categoryId && onTogglePinCategory);
  const handleTogglePin = () => {
    if (deckEntity && onTogglePinDeck) {
      onTogglePinDeck(deckEntity.id);
    } else if (node.categoryId && onTogglePinCategory) {
      onTogglePinCategory(node.categoryId);
    }
  };

  const handlePrimaryClick = () => {
    if (canExpand) {
      onToggleExpand(node);
    } else if (deckEntity) {
      onOpenDeck(deckEntity.id);
    }
  };

  return (
    <div className="space-y-1.5">
      <div
        data-testid={`hierarchy-node-${slugTestId(node.label)}`}
        style={{
          backgroundColor: depth === 0 ? 'var(--rush-surface)' : 'var(--rush-surface-2)',
          borderColor: node.isPinned
            ? 'color-mix(in srgb, var(--rush-primary) 45%, var(--rush-border))'
            : 'var(--rush-border)',
        }}
        className="rounded-xl border p-3 transition-colors"
      >
        <div className="flex items-start justify-between gap-2.5">
          <button
            type="button"
            onClick={handlePrimaryClick}
            aria-expanded={canExpand ? isExpanded : undefined}
            data-testid={`hierarchy-toggle-${slugTestId(node.label)}`}
            className="flex items-start gap-2 min-w-0 flex-1 text-left group focus:outline-none"
          >
            <span
              className="mt-0.5 w-5 h-5 rounded-md inline-flex items-center justify-center shrink-0 transition-colors"
              style={{
                backgroundColor: canExpand
                  ? 'color-mix(in srgb, var(--rush-primary) 12%, transparent)'
                  : 'transparent',
                color: canExpand ? 'var(--rush-primary)' : 'var(--rush-on-muted)',
              }}
            >
              {canExpand ? (
                isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )
              ) : (
                <FolderOpen className="w-3.5 h-3.5 opacity-60" />
              )}
            </span>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                {node.isPinned && (
                  <span
                    className="inline-flex items-center gap-0.5 font-semibold"
                    style={{ color: 'var(--rush-primary)' }}
                  >
                    <Pin className="w-3 h-3 fill-current" />
                    Pinned
                  </span>
                )}
                <span className="font-semibold" style={{ color: 'var(--rush-primary)' }}>
                  {node.levelLabel}
                </span>
                <span className={`font-semibold ${status.colorClass}`}>{status.text}</span>
                {canExpand && (
                  <span className="tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                    · {node.childCount} {node.childCount === 1 ? 'item' : 'items'}
                  </span>
                )}
              </div>

              <div className="min-w-0">
                <AdaptiveFitText
                  as="div"
                  text={node.label}
                  maxFontSize={14.5}
                  minFontSize={11.5}
                  maxLines={2}
                  className="font-bold leading-snug group-hover:underline"
                />
              </div>
            </div>
          </button>

          {/* Compact inline Pin, Edit Category & Open Deck actions */}
          {(canPinDeck || canPinCategory || deckEntity) && (
            <div className="flex items-center gap-1 shrink-0">
              {(canPinDeck || canPinCategory) && (
                <button
                  type="button"
                  onClick={handleTogglePin}
                  aria-label={node.isPinned ? `Unpin ${node.label}` : `Pin ${node.label}`}
                  title={node.isPinned ? 'Unpin' : 'Pin'}
                  className="w-7 h-7 rounded-lg inline-flex items-center justify-center border hover:opacity-85 transition-opacity"
                  style={{
                    borderColor: node.isPinned ? 'var(--rush-primary)' : 'var(--rush-border)',
                    backgroundColor: node.isPinned
                      ? 'color-mix(in srgb, var(--rush-primary) 14%, transparent)'
                      : 'var(--rush-surface)',
                    color: node.isPinned ? 'var(--rush-primary)' : 'var(--rush-on-muted)',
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
                    aria-label={`Edit category and hierarchy for ${node.label}`}
                    title="Edit Category & Hierarchy"
                    className="w-7 h-7 rounded-lg inline-flex items-center justify-center border hover:opacity-85 transition-opacity"
                    style={{
                      borderColor: 'var(--rush-border)',
                      backgroundColor: 'var(--rush-surface)',
                      color: 'var(--rush-on-muted)',
                    }}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenDeck(deckEntity.id)}
                    aria-label={`Open deck ${node.label}`}
                    title="Open Deck"
                    className="h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 hover:opacity-90 transition-opacity"
                    style={{
                      backgroundColor: 'var(--rush-primary-container)',
                      color: 'var(--rush-on-primary-container)',
                    }}
                  >
                    <span>Open</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* Structured per-node analytics metrics strip */}
        <div
          className="mt-2.5 pt-2 border-t grid grid-cols-3 sm:grid-cols-6 gap-2 text-[11px] tabular-nums"
          style={{ borderColor: 'var(--rush-border)' }}
        >
          <div>
            <span className="block text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Mastery
            </span>
            <span className="font-bold">{node.metrics.masteryPercent}%</span>
          </div>
          <div>
            <span className="block text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Accuracy
            </span>
            <span className="font-semibold">{formatPercent(node.metrics.accuracyPercent)}</span>
          </div>
          <div>
            <span className="block text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Retention
            </span>
            <span className="font-semibold">{formatPercent(node.metrics.retentionPercent)}</span>
          </div>
          <div>
            <span className="block text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Progress
            </span>
            <span className="font-semibold">{node.metrics.reviewProgressPercent}%</span>
          </div>
          <div>
            <span className="block text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Coverage
            </span>
            <span className="font-semibold">
              {node.metrics.studiedCards}/{node.metrics.totalCards}
            </span>
          </div>
          <div>
            <span className="block text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Improved
            </span>
            <span
              className={`font-semibold ${
                (node.metrics.improvementDeltaPercent ?? 0) > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : (node.metrics.improvementDeltaPercent ?? 0) < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : ''
              }`}
            >
              {formatDelta(node.metrics.improvementDeltaPercent)}
            </span>
          </div>
        </div>
      </div>

      {/* Expandable nested container for child decks/topics (20 initially + collapsible Show More / Show Less) */}
      {isExpanded && childBatch && (
        <div
          data-testid={`hierarchy-container-${slugTestId(node.label)}`}
          className="ml-2 sm:ml-3.5 pl-2.5 sm:pl-3.5 py-2 pr-1.5 rounded-r-xl border-l-2 space-y-2"
          style={{
            borderLeftColor: 'color-mix(in srgb, var(--rush-primary) 45%, var(--rush-border))',
            backgroundColor: 'color-mix(in srgb, var(--rush-surface-2) 55%, transparent)',
          }}
        >
          <div className="flex items-center justify-between gap-2 px-0.5 text-[11px]" style={{ color: 'var(--rush-on-muted)' }}>
            <span className="font-medium tabular-nums">
              Showing {childBatch.items.length} of {childBatch.totalCount} in {node.label}
            </span>
            {childBatch.items.length > HIERARCHY_BATCH_SIZE && (
              <button
                type="button"
                data-testid={`hierarchy-show-less-${slugTestId(node.label)}`}
                onClick={() => onCollapseMoreChildren(node.id)}
                className="inline-flex items-center gap-1 font-semibold hover:underline"
                style={{ color: 'var(--rush-primary)' }}
              >
                <ChevronUp className="w-3 h-3" />
                Show less
              </button>
            )}
          </div>

          {childBatch.items.map((child) => (
            <HierarchyTreeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              expandedIds={expandedIds}
              loadedChildrenByParent={loadedChildrenByParent}
              decksById={decksById}
              onToggleExpand={onToggleExpand}
              onLoadMoreChildren={onLoadMoreChildren}
              onCollapseMoreChildren={onCollapseMoreChildren}
              onOpenDeck={onOpenDeck}
              onCategorizeDeck={onCategorizeDeck}
              onTogglePinDeck={onTogglePinDeck}
              onTogglePinCategory={onTogglePinCategory}
            />
          ))}

          {(childBatch.hasMore || childBatch.items.length > HIERARCHY_BATCH_SIZE) && (
            <div className="flex items-center gap-2 pt-0.5">
              {childBatch.hasMore && (
                <button
                  type="button"
                  data-testid={`hierarchy-load-more-${slugTestId(node.label)}`}
                  onClick={() => onLoadMoreChildren(node.id)}
                  className="flex-1 py-2 px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-85 transition-opacity tabular-nums"
                  style={{
                    borderColor: 'var(--rush-border)',
                    backgroundColor: 'var(--rush-surface)',
                    color: 'var(--rush-primary)',
                  }}
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                  Show More (+{Math.min(HIERARCHY_BATCH_SIZE, childBatch.totalCount - childBatch.items.length)} ·{' '}
                  {childBatch.totalCount - childBatch.items.length} remaining)
                </button>
              )}
              {childBatch.items.length > HIERARCHY_BATCH_SIZE && (
                <button
                  type="button"
                  onClick={() => onCollapseMoreChildren(node.id)}
                  className="py-2 px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1 hover:opacity-85 transition-opacity"
                  style={{
                    borderColor: 'var(--rush-border)',
                    backgroundColor: 'var(--rush-surface)',
                    color: 'var(--rush-on-muted)',
                  }}
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                  Collapse
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function StatisticsView({
  collection,
  onOpenDeck,
  onCategorizeDeck,
  onTogglePinDeck,
  onTogglePinCategory,
}: StatisticsViewProps) {
  const [hierarchySectionExpanded, setHierarchySectionExpanded] = useState(true);
  const [visibleRootCount, setVisibleRootCount] = useState(HIERARCHY_BATCH_SIZE);
  const [expandedNodeIds, setExpandedNodeIds] = useState<Set<string>>(() => new Set());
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

  // Refresh any currently-expanded batches whenever the collection / hierarchy index updates
  useEffect(() => {
    setLoadedChildrenByParent((prev) => {
      const next: Record<string, HierarchyChildrenBatch> = {};
      for (const parentId of expandedNodeIds) {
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
  }, [report.hierarchyIndex, expandedNodeIds]);

  const handleToggleNode = useCallback(
    (node: HierarchyAnalyticsNode) => {
      setExpandedNodeIds((prev) => {
        const next = new Set(prev);
        if (next.has(node.id)) {
          next.delete(node.id);
        } else {
          next.add(node.id);
          // Compute first batch of up to 20 children lazily on demand
          setLoadedChildrenByParent((cur) => {
            if (cur[node.id]) return cur;
            return {
              ...cur,
              [node.id]: computeHierarchyChildrenBatch(
                report.hierarchyIndex,
                node.id,
                0,
                HIERARCHY_BATCH_SIZE,
              ),
            };
          });
        }
        return next;
      });
    },
    [report.hierarchyIndex],
  );

  const handleLoadMoreChildren = useCallback(
    (parentId: string) => {
      setLoadedChildrenByParent((cur) => {
        const existing = cur[parentId];
        const offset = existing?.items.length ?? 0;
        const nextBatch = computeHierarchyChildrenBatch(
          report.hierarchyIndex,
          parentId,
          offset,
          HIERARCHY_BATCH_SIZE,
        );
        return {
          ...cur,
          [parentId]: {
            items: [...(existing?.items ?? []), ...nextBatch.items],
            totalCount: nextBatch.totalCount,
            hasMore: nextBatch.hasMore,
          },
        };
      });
    },
    [report.hierarchyIndex],
  );

  const handleCollapseMoreChildren = useCallback((parentId: string) => {
    setLoadedChildrenByParent((cur) => {
      const existing = cur[parentId];
      if (!existing || existing.items.length <= HIERARCHY_BATCH_SIZE) return cur;
      const trimmed = existing.items.slice(0, HIERARCHY_BATCH_SIZE);
      return {
        ...cur,
        [parentId]: {
          items: trimmed,
          totalCount: existing.totalCount,
          hasMore: existing.totalCount > trimmed.length,
        },
      };
    });
  }, []);

  const handleOpenTopicItem = (item: DeckMasteryOverviewItem) => {
    if (item.deckId) {
      onOpenDeck(item.deckId);
    }
  };

  const visibleRoots = useMemo(
    () => report.hierarchyRoots.slice(0, visibleRootCount),
    [report.hierarchyRoots, visibleRootCount],
  );
  const remainingRootCount = Math.max(0, report.hierarchyRoots.length - visibleRoots.length);

  return (
    <div className="px-4 sm:px-6 py-6 max-w-5xl mx-auto space-y-6 pb-24">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Statistics &amp; Mastery</h1>
          <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
            Real FSRS mastery, accuracy, retention, and collapsible hierarchical analytics across your collection.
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

      {/* Collapsible, Lazy-Loaded Hierarchical Analytics (max 10 per batch) */}
      <section
        aria-label="Hierarchical Analytics"
        data-testid="hierarchy-analytics-section"
        className="rounded-2xl p-4 sm:p-5 rush-card space-y-4"
      >
        <button
          type="button"
          onClick={() => setHierarchySectionExpanded((prev) => !prev)}
          aria-expanded={hierarchySectionExpanded}
          data-testid="hierarchy-section-toggle"
          className="w-full flex items-center justify-between gap-3 text-left focus:outline-none"
        >
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-primary)' }} />
              <h2 className="text-lg font-bold tracking-tight">Hierarchical Analytics</h2>
              <span
                className="text-xs font-semibold tabular-nums"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                ({report.hierarchyRoots.length})
              </span>
            </div>
            <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
              Click any Program, Course, Major Topic, or Subtopic to expand its contents on demand (20 items initially, +20 with Show More).
            </p>
          </div>
          <span
            className="w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 border"
            style={{
              borderColor: 'var(--rush-border)',
              backgroundColor: 'var(--rush-surface-2)',
            }}
          >
            {hierarchySectionExpanded ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
          </span>
        </button>

        {hierarchySectionExpanded && (
          <div className="space-y-2.5">
            {visibleRoots.length === 0 ? (
              <div
                className="rounded-xl p-6 text-center text-xs"
                style={{ backgroundColor: 'var(--rush-surface-2)', color: 'var(--rush-on-muted)' }}
              >
                No hierarchical courses or topics yet. Create or import decks to view hierarchical analytics.
              </div>
            ) : (
              <>
                {visibleRoots.map((root) => (
                  <HierarchyTreeRow
                    key={root.id}
                    node={root}
                    depth={0}
                    expandedIds={expandedNodeIds}
                    loadedChildrenByParent={loadedChildrenByParent}
                    decksById={decksById}
                    onToggleExpand={handleToggleNode}
                    onLoadMoreChildren={handleLoadMoreChildren}
                    onCollapseMoreChildren={handleCollapseMoreChildren}
                    onOpenDeck={onOpenDeck}
                    onCategorizeDeck={onCategorizeDeck}
                    onTogglePinDeck={onTogglePinDeck}
                    onTogglePinCategory={onTogglePinCategory}
                  />
                ))}

                {(remainingRootCount > 0 || visibleRootCount > HIERARCHY_BATCH_SIZE) && (
                  <div className="flex items-center gap-2">
                    {remainingRootCount > 0 && (
                      <button
                        type="button"
                        data-testid="hierarchy-load-more-roots"
                        onClick={() => setVisibleRootCount((c) => c + HIERARCHY_BATCH_SIZE)}
                        className="flex-1 py-2.5 px-4 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-85 transition-opacity tabular-nums"
                        style={{
                          borderColor: 'var(--rush-border)',
                          backgroundColor: 'var(--rush-surface-2)',
                          color: 'var(--rush-primary)',
                        }}
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                        Show More (+{Math.min(HIERARCHY_BATCH_SIZE, remainingRootCount)} · {remainingRootCount} remaining)
                      </button>
                    )}
                    {visibleRootCount > HIERARCHY_BATCH_SIZE && (
                      <button
                        type="button"
                        onClick={() => setVisibleRootCount(HIERARCHY_BATCH_SIZE)}
                        className="py-2.5 px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1 hover:opacity-85 transition-opacity"
                        style={{
                          borderColor: 'var(--rush-border)',
                          backgroundColor: 'var(--rush-surface-2)',
                          color: 'var(--rush-on-muted)',
                        }}
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                        Show Less
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
