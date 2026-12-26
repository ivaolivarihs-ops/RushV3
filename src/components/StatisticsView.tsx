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
  HIERARCHY_PROGRAM_BATCH_SIZE,
  buildCollectionAnalyticsReport,
  computeHierarchyChildrenBatch,
  type DeckMasteryOverviewItem,
  type HierarchyAnalyticsNode,
  type HierarchyChildrenBatch,
} from '../utils/analyticsEngine';
import { AdaptiveDeckCounters, AdaptiveFitText } from './AdaptiveFitText';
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

const STAT_RING_SIZE = 44;
const STAT_RING_STROKE = 4;
const STAT_RING_RADIUS = (STAT_RING_SIZE - STAT_RING_STROKE) / 2;
const STAT_RING_CIRCUMFERENCE = 2 * Math.PI * STAT_RING_RADIUS;

interface HierarchyBoxGridProps {
  nodes: HierarchyAnalyticsNode[];
  depth: number;
  expandedIds: Set<string>;
  loadedChildrenByParent: Record<string, HierarchyChildrenBatch>;
  expandedChildBatchKeys: Set<string>;
  decksById: Map<string, DeckEntity>;
  onToggleExpand: (node: HierarchyAnalyticsNode) => void;
  onToggleChildBatch: (parentId: string, batchIndex: number, isLoaded: boolean) => void;
  onOpenDeck: (deckId: string) => void;
  onCategorizeDeck: (deck: DeckEntity) => void;
  onTogglePinDeck?: (deckId: string) => void;
  onTogglePinCategory?: (categoryId: string) => void;
}

interface HierarchyBoxTileProps {
  node: HierarchyAnalyticsNode;
  isExpanded: boolean;
  deckEntity: DeckEntity | null;
  onPrimaryClick: () => void;
  onOpenDeck: (deckId: string) => void;
  onCategorizeDeck: (deck: DeckEntity) => void;
  onTogglePin?: () => void;
  canPin: boolean;
}

