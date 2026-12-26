import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  ChevronDown,
  ChevronRight,
  ChevronUp,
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
  type HierarchyLevel,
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
import { CreateCategoryModal } from './DeckModals';
import { StudyHeatmap } from './StudyHeatmap';

interface StatisticsViewProps {
  collection: RushCollection;
  onOpenDeck: (deckId: string) => void;
  onCategorizeDeck: (deck: DeckEntity) => void;
  onTogglePinDeck?: (deckId: string) => void;
  onTogglePinCategory?: (categoryId: string) => void;
  onCreateCategory?: (name: string, level: CategoryLevel, parentId: string | null) => CategoryEntity;
}

interface LevelVisualStyle {
  accent: string;
  badgeBg: string;
  badgeBorder: string;
  shortLabel: string;
}

const LEVEL_VISUAL_STYLES: Record<HierarchyLevel, LevelVisualStyle> = {
  PROGRAM: {
    accent: '#818cf8',
    badgeBg: 'rgba(129, 140, 248, 0.14)',
    badgeBorder: 'rgba(129, 140, 248, 0.36)',
    shortLabel: 'Program',
  },
  COURSE: {
    accent: '#34d399',
    badgeBg: 'rgba(52, 211, 153, 0.14)',
    badgeBorder: 'rgba(52, 211, 153, 0.36)',
    shortLabel: 'Course',
  },
  MAJOR_TOPIC: {
    accent: '#38bdf8',
    badgeBg: 'rgba(56, 189, 248, 0.14)',
    badgeBorder: 'rgba(56, 189, 248, 0.36)',
    shortLabel: 'Major Topic',
  },
  SUBTOPIC: {
    accent: '#fbbf24',
    badgeBg: 'rgba(251, 191, 36, 0.14)',
    badgeBorder: 'rgba(251, 191, 36, 0.36)',
    shortLabel: 'Subtopic',
  },
  SPECIFIC_LEARNING_AREA: {
    accent: '#fb7185',
    badgeBg: 'rgba(251, 113, 133, 0.14)',
    badgeBorder: 'rgba(251, 113, 133, 0.36)',
    shortLabel: 'Specific Area',
  },
  UNCLASSIFIED: {
    accent: '#94a3b8',
    badgeBg: 'rgba(148, 163, 184, 0.14)',
    badgeBorder: 'rgba(148, 163, 184, 0.32)',
    shortLabel: 'Category',
  },
};

