import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  ArrowLeft,
  ChevronRight,
  FolderOpen,
  Pencil,
  Pin,
  Search,
  X,
} from 'lucide-react';
import { type DeckEntity, type HierarchyLevel } from '../types/rush';
import {
  findHierarchyNode,
  getHierarchyLevelPluralTitle,
  nextHierarchyChildLevel,
  type HierarchyAnalyticsNode,
  type HierarchyChildrenBatch,
  type LazyHierarchyIndex,
} from '../utils/analyticsEngine';

export interface LevelAccentSpec {
  accent: string;
  shortLabel: string;
}

export const HIERARCHY_LEVEL_ACCENTS: Record<HierarchyLevel, LevelAccentSpec> = {
  PROGRAM: { accent: '#818cf8', shortLabel: 'Program' },
  COURSE: { accent: '#34d399', shortLabel: 'Course' },
  MAJOR_TOPIC: { accent: '#38bdf8', shortLabel: 'Major Topic' },
  SUBTOPIC: { accent: '#fbbf24', shortLabel: 'Subtopic' },
  SPECIFIC_LEARNING_AREA: { accent: '#fb7185', shortLabel: 'Specific Area' },
  UNCLASSIFIED: { accent: '#94a3b8', shortLabel: 'Category' },
};

export function formatSubcategoryCount(parentLevel: HierarchyLevel, count: number): string {
  const nextLevel = nextHierarchyChildLevel(parentLevel);
  const nouns: Record<HierarchyLevel, [string, string]> = {
    PROGRAM: ['program', 'programs'],
    COURSE: ['course', 'courses'],
    MAJOR_TOPIC: ['major topic', 'major topics'],
    SUBTOPIC: ['subtopic', 'subtopics'],
    SPECIFIC_LEARNING_AREA: ['learning area', 'learning areas'],
    UNCLASSIFIED: ['subcategory', 'subcategories'],
  };
  const [singular, plural] = nouns[nextLevel] ?? ['subcategory', 'subcategories'];
  return `${count} ${count === 1 ? singular : plural}`;
}