function HierarchyBoxTile({
  node,
  isExpanded,
  deckEntity,
  onPrimaryClick,
  onOpenDeck,
  onCategorizeDeck,
  onTogglePin,
  canPin,
}: HierarchyBoxTileProps) {
  const canExpand = node.childCount > 0;
  const percent = Math.max(0, Math.min(100, node.metrics.masteryPercent));
  const dashOffset = STAT_RING_CIRCUMFERENCE * (1 - percent / 100);
  const pillLabel = canExpand
    ? `${node.childCount} Subdeck${node.childCount === 1 ? '' : 's'}`
    : node.levelLabel;

  return (
    <div
      data-testid={`hierarchy-node-${slugTestId(node.label)}`}
      className="relative rounded-2xl p-2.5 sm:p-3.5 rush-card h-[164px] sm:h-[168px] w-full min-w-0 flex flex-col justify-between select-none transition-colors"
      style={{
        borderColor: isExpanded
          ? 'var(--rush-primary)'
          : node.isPinned
            ? 'color-mix(in srgb, var(--rush-primary) 45%, var(--rush-border))'
            : undefined,
        boxShadow: isExpanded
          ? 'inset 0 0 0 1px var(--rush-primary), var(--rush-shadow)'
          : undefined,
      }}
    >
      {/* Top Row: Subdeck/Level Pill + Compact Actions */}
      <div className="flex items-center justify-between gap-1 h-6 sm:h-7 shrink-0">
        <div className="flex items-center min-w-0 flex-1 overflow-hidden">
          <span
            className="inline-flex items-center px-1.5 sm:px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-medium whitespace-nowrap truncate max-w-full border"
            style={{
              backgroundColor: 'var(--rush-surface-2)',
              borderColor: 'var(--rush-border)',
              color: 'var(--rush-on-surface)',
            }}
            title={`${node.levelLabel}${canExpand ? ` · ${node.childCount} subdecks` : ''}`}
          >
            {pillLabel}
          </span>
        </div>

        <div className="flex items-center gap-0 shrink-0">
          {canPin && onTogglePin && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTogglePin();
              }}
              aria-label={node.isPinned ? `Unpin ${node.label}` : `Pin ${node.label}`}
              title={node.isPinned ? 'Unpin' : 'Pin'}
              className="w-5 h-5 sm:w-6 sm:h-6 rounded-md inline-flex items-center justify-center hover:opacity-80"
              style={{
                color: node.isPinned ? 'var(--rush-primary)' : 'var(--rush-on-muted)',
              }}
            >
              <Pin className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${node.isPinned ? 'fill-current' : ''}`} />
            </button>
          )}
          {deckEntity && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCategorizeDeck(deckEntity);
                }}
                aria-label={`Edit category and hierarchy for ${node.label}`}
                title="Edit Category & Hierarchy"
                className="w-5 h-5 sm:w-6 sm:h-6 rounded-md inline-flex items-center justify-center hover:opacity-80"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                <Pencil className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenDeck(deckEntity.id);
                }}
                aria-label={`Open deck ${node.label}`}
                title="Open Deck"
                className="w-5 h-5 sm:w-6 sm:h-6 rounded-md inline-flex items-center justify-center hover:opacity-80"
                style={{ color: 'var(--rush-primary)' }}
              >
                <FolderOpen className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Middle Row: Adaptive Title + Cards + Always-Visible 0 / 0 / 0 + Circular % Ring */}
      <button
        type="button"
        onClick={onPrimaryClick}
        aria-expanded={canExpand ? isExpanded : undefined}
        data-testid={`hierarchy-toggle-${slugTestId(node.label)}`}
        className="w-full flex-1 min-h-0 flex items-center justify-between gap-1.5 sm:gap-2 text-left overflow-hidden focus:outline-none py-0.5"
      >
        <div className="min-w-0 flex-1 flex flex-col justify-center gap-0.5 overflow-hidden">
          <div className="w-full min-w-0">
            <AdaptiveFitText
              as="h3"
              text={node.label}
              maxFontSize={14}
              minFontSize={8.5}
              lineHeight={1.16}
              maxLines={2}
              className="font-bold tracking-tight"
            />
          </div>
          <AdaptiveFitText
            text={`${node.metrics.totalCards} Card${node.metrics.totalCards === 1 ? '' : 's'}`}
            maxFontSize={11.5}
            minFontSize={9}
            maxLines={1}
            className="font-medium tabular-nums"
            style={{ color: 'var(--rush-on-muted)' }}
          />
          <AdaptiveDeckCounters
            newCards={node.metrics.newCards}
            learningCards={node.metrics.learningCards}
            reviewCards={node.metrics.learnedCards}
            maxFontSize={11.5}
            minFontSize={8}
          />
        </div>

        {/* Circular Mastery Ring */}
        <div
          className="relative shrink-0 flex items-center justify-center w-9 h-9 sm:w-11 sm:h-11"
          aria-label={`${percent}% mastery`}
        >
          <svg
            viewBox={`0 0 ${STAT_RING_SIZE} ${STAT_RING_SIZE}`}
            className="w-full h-full -rotate-90"
          >
            <circle
              cx={STAT_RING_SIZE / 2}
              cy={STAT_RING_SIZE / 2}
              r={STAT_RING_RADIUS}
              fill="none"
              stroke="color-mix(in srgb, var(--rush-on-surface) 14%, transparent)"
              strokeWidth={STAT_RING_STROKE}
            />
            <circle
              cx={STAT_RING_SIZE / 2}
              cy={STAT_RING_SIZE / 2}
              r={STAT_RING_RADIUS}
              fill="none"
              stroke="var(--rush-primary)"
              strokeWidth={STAT_RING_STROKE}
              strokeLinecap="round"
              strokeDasharray={STAT_RING_CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <span
            className="absolute text-[10px] sm:text-[11px] font-bold tabular-nums"
            style={{ color: 'var(--rush-primary)' }}
          >
            {percent}%
          </span>
        </div>
      </button>

      {/* Compact Footer: Accuracy/Retention + Expand Indicator */}
      <div
        className="pt-1 border-t flex items-center justify-between gap-1 h-6 shrink-0 overflow-hidden"
        style={{ borderColor: 'var(--rush-border)' }}
      >
        <div className="min-w-0 flex-1">
          <AdaptiveFitText
            text={`Acc ${formatPercent(node.metrics.accuracyPercent)} · Ret ${formatPercent(node.metrics.retentionPercent)}`}
            maxFontSize={10.5}
            minFontSize={8}
            maxLines={1}
            className="font-medium tabular-nums"
            style={{ color: 'var(--rush-on-muted)' }}
          />
        </div>
        {canExpand && (
          <span
            className="inline-flex items-center shrink-0"
            style={{ color: isExpanded ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
            aria-hidden="true"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </span>
        )}
      </div>
    </div>
  );
}

function HierarchyExpandedPanel({
  parentNode,
  depth,
  expandedIds,
  loadedChildrenByParent,
  expandedChildBatchKeys,
  decksById,
  onToggleExpand,
  onToggleChildBatch,
  onOpenDeck,
  onCategorizeDeck,
  onTogglePinDeck,
  onTogglePinCategory,
}: {
  parentNode: HierarchyAnalyticsNode;
  depth: number;
  expandedIds: Set<string>;
  loadedChildrenByParent: Record<string, HierarchyChildrenBatch>;
  expandedChildBatchKeys: Set<string>;
  decksById: Map<string, DeckEntity>;
  onToggleExpand: (node: HierarchyAnalyticsNode) => void;
  onToggleChildBatch: (parentId: string, batchIndex: number, isLoaded: boolean) => void;
  onOpenDeck: (deckId: string) => void;
  onCategorizeDeck: (deck: DeckEntity) => void;
  onTogglePinDeck?: (deckId: string) => void;
  onTogglePinCategory?: (categoryId: string) => void;
}) {
  const childBatch = loadedChildrenByParent[parentNode.id];
  if (!childBatch) return null;

  const firstTen = childBatch.items.slice(0, HIERARCHY_BATCH_SIZE);
  const totalCount = childBatch.totalCount;
  const totalBatchCount = Math.ceil(totalCount / HIERARCHY_BATCH_SIZE);
  const loadedBatchCount = Math.ceil(childBatch.items.length / HIERARCHY_BATCH_SIZE);
  // Show already-loaded extra batches plus at most 1 next unloaded batch trigger (11-20, 21-30, ...)
  const visibleExtraBatchCount = Math.min(
    Math.max(0, totalBatchCount - 1),
    Math.max(1, loadedBatchCount),
  );

  return (
    <div
      data-testid={`hierarchy-container-${slugTestId(parentNode.label)}`}
      className="rounded-2xl border p-2 sm:p-3 space-y-2.5"
      style={{
        borderColor: 'color-mix(in srgb, var(--rush-primary) 35%, var(--rush-border))',
        backgroundColor: 'color-mix(in srgb, var(--rush-surface-2) 60%, transparent)',
      }}
    >
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="min-w-0 flex items-center gap-1.5 text-xs">
          <span className="font-bold truncate">{parentNode.label}</span>
          <span className="tabular-nums shrink-0" style={{ color: 'var(--rush-on-muted)' }}>
            · {totalCount} {totalCount === 1 ? 'deck' : 'decks'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onToggleExpand(parentNode)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline shrink-0"
          style={{ color: 'var(--rush-primary)' }}
        >
          <ChevronUp className="w-3.5 h-3.5" />
          Hide
        </button>
      </div>

      {/* First 10 decks appear automatically as 2-column box tiles */}
      <HierarchyBoxGrid
        nodes={firstTen}
        depth={depth + 1}
        expandedIds={expandedIds}
        loadedChildrenByParent={loadedChildrenByParent}
        expandedChildBatchKeys={expandedChildBatchKeys}
        decksById={decksById}
        onToggleExpand={onToggleExpand}
        onToggleChildBatch={onToggleChildBatch}
        onOpenDeck={onOpenDeck}
        onCategorizeDeck={onCategorizeDeck}
        onTogglePinDeck={onTogglePinDeck}
        onTogglePinCategory={onTogglePinCategory}
      />

      {/* Additional decks beyond 10 appear in collapsible 10-deck batches (11-20, 21-30, ...) */}
      {Array.from({ length: visibleExtraBatchCount }, (_, idx) => {
        const batchIndex = idx + 1;
        const startIdx = batchIndex * HIERARCHY_BATCH_SIZE;
        const endNum = Math.min(totalCount, startIdx + HIERARCHY_BATCH_SIZE);
        const batchItems = childBatch.items.slice(startIdx, startIdx + HIERARCHY_BATCH_SIZE);
        const isLoaded = batchItems.length > 0;
        const batchKey = `${parentNode.id}::batch::${batchIndex}`;
        const isBatchOpen = isLoaded && expandedChildBatchKeys.has(batchKey);
        const rangeLabel = `${startIdx + 1}–${endNum}`;

        return (
          <div key={batchKey} className="space-y-2">
            <button
              type="button"
              data-testid={`hierarchy-batch-${slugTestId(parentNode.label)}-${batchIndex}`}
              aria-expanded={isBatchOpen}
              onClick={() => onToggleChildBatch(parentNode.id, batchIndex, isLoaded)}
              className="w-full py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 hover:opacity-85 transition-opacity tabular-nums"
              style={{
                borderColor: isBatchOpen
                  ? 'color-mix(in srgb, var(--rush-primary) 45%, var(--rush-border))'
                  : 'var(--rush-border)',
                backgroundColor: 'var(--rush-surface)',
                color: isBatchOpen ? 'var(--rush-primary)' : 'var(--rush-on-surface)',
              }}
            >
              <span className="inline-flex items-center gap-1.5">
                {isBatchOpen ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
                Decks {rangeLabel}
              </span>
              <span className="text-[11px] font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                {isBatchOpen ? 'Collapse' : `Show ${endNum - startIdx}`}
              </span>
            </button>

            {isBatchOpen && (
              <HierarchyBoxGrid
                nodes={batchItems}
                depth={depth + 1}
                expandedIds={expandedIds}
                loadedChildrenByParent={loadedChildrenByParent}
                expandedChildBatchKeys={expandedChildBatchKeys}
                decksById={decksById}
                onToggleExpand={onToggleExpand}
                onToggleChildBatch={onToggleChildBatch}
                onOpenDeck={onOpenDeck}
                onCategorizeDeck={onCategorizeDeck}
                onTogglePinDeck={onTogglePinDeck}
                onTogglePinCategory={onTogglePinCategory}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function HierarchyBoxGrid({
  nodes,
  depth,
  expandedIds,
  loadedChildrenByParent,
  expandedChildBatchKeys,
  decksById,
  onToggleExpand,
  onToggleChildBatch,
  onOpenDeck,
  onCategorizeDeck,
  onTogglePinDeck,
  onTogglePinCategory,
}: HierarchyBoxGridProps) {
  // Pair items into rows of 2 so clicking any box opens its children panel cleanly right below its row
  const rows: HierarchyAnalyticsNode[][] = [];
  for (let i = 0; i < nodes.length; i += 2) {
    rows.push(nodes.slice(i, i + 2));
  }

  return (
    <div className="space-y-2.5">
      {rows.map((pair, rowIdx) => {
        const expandedInRow = pair.filter((n) => n.childCount > 0 && expandedIds.has(n.id));
        return (
          <div key={pair.map((n) => n.id).join('__') || rowIdx} className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              {pair.map((node) => {
                const isExpanded = expandedIds.has(node.id);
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
                    onToggleExpand(node);
                  } else if (deckEntity) {
                    onOpenDeck(deckEntity.id);
                  }
                };

                return (
                  <HierarchyBoxTile
                    key={node.id}
                    node={node}
                    isExpanded={isExpanded}
                    deckEntity={deckEntity}
                    onPrimaryClick={handlePrimaryClick}
                    onOpenDeck={onOpenDeck}
                    onCategorizeDeck={onCategorizeDeck}
                    onTogglePin={canPin ? handleTogglePin : undefined}
                    canPin={canPin}
                  />
                );
              })}
            </div>

            {expandedInRow.map((expandedNode) => (
              <HierarchyExpandedPanel
                key={`panel_${expandedNode.id}`}
                parentNode={expandedNode}
                depth={depth}
                expandedIds={expandedIds}
                loadedChildrenByParent={loadedChildrenByParent}
                expandedChildBatchKeys={expandedChildBatchKeys}
                decksById={decksById}
                onToggleExpand={onToggleExpand}
                onToggleChildBatch={onToggleChildBatch}
                onOpenDeck={onOpenDeck}
                onCategorizeDeck={onCategorizeDeck}
                onTogglePinDeck={onTogglePinDeck}
                onTogglePinCategory={onTogglePinCategory}
              />
            ))}
          </div>
        );
      })}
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
  // Collapsible 5-Program root batches: batch 0 (Programs 1-5) is expanded by default
  const [expandedProgramBatches, setExpandedProgramBatches] = useState<Set<number>>(
    () => new Set([0]),
  );
  const [expandedNodeIds, setExpandedNodeIds] = useState<Set<string>>(() => new Set());
  const [expandedChildBatchKeys, setExpandedChildBatchKeys] = useState<Set<string>>(
    () => new Set(),
  );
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

  const handleToggleProgramBatch = useCallback((batchIdx: number) => {
    setExpandedProgramBatches((prev) => {
      const next = new Set(prev);
      if (next.has(batchIdx)) next.delete(batchIdx);
      else next.add(batchIdx);
      return next;
    });
  }, []);

  const handleToggleNode = useCallback(
    (node: HierarchyAnalyticsNode) => {
      setExpandedNodeIds((prev) => {
        const next = new Set(prev);
        if (next.has(node.id)) {
          next.delete(node.id);
        } else {
          next.add(node.id);
          // Load first 10 children lazily on demand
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

  const handleToggleChildBatch = useCallback(
    (parentId: string, batchIndex: number, isLoaded: boolean) => {
      const batchKey = `${parentId}::batch::${batchIndex}`;
      if (!isLoaded) {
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
        setExpandedChildBatchKeys((prev) => {
          const next = new Set(prev);
          next.add(batchKey);
          return next;
        });
      } else {
        setExpandedChildBatchKeys((prev) => {
          const next = new Set(prev);
          if (next.has(batchKey)) next.delete(batchKey);
          else next.add(batchKey);
          return next;
        });
      }
    },
    [report.hierarchyIndex],
  );

  const handleOpenTopicItem = (item: DeckMasteryOverviewItem) => {
    if (item.deckId) {
      onOpenDeck(item.deckId);
    }
  };

  // Partition top-level Programs into collapsible batches of 5 (1-5, 6-10, 11-15, ...)
  const programBatches = useMemo(() => {
    const batches: Array<{
      index: number;
      startNum: number;
      endNum: number;
      items: HierarchyAnalyticsNode[];
    }> = [];
    for (let i = 0; i < report.hierarchyRoots.length; i += HIERARCHY_PROGRAM_BATCH_SIZE) {
      const slice = report.hierarchyRoots.slice(i, i + HIERARCHY_PROGRAM_BATCH_SIZE);
      batches.push({
        index: batches.length,
        startNum: i + 1,
        endNum: i + slice.length,
        items: slice,
      });
    }
    return batches;
  }, [report.hierarchyRoots]);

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

      {/* Collapsible, Lazy-Loaded Hierarchical Analytics (5-Program batches; first 10 decks + collapsible 10-deck batches) */}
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
              Top-level groups collapse in batches of 5. Click any box to view its first 10 decks automatically, with extra decks in collapsible batches of 10.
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
          <div className="space-y-3">
            {programBatches.length === 0 ? (
              <div
                className="rounded-xl p-6 text-center text-xs"
                style={{ backgroundColor: 'var(--rush-surface-2)', color: 'var(--rush-on-muted)' }}
              >
                No hierarchical courses or topics yet. Create or import decks to view hierarchical analytics.
              </div>
            ) : (
              programBatches.map((batch) => {
                const isBatchOpen = expandedProgramBatches.has(batch.index);
                return (
                  <div key={`program-batch-${batch.index}`} className="space-y-2.5">
                    <button
                      type="button"
                      data-testid={`hierarchy-program-batch-${batch.index}`}
                      aria-expanded={isBatchOpen}
                      onClick={() => handleToggleProgramBatch(batch.index)}
                      className="w-full py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 hover:opacity-85 transition-opacity tabular-nums"
                      style={{
                        borderColor: isBatchOpen
                          ? 'color-mix(in srgb, var(--rush-primary) 40%, var(--rush-border))'
                          : 'var(--rush-border)',
                        backgroundColor: 'var(--rush-surface-2)',
                        color: 'var(--rush-on-surface)',
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {isBatchOpen ? (
                          <ChevronDown className="w-3.5 h-3.5" style={{ color: 'var(--rush-primary)' }} />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--rush-on-muted)' }} />
                        )}
                        Programs {batch.startNum}–{batch.endNum}
                      </span>
                      <span className="text-[11px] font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                        {batch.items.length} {batch.items.length === 1 ? 'group' : 'groups'}
                      </span>
                    </button>

                    {isBatchOpen && (
                      <HierarchyBoxGrid
                        nodes={batch.items}
                        depth={0}
                        expandedIds={expandedNodeIds}
                        loadedChildrenByParent={loadedChildrenByParent}
                        expandedChildBatchKeys={expandedChildBatchKeys}
                        decksById={decksById}
                        onToggleExpand={handleToggleNode}
                        onToggleChildBatch={handleToggleChildBatch}
                        onOpenDeck={onOpenDeck}
                        onCategorizeDeck={onCategorizeDeck}
                        onTogglePinDeck={onTogglePinDeck}
                        onTogglePinCategory={onTogglePinCategory}
                      />
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>
    </div>
  );
}