function sortHierarchyNodes(
  nodes: readonly HierarchyAnalyticsNode[],
  sortOrder: 'highest' | 'lowest',
): HierarchyAnalyticsNode[] {
  return [...nodes].sort((a, b) => {
    const pinDiff = Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned));
    if (pinDiff !== 0) return pinDiff;
    const masteryDiff =
      sortOrder === 'highest'
        ? b.metrics.masteryPercent - a.metrics.masteryPercent
        : a.metrics.masteryPercent - b.metrics.masteryPercent;
    if (masteryDiff !== 0) return masteryDiff;
    return a.label.localeCompare(b.label);
  });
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
  sortOrder: 'highest' | 'lowest';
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
  const visual = LEVEL_VISUAL_STYLES[node.level] ?? LEVEL_VISUAL_STYLES.UNCLASSIFIED;
  const badgeText = canExpand
    ? `${visual.shortLabel} · ${node.childCount}`
    : visual.shortLabel;

  return (
    <div
      data-testid={`hierarchy-node-${slugTestId(node.label)}`}
      data-level={node.level}
      className="relative rounded-2xl p-2.5 sm:p-3 rush-card h-[148px] sm:h-[156px] w-full min-w-0 flex flex-col justify-between select-none transition-colors border-l-[3px]"
      style={{
        borderLeftColor: visual.accent,
        borderColor: isExpanded
          ? visual.accent
          : node.isPinned
            ? 'color-mix(in srgb, var(--rush-primary) 45%, var(--rush-border))'
            : undefined,
        boxShadow: isExpanded
          ? `inset 0 0 0 1px ${visual.accent}, var(--rush-shadow)`
          : undefined,
      }}
    >
      {/* Top Row: Color-Coded Level Badge + Compact Actions */}
      <div className="flex items-center justify-between gap-1 h-6 shrink-0">
        <div className="flex items-center min-w-0 flex-1 overflow-hidden">
          <div
            data-testid={`hierarchy-level-badge-${slugTestId(node.label)}`}
            className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md max-w-full min-w-0 border overflow-hidden"
            style={{
              backgroundColor: visual.badgeBg,
              borderColor: visual.badgeBorder,
              color: visual.accent,
            }}
            title={`${node.levelLabel}${canExpand ? ` · ${node.childCount} subdeck${node.childCount === 1 ? '' : 's'}` : ''}`}
          >
            <AdaptiveFitText
              as="span"
              text={badgeText}
              maxFontSize={10}
              minFontSize={7.5}
              maxLines={1}
              className="font-bold tracking-tight tabular-nums"
            />
          </div>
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
                color: node.isPinned ? visual.accent : 'var(--rush-on-muted)',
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
                aria-label={`Edit category for ${node.label}`}
                title="Edit Deck Category"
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
              minFontSize={7.5}
              lineHeight={1.15}
              maxLines={2}
              maxHeight={34}
              className="font-bold tracking-tight"
            />
          </div>
          <AdaptiveFitText
            text={`${node.metrics.totalCards} Card${node.metrics.totalCards === 1 ? '' : 's'}`}
            maxFontSize={11.5}
            minFontSize={7.5}
            maxLines={1}
            className="font-medium tabular-nums"
            style={{ color: 'var(--rush-on-muted)' }}
          />
          <AdaptiveDeckCounters
            newCards={node.metrics.newCards}
            learningCards={node.metrics.learningCards}
            reviewCards={node.metrics.learnedCards}
            maxFontSize={11.5}
            minFontSize={7.5}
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
              stroke={visual.accent}
              strokeWidth={STAT_RING_STROKE}
              strokeLinecap="round"
              strokeDasharray={STAT_RING_CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <span
            className="absolute text-[10px] sm:text-[11px] font-bold tabular-nums"
            style={{ color: 'var(--rush-on-surface)' }}
          >
            {percent}%
          </span>
        </div>
      </button>

      {/* Progress Bar + Compact Footer: Accuracy/Retention + Expand Indicator */}
      <div className="space-y-1 shrink-0">
        <div
          className="h-1 w-full rounded-full overflow-hidden"
          style={{ backgroundColor: 'color-mix(in srgb, var(--rush-on-surface) 10%, transparent)' }}
        >
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{ width: `${percent}%`, backgroundColor: visual.accent }}
          />
        </div>
        <div className="flex items-center justify-between gap-1 h-4 overflow-hidden">
          <div className="min-w-0 flex-1">
            <AdaptiveFitText
              text={`Acc ${formatPercent(node.metrics.accuracyPercent)} · Ret ${formatPercent(node.metrics.retentionPercent)}`}
              maxFontSize={10}
              minFontSize={7.5}
              maxLines={1}
              className="font-medium tabular-nums"
              style={{ color: 'var(--rush-on-muted)' }}
            />
          </div>
          {canExpand && (
            <span
              className="inline-flex items-center shrink-0"
              style={{ color: isExpanded ? visual.accent : 'var(--rush-on-muted)' }}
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
    </div>
  );
}

function HierarchyExpandedPanel({
  parentNode,
  depth,
  sortOrder,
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
  sortOrder: 'highest' | 'lowest';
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

  const visual = LEVEL_VISUAL_STYLES[parentNode.level] ?? LEVEL_VISUAL_STYLES.UNCLASSIFIED;
  const sortedLoadedItems = sortHierarchyNodes(childBatch.items, sortOrder);
  const firstTen = sortedLoadedItems.slice(0, HIERARCHY_BATCH_SIZE);
  const totalCount = childBatch.totalCount;
  const totalBatchCount = Math.ceil(totalCount / HIERARCHY_BATCH_SIZE);
  const loadedBatchCount = Math.ceil(sortedLoadedItems.length / HIERARCHY_BATCH_SIZE);
  // Show already-loaded extra batches plus at most 1 next unloaded batch trigger (11-20, 21-30, ...)
  const visibleExtraBatchCount = Math.min(
    Math.max(0, totalBatchCount - 1),
    Math.max(1, loadedBatchCount),
  );

  return (
    <div
      data-testid={`hierarchy-container-${slugTestId(parentNode.label)}`}
      className="ml-1.5 sm:ml-3 pl-2.5 sm:pl-3.5 border-l-2 rounded-r-2xl py-2.5 pr-2 sm:pr-3 space-y-2.5"
      style={{
        borderLeftColor: visual.accent,
        backgroundColor: 'color-mix(in srgb, var(--rush-surface-2) 55%, transparent)',
      }}
    >
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="min-w-0 flex items-center gap-1.5 text-xs">
          <span
            className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide shrink-0"
            style={{
              backgroundColor: visual.badgeBg,
              color: visual.accent,
            }}
          >
            {visual.shortLabel}
          </span>
          <span className="font-bold truncate">{parentNode.label}</span>
          <span className="tabular-nums shrink-0" style={{ color: 'var(--rush-on-muted)' }}>
            · {totalCount} {totalCount === 1 ? 'subdeck' : 'subdecks'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onToggleExpand(parentNode)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline shrink-0"
          style={{ color: visual.accent }}
        >
          <ChevronUp className="w-3.5 h-3.5" />
          Hide
        </button>
      </div>

      {/* First 10 subdecks appear automatically as 2-column box tiles */}
      <HierarchyBoxGrid
        nodes={firstTen}
        depth={depth + 1}
        sortOrder={sortOrder}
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
        const batchItems = sortedLoadedItems.slice(startIdx, startIdx + HIERARCHY_BATCH_SIZE);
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
                  ? visual.badgeBorder
                  : 'var(--rush-border)',
                backgroundColor: 'var(--rush-surface)',
                color: isBatchOpen ? visual.accent : 'var(--rush-on-surface)',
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
                sortOrder={sortOrder}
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
  sortOrder,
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
                sortOrder={sortOrder}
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
  onCreateCategory,
}: StatisticsViewProps) {
  const [sectionExpanded, setSectionExpanded] = useState(true);
  const [sortOrder, setSortOrder] = useState<'highest' | 'lowest'>('highest');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateCategory, setShowCreateCategory] = useState(false);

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

  // Search-only filter (checks root label and descendant entry labels cleanly) + mastery sort
  const filteredAndSortedRoots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matchesSubtree = (entryId: string, visited: Set<string>): boolean => {
      if (visited.has(entryId)) return false;
      visited.add(entryId);
      const entry = report.hierarchyIndex.entriesById.get(entryId);
      if (!entry) return false;
      const levelText = `${LEVEL_VISUAL_STYLES[entry.level].shortLabel} ${entry.level.replace(/_/g, ' ')}`.toLowerCase();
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
    return sortHierarchyNodes(filtered, sortOrder);
  }, [report.hierarchyRoots, report.hierarchyIndex, searchQuery, sortOrder]);

  // Partition top-level Programs into collapsible batches of 5 (1-5, 6-10, 11-15, ...)
  const programBatches = useMemo(() => {
    const batches: Array<{
      index: number;
      startNum: number;
      endNum: number;
      items: HierarchyAnalyticsNode[];
    }> = [];
    for (let i = 0; i < filteredAndSortedRoots.length; i += HIERARCHY_PROGRAM_BATCH_SIZE) {
      const slice = filteredAndSortedRoots.slice(i, i + HIERARCHY_PROGRAM_BATCH_SIZE);
      batches.push({
        index: batches.length,
        startNum: i + 1,
        endNum: i + slice.length,
        items: slice,
      });
    }
    return batches;
  }, [filteredAndSortedRoots]);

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

      {/* Unified Categorical Learning Progress (Single 5-Level Lazy Hierarchy Analytics System) */}
      <section
        aria-label="Categorical Learning Progress"
        data-testid="categorical-learning-progress-section"
        className="rounded-2xl p-4 sm:p-5 rush-card space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <button
            type="button"
            onClick={() => setSectionExpanded((prev) => !prev)}
            aria-expanded={sectionExpanded}
            data-testid="categorical-section-toggle"
            className="flex-1 min-w-[200px] text-left focus:outline-none space-y-0.5"
          >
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
              Program → Course → Major Topic → Subtopic → Specific Learning Area. Expand any level to inspect progress.
            </p>
          </button>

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

            <button
              type="button"
              onClick={() => setSectionExpanded((prev) => !prev)}
              aria-label={sectionExpanded ? 'Collapse Categorical Learning Progress' : 'Expand Categorical Learning Progress'}
              className="w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 border hover:opacity-85"
              style={{
                borderColor: 'var(--rush-border)',
                backgroundColor: 'var(--rush-surface-2)',
              }}
            >
              {sectionExpanded ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {sectionExpanded && (
          <div className="space-y-3">
            {/* Hierarchy Level Color Legend + Search-Only Filter */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5" aria-label="Hierarchy level legend">
                {(
                  ['PROGRAM', 'COURSE', 'MAJOR_TOPIC', 'SUBTOPIC', 'SPECIFIC_LEARNING_AREA'] as const
                ).map((lvl) => {
                  const style = LEVEL_VISUAL_STYLES[lvl];
                  return (
                    <span
                      key={lvl}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border"
                      style={{
                        backgroundColor: style.badgeBg,
                        borderColor: style.badgeBorder,
                        color: style.accent,
                      }}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: style.accent }}
                      />
                      {style.shortLabel}
                    </span>
                  );
                })}
              </div>

              {/* Search-Only Filter (never creates categories) */}
              <div
                className="relative flex items-center rounded-xl border px-2.5 h-8 min-w-[180px] flex-1 sm:flex-initial sm:w-56"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                }}
              >
                <Search className="w-3.5 h-3.5 shrink-0 mr-1.5" style={{ color: 'var(--rush-on-muted)' }} />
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
                    <X className="w-3 h-3" style={{ color: 'var(--rush-on-muted)' }} />
                  </button>
                )}
              </div>
            </div>

            {programBatches.length === 0 ? (
              <div
                className="rounded-xl p-6 text-center text-xs"
                style={{ backgroundColor: 'var(--rush-surface-2)', color: 'var(--rush-on-muted)' }}
              >
                {searchQuery.trim()
                  ? `No categories or decks match "${searchQuery.trim()}".`
                  : 'No categorized programs or courses yet. Create a category or import decks to track learning progress.'}
              </div>
            ) : (
              programBatches.map((batch) => {
                const isBatchOpen = expandedProgramBatches.has(batch.index);
                return (
                  <div key={`program-batch-${batch.index}`} className="space-y-2.5">
                    {programBatches.length > 1 && (
                      <button
                        type="button"
                        data-testid={`hierarchy-program-batch-${batch.index}`}
                        aria-expanded={isBatchOpen}
                        onClick={() => handleToggleProgramBatch(batch.index)}
                        className="w-full py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 hover:opacity-85 transition-opacity tabular-nums"
                        style={{
                          borderColor: isBatchOpen
                            ? LEVEL_VISUAL_STYLES.PROGRAM.badgeBorder
                            : 'var(--rush-border)',
                          backgroundColor: 'var(--rush-surface-2)',
                          color: 'var(--rush-on-surface)',
                        }}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {isBatchOpen ? (
                            <ChevronDown className="w-3.5 h-3.5" style={{ color: LEVEL_VISUAL_STYLES.PROGRAM.accent }} />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--rush-on-muted)' }} />
                          )}
                          Programs {batch.startNum}–{batch.endNum}
                        </span>
                        <span className="text-[11px] font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                          {batch.items.length} {batch.items.length === 1 ? 'program' : 'programs'}
                        </span>
                      </button>
                    )}

                    {(programBatches.length === 1 || isBatchOpen) && (
                      <HierarchyBoxGrid
                        nodes={batch.items}
                        depth={0}
                        sortOrder={sortOrder}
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