export function sortCategoryNodes(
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

function slugId(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function formatPct(val: number | null): string {
  return val === null ? '—' : `${val}%`;
}

const MAX_SEARCH_RESULTS = 60;

interface CategoryModalGridCardProps {
  node: HierarchyAnalyticsNode;
  deckEntity: DeckEntity | null;
  fallbackAccent: string;
  contextSubtitle?: string;
  canPin: boolean;
  onPrimary: (node: HierarchyAnalyticsNode) => void;
  onPin: (node: HierarchyAnalyticsNode) => void;
  onCategorize: (deck: DeckEntity) => void;
  onOpenDeckDirect: (deckId: string) => void;
}

const CategoryModalGridCard = React.memo(function CategoryModalGridCard({
  node,
  deckEntity,
  fallbackAccent,
  contextSubtitle,
  canPin,
  onPrimary,
  onPin,
  onCategorize,
  onOpenDeckDirect,
}: CategoryModalGridCardProps) {
  const hasChildren = node.childCount > 0;
  const percent = Math.max(0, Math.min(100, node.metrics.masteryPercent));
  const nodeAccent = HIERARCHY_LEVEL_ACCENTS[node.level]?.accent ?? fallbackAccent;
  const levelSpec = HIERARCHY_LEVEL_ACCENTS[node.level] ?? HIERARCHY_LEVEL_ACCENTS.UNCLASSIFIED;
  const metaLabel = hasChildren
    ? formatSubcategoryCount(node.level, node.childCount)
    : levelSpec.shortLabel;

  return (
    <div
      data-testid={`nested-modal-card-${slugId(node.label)}`}
      data-level={node.level}
      className="rush-modal-tile rush-cv-card rounded-xl p-2.5 sm:p-3 min-h-[9.25rem] h-full w-full min-w-0 flex flex-col justify-between gap-2 transition-colors"
      style={{
        borderColor: node.isPinned
          ? 'color-mix(in srgb, var(--rush-primary) 46%, var(--rush-border))'
          : undefined,
      }}
    >
      {/* Top Row: Level dot + compact count + action buttons */}
      <div className="flex items-center justify-between gap-1 min-h-[1.5rem] shrink-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: nodeAccent }}
            aria-hidden="true"
          />
          <span
            className="text-[0.656rem] font-semibold tracking-tight tabular-nums leading-snug rush-word-wrap"
            style={{ color: nodeAccent }}
          >
            {metaLabel}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {canPin && (
            <button
              type="button"
              onClick={() => onPin(node)}
              aria-label={node.isPinned ? `Unpin ${node.label}` : `Pin ${node.label}`}
              title={node.isPinned ? 'Unpin' : 'Pin'}
              className="w-6 h-6 rounded-md inline-flex items-center justify-center hover:opacity-80"
              style={{ color: node.isPinned ? nodeAccent : 'var(--rush-on-muted)' }}
            >
              <Pin className={`w-3 h-3 ${node.isPinned ? 'fill-current' : ''}`} />
            </button>
          )}
          {deckEntity && (
            <>
              <button
                type="button"
                onClick={() => onCategorize(deckEntity)}
                aria-label={`Edit category for ${node.label}`}
                title="Edit Deck Category"
                className="w-6 h-6 rounded-md inline-flex items-center justify-center hover:opacity-80"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onOpenDeckDirect(deckEntity.id)}
                aria-label={`Open deck ${node.label}`}
                title="Open Deck"
                className="w-6 h-6 rounded-md inline-flex items-center justify-center hover:opacity-80"
                style={{ color: 'var(--rush-primary)' }}
              >
                <FolderOpen className="w-3 h-3" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Clickable Body: Adaptive Title + Optional Path + Card Counts + Counters + Progress Bar */}
      <button
        type="button"
        onClick={() => onPrimary(node)}
        data-testid={`nested-modal-open-${slugId(node.label)}`}
        className="w-full flex-1 min-h-0 flex flex-col justify-between gap-2 text-left focus:outline-none group"
      >
        <div className="min-w-0 space-y-1">
          <div className="text-[0.8125rem] font-bold tracking-tight leading-snug rush-word-wrap">
            {node.label}
          </div>
          {contextSubtitle && (
            <div
              className="text-[0.625rem] font-medium leading-snug break-normal [overflow-wrap:break-word]"
              style={{ color: 'var(--rush-on-muted)' }}
            >
              {contextSubtitle}
            </div>
          )}
          <div
            className="text-[0.656rem] font-medium tabular-nums leading-snug"
            style={{ color: 'var(--rush-on-muted)' }}
          >
            {node.metrics.totalCards} {node.metrics.totalCards === 1 ? 'card' : 'cards'} · {node.metrics.learnedCards} mastered
          </div>
          <div className="inline-flex items-center gap-1.5 text-[0.656rem] font-bold tabular-nums leading-none whitespace-nowrap">
            <span style={{ color: 'var(--rush-new)' }} title="New cards">{node.metrics.newCards}</span>
            <span style={{ color: 'var(--rush-on-muted)', opacity: 0.45 }}>·</span>
            <span style={{ color: 'var(--rush-amber)' }} title="Learning cards">{node.metrics.learningCards}</span>
            <span style={{ color: 'var(--rush-on-muted)', opacity: 0.45 }}>·</span>
            <span style={{ color: 'var(--rush-known)' }} title="Review cards">{node.metrics.learnedCards}</span>
          </div>
        </div>

        <div className="space-y-1.5 pt-0.5">
          <div
            className="h-1.5 w-full rounded-full overflow-hidden"
            style={{ backgroundColor: 'color-mix(in srgb, var(--rush-on-surface) 12%, transparent)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-200"
              style={{ width: `${percent}%`, backgroundColor: nodeAccent }}
            />
          </div>
          <div className="flex items-center justify-between gap-1 text-[0.6875rem]">
            <span className="font-bold tabular-nums">{percent}%</span>
            {hasChildren ? (
              <span
                className="inline-flex items-center gap-0.5 text-[0.625rem] font-semibold shrink-0 transition-transform group-hover:translate-x-0.5"
                style={{ color: nodeAccent }}
              >
                <span>Open</span>
                <ChevronRight className="w-3 h-3" aria-hidden="true" />
              </span>
            ) : (
              <span
                className="text-[0.625rem] font-medium tabular-nums"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                Acc {formatPct(node.metrics.accuracyPercent)}
              </span>
            )}
          </div>
        </div>
      </button>
    </div>
  );
});

interface NestedCategoryModalStackProps {
  modalStack: HierarchyAnalyticsNode[];
  hierarchyIndex: LazyHierarchyIndex;
  loadedChildrenByParent: Record<string, HierarchyChildrenBatch>;
  decksById: Map<string, DeckEntity>;
  sortOrder: 'highest' | 'lowest';
  onToggleSortOrder: () => void;
  onPushNode: (node: HierarchyAnalyticsNode) => void;
  onNavigateToPath: (nodes: HierarchyAnalyticsNode[]) => void;
  onJumpToStackIndex: (index: number) => void;
  onPopModal: () => void;
  onCloseAll: () => void;
  onLoadMoreChildren: (parentId: string) => void;
  onOpenDeck: (deckId: string) => void;
  onCategorizeDeck: (deck: DeckEntity) => void;
  onTogglePinDeck?: (deckId: string) => void;
  onTogglePinCategory?: (categoryId: string) => void;
}

export function NestedCategoryModalStack({
  modalStack,
  hierarchyIndex,
  loadedChildrenByParent,
  decksById,
  sortOrder,
  onToggleSortOrder,
  onPushNode,
  onNavigateToPath,
  onJumpToStackIndex,
  onPopModal,
  onCloseAll,
  onLoadMoreChildren,
  onOpenDeck,
  onCategorizeDeck,
  onTogglePinDeck,
  onTogglePinCategory,
}: NestedCategoryModalStackProps) {
  const activeParent = modalStack[modalStack.length - 1];
  const rootProgram = modalStack[0];
  const [localSearch, setLocalSearch] = useState('');
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  // Reset search and scroll position when moving between hierarchy levels
  useEffect(() => {
    setLocalSearch('');
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [activeParent?.id]);

  // Lock background page scroll while modal stack is open
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Escape pops one modal level (closing when at root modal)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onPopModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onPopModal]);

  // Pre-collect descendant IDs inside the active node once per level so search never rebuilds the hierarchy
  const subtreeEntries = useMemo(() => {
    if (!activeParent) return [];
    const results: Array<{
      id: string;
      labelLower: string;
      levelTextLower: string;
      parentPathText: string;
    }> = [];
    const visited = new Set<string>([activeParent.id]);
    const queue: string[] = [...(hierarchyIndex.entriesById.get(activeParent.id)?.childIds ?? [])];

    while (queue.length > 0) {
      const id = queue.shift()!;
      if (visited.has(id)) continue;
      visited.add(id);
      const entry = hierarchyIndex.entriesById.get(id);
      if (!entry) continue;
      const spec = HIERARCHY_LEVEL_ACCENTS[entry.level] ?? HIERARCHY_LEVEL_ACCENTS.UNCLASSIFIED;
      const ancestors = entry.path.slice(modalStack.length, -1).map((p) => p.label);
      results.push({
        id: entry.id,
        labelLower: entry.label.toLowerCase(),
        levelTextLower: `${spec.shortLabel} ${entry.level.replace(/_/g, ' ')}`.toLowerCase(),
        parentPathText: ancestors.join(' › '),
      });
      for (const cid of entry.childIds) {
        if (!visited.has(cid)) queue.push(cid);
      }
    }
    return results;
  }, [activeParent?.id, hierarchyIndex, modalStack.length]);

  const activeBatch = activeParent ? loadedChildrenByParent[activeParent.id] : undefined;
  const trimmedSearch = localSearch.trim().toLowerCase();
  const isSearching = trimmedSearch.length > 0;

  // Efficient subtree search (categories + subdecks within the opened Program/level)
  const searchMatches = useMemo(() => {
    if (!isSearching || !activeParent) {
      return { nodes: [] as HierarchyAnalyticsNode[], pathById: new Map<string, string>(), totalMatches: 0 };
    }
    const matchedIds: Array<{ id: string; parentPathText: string }> = [];
    for (const item of subtreeEntries) {
      if (
        item.labelLower.includes(trimmedSearch) ||
        item.levelTextLower.includes(trimmedSearch) ||
        item.parentPathText.toLowerCase().includes(trimmedSearch)
      ) {
        matchedIds.push({ id: item.id, parentPathText: item.parentPathText });
      }
    }

    const pathById = new Map<string, string>();
    const materialized: HierarchyAnalyticsNode[] = [];
    const slice = matchedIds.slice(0, MAX_SEARCH_RESULTS);
    for (const match of slice) {
      const node = findHierarchyNode(hierarchyIndex, match.id);
      if (node) {
        materialized.push(node);
        if (match.parentPathText) {
          pathById.set(node.id, match.parentPathText);
        }
      }
    }

    return {
      nodes: sortCategoryNodes(materialized, sortOrder),
      pathById,
      totalMatches: matchedIds.length,
    };
  }, [activeParent, hierarchyIndex, isSearching, sortOrder, subtreeEntries, trimmedSearch]);

  const visibleChildren = useMemo(() => {
    if (isSearching) return searchMatches.nodes;
    if (!activeBatch) return [];
    return sortCategoryNodes(activeBatch.items, sortOrder);
  }, [activeBatch, isSearching, searchMatches.nodes, sortOrder]);

  const handleOpenDeckDirect = useCallback(
    (deckId: string) => {
      onCloseAll();
      onOpenDeck(deckId);
    },
    [onCloseAll, onOpenDeck],
  );

  const handlePrimaryClick = useCallback(
    (node: HierarchyAnalyticsNode) => {
      if (node.childCount > 0) {
        if (isSearching && node.path.length > 0) {
          const stackNodes: HierarchyAnalyticsNode[] = [];
          for (const segment of node.path) {
            const fresh = findHierarchyNode(hierarchyIndex, segment.id);
            if (fresh) stackNodes.push(fresh);
          }
          if (stackNodes.length > 0) {
            onNavigateToPath(stackNodes);
            return;
          }
        }
        onPushNode(node);
      } else if (node.deckId) {
        onCloseAll();
        onOpenDeck(node.deckId);
      }
    },
    [hierarchyIndex, isSearching, onCloseAll, onNavigateToPath, onOpenDeck, onPushNode],
  );

  const handleTogglePin = useCallback(
    (node: HierarchyAnalyticsNode) => {
      const deckEntity = node.deckId ? decksById.get(node.deckId) ?? null : null;
      if (deckEntity && onTogglePinDeck) {
        onTogglePinDeck(deckEntity.id);
      } else if (node.categoryId && onTogglePinCategory) {
        onTogglePinCategory(node.categoryId);
      }
    },
    [decksById, onTogglePinCategory, onTogglePinDeck],
  );

  if (!activeParent) return null;

  const childLevel = nextHierarchyChildLevel(activeParent.level);
  const childLevelTitle = getHierarchyLevelPluralTitle(childLevel);
  const childAccent = HIERARCHY_LEVEL_ACCENTS[childLevel]?.accent ?? '#818cf8';
  const parentAccent = HIERARCHY_LEVEL_ACCENTS[activeParent.level]?.accent ?? '#818cf8';
  const parentProgress = Math.max(0, Math.min(100, activeParent.metrics.masteryPercent));
  const totalChildrenCount = activeBatch?.totalCount ?? activeParent.childCount;
  const remainingCount = activeBatch ? Math.max(0, activeBatch.totalCount - activeBatch.items.length) : 0;
  const depthCount = modalStack.length;
  const backdropLayers = Math.min(2, Math.max(0, depthCount - 1));
  const parentDeck = activeParent.deckId ? decksById.get(activeParent.deckId) ?? null : null;

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (isSearching || !activeBatch?.hasMore) return;
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 140) {
      onLoadMoreChildren(activeParent.id);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-2.5 sm:p-6 bg-black/70 backdrop-blur-[2px]"
      onClick={onCloseAll}
      data-testid="nested-category-modal-backdrop"
    >
      <div
        className="relative w-full max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Lightweight stacked ancestor modal peek layers inheriting the active theme */}
        {Array.from({ length: backdropLayers }, (_, idx) => {
          const layer = backdropLayers - idx;
          const scale = 1 - layer * 0.035;
          const translateY = -layer * 12;
          return (
            <div
              key={`stack-layer-${layer}`}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-2xl rush-modal-surface transition-transform duration-200"
              style={{
                opacity: Math.max(0.42, 0.84 - layer * 0.16),
                transform: `translateY(${translateY}px) scale(${scale})`,
                transformOrigin: 'top center',
              }}
            />
          );
        })}

        {/* Active Top Modal — inherits active theme (glossy / dark / light) */}
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="nested-category-modal-title"
          data-testid="nested-category-modal"
          data-modal-depth={depthCount}
          data-level={childLevel}
          className="relative z-10 w-full max-h-[85vh] rounded-2xl rush-modal-surface flex flex-col overflow-hidden transition-all duration-150"
        >
          {/* Pinned Modal Header */}
          <header
            className="shrink-0 px-3.5 sm:px-5 pt-3.5 pb-3 border-b space-y-2.5"
            style={{ borderColor: 'var(--rush-border)' }}
          >
            {/* Navigation Controls Row */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={onPopModal}
                  aria-label={depthCount > 1 ? 'Back to previous category level' : 'Back to Statistics'}
                  data-testid="nested-modal-back"
                  className="h-8 px-2.5 rounded-xl rush-gloss-btn inline-flex items-center gap-1.5 text-xs font-semibold hover:opacity-85 transition-opacity shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: childAccent }}
                    aria-hidden="true"
                  />
                  <h2
                    id="nested-category-modal-title"
                    className="text-sm sm:text-base font-bold tracking-tight truncate"
                  >
                    {childLevelTitle}
                  </h2>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {parentDeck && (
                  <button
                    type="button"
                    onClick={() => handleOpenDeckDirect(parentDeck.id)}
                    className="h-8 px-2.5 rounded-xl rush-gloss-btn text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity"
                    style={{ color: 'var(--rush-primary)' }}
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Open Deck</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onCloseAll}
                  aria-label="Close modal"
                  data-testid="nested-modal-close"
                  className="w-8 h-8 rounded-xl rush-gloss-btn inline-flex items-center justify-center hover:opacity-85 transition-opacity"
                  style={{ color: 'var(--rush-on-muted)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Parent Context + Breadcrumb + Aggregated Progress */}
            <div className="space-y-1.5 px-0.5">
              {modalStack.length > 1 && (
                <nav
                  aria-label="Category hierarchy breadcrumb"
                  className="flex items-center gap-1 text-[0.6875rem] overflow-x-auto whitespace-nowrap"
                  style={{ color: 'var(--rush-on-muted)' }}
                >
                  {modalStack.map((crumb, idx) => {
                    const isCurrent = idx === modalStack.length - 1;
                    return (
                      <React.Fragment key={crumb.id}>
                        {isCurrent ? (
                          <span className="font-semibold" style={{ color: parentAccent }}>
                            {crumb.label}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onJumpToStackIndex(idx)}
                            className="hover:underline transition-opacity"
                            style={{ color: 'var(--rush-on-muted)' }}
                          >
                            {crumb.label}
                          </button>
                        )}
                        {!isCurrent && <span aria-hidden="true">›</span>}
                      </React.Fragment>
                    );
                  })}
                </nav>
              )}

              <div className="flex items-baseline justify-between gap-3">
                <h3
                  data-testid="nested-modal-parent-name"
                  className="text-base sm:text-lg font-bold tracking-tight truncate min-w-0"
                >
                  {activeParent.label}
                </h3>
                <span
                  className="text-sm font-bold tabular-nums shrink-0"
                  style={{ color: parentAccent }}
                >
                  {parentProgress}%
                </span>
              </div>

              <div
                className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                <span>
                  {formatSubcategoryCount(activeParent.level, totalChildrenCount)} · {activeParent.metrics.totalCards} {activeParent.metrics.totalCards === 1 ? 'card' : 'cards'} · {activeParent.metrics.learnedCards} mastered
                </span>
                <span>
                  Acc {formatPct(activeParent.metrics.accuracyPercent)} · Ret {formatPct(activeParent.metrics.retentionPercent)}
                </span>
              </div>

              <div
                className="h-1.5 w-full rounded-full overflow-hidden"
                style={{ backgroundColor: 'color-mix(in srgb, var(--rush-on-surface) 12%, transparent)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{ width: `${parentProgress}%`, backgroundColor: parentAccent }}
                />
              </div>
            </div>

            {/* Always-Visible In-Modal Search + Sort Row */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <div
                className="relative flex items-center rounded-xl border px-2.5 h-8.5 flex-1 min-w-0"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                }}
              >
                <Search className="w-3.5 h-3.5 shrink-0 mr-1.5" style={{ color: 'var(--rush-on-muted)' }} />
                <input
                  type="text"
                  value={localSearch}
                  onChange={(e) => setLocalSearch(e.target.value)}
                  placeholder={`Search within ${activeParent.label}...`}
                  aria-label={`Search categories and subdecks within ${activeParent.label}`}
                  data-testid="nested-modal-search"
                  className="w-full bg-transparent text-xs outline-none"
                />
                {localSearch && (
                  <button
                    type="button"
                    onClick={() => setLocalSearch('')}
                    aria-label="Clear modal search"
                    className="p-0.5 hover:opacity-75"
                  >
                    <X className="w-3 h-3" style={{ color: 'var(--rush-on-muted)' }} />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={onToggleSortOrder}
                className="h-8.5 px-2.5 rounded-xl rush-gloss-btn text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity shrink-0"
              >
                <ArrowDownUp className="w-3.5 h-3.5" style={{ color: 'var(--rush-primary)' }} />
                <span>{sortOrder === 'highest' ? 'Highest %' : 'Lowest %'}</span>
              </button>
            </div>
          </header>

          {/* Independently Scrollable Two-Column Grid Body */}
          <div
            ref={scrollBodyRef}
            onScroll={handleScroll}
            data-testid="nested-modal-scroll-body"
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain rush-custom-scroll px-3.5 sm:px-5 py-3.5 pb-6 space-y-3"
          >
            {isSearching && (
              <div
                className="text-[0.6875rem] font-medium tabular-nums px-0.5"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                {searchMatches.totalMatches === 0
                  ? `No matches inside ${rootProgram?.id === activeParent.id ? activeParent.label : `${activeParent.label}`}`
                  : searchMatches.totalMatches > MAX_SEARCH_RESULTS
                    ? `Showing top ${MAX_SEARCH_RESULTS} of ${searchMatches.totalMatches} matches`
                    : `${searchMatches.totalMatches} ${searchMatches.totalMatches === 1 ? 'match' : 'matches'} found`}
              </div>
            )}

            {!isSearching && !activeBatch ? (
              <div className="py-12 text-center text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                Loading {childLevelTitle.toLowerCase()}...
              </div>
            ) : visibleChildren.length === 0 ? (
              <div
                className="rounded-xl p-6 text-center text-xs border"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                  color: 'var(--rush-on-muted)',
                }}
              >
                {isSearching
                  ? `No categories or subdecks match "${localSearch.trim()}".`
                  : `No subcategories found under ${activeParent.label}.`}
              </div>
            ) : (
              <>
                <div
                  data-testid="nested-modal-grid"
                  className="grid grid-cols-2 gap-2.5 sm:gap-3"
                >
                  {visibleChildren.map((node) => {
                    const deckEntity = node.deckId ? decksById.get(node.deckId) ?? null : null;
                    const canPin = Boolean(
                      (deckEntity && onTogglePinDeck) || (node.categoryId && onTogglePinCategory),
                    );
                    return (
                      <CategoryModalGridCard
                        key={node.id}
                        node={node}
                        deckEntity={deckEntity}
                        fallbackAccent={childAccent}
                        contextSubtitle={isSearching ? searchMatches.pathById.get(node.id) : undefined}
                        canPin={canPin}
                        onPrimary={handlePrimaryClick}
                        onPin={handleTogglePin}
                        onCategorize={onCategorizeDeck}
                        onOpenDeckDirect={handleOpenDeckDirect}
                      />
                    );
                  })}
                </div>

                {!isSearching && activeBatch?.hasMore && (
                  <button
                    type="button"
                    data-testid="nested-modal-load-more"
                    onClick={() => onLoadMoreChildren(activeParent.id)}
                    className="w-full py-2.5 px-4 rounded-xl rush-gloss-btn text-xs font-semibold hover:opacity-85 transition-opacity tabular-nums"
                  >
                    Load more ({remainingCount} remaining)
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
