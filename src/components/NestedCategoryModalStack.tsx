import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  getHierarchyLevelPluralTitle,
  nextHierarchyChildLevel,
  type HierarchyAnalyticsNode,
  type HierarchyChildrenBatch,
} from '../utils/analyticsEngine';
import { AdaptiveDeckCounters, AdaptiveFitText } from './AdaptiveFitText';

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

interface NestedCategoryModalStackProps {
  modalStack: HierarchyAnalyticsNode[];
  loadedChildrenByParent: Record<string, HierarchyChildrenBatch>;
  decksById: Map<string, DeckEntity>;
  sortOrder: 'highest' | 'lowest';
  onToggleSortOrder: () => void;
  onPushNode: (node: HierarchyAnalyticsNode) => void;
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
  loadedChildrenByParent,
  decksById,
  sortOrder,
  onToggleSortOrder,
  onPushNode,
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
  const [localSearch, setLocalSearch] = useState('');
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  // Reset local modal filter and scroll position whenever switching nested modal level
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

  const activeBatch = activeParent ? loadedChildrenByParent[activeParent.id] : undefined;

  const visibleChildren = useMemo(() => {
    if (!activeBatch) return [];
    const q = localSearch.trim().toLowerCase();
    const filtered = q
      ? activeBatch.items.filter((item) => {
          const levelText = `${HIERARCHY_LEVEL_ACCENTS[item.level].shortLabel} ${item.level.replace(/_/g, ' ')}`.toLowerCase();
          return item.label.toLowerCase().includes(q) || levelText.includes(q);
        })
      : activeBatch.items;
    return sortCategoryNodes(filtered, sortOrder);
  }, [activeBatch, localSearch, sortOrder]);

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
    if (!activeBatch?.hasMore) return;
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 140) {
      onLoadMoreChildren(activeParent.id);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-2.5 sm:p-6 bg-black/75"
      onClick={onCloseAll}
      data-testid="nested-category-modal-backdrop"
    >
      <div
        className="relative w-full max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Lightweight stacked ancestor modal peek layers sized strictly to active modal */}
        {Array.from({ length: backdropLayers }, (_, idx) => {
          const layer = backdropLayers - idx;
          const scale = 1 - layer * 0.035;
          const translateY = -layer * 12;
          return (
            <div
              key={`stack-layer-${layer}`}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-2xl border transition-transform duration-200"
              style={{
                backgroundColor: 'var(--rush-surface-3)',
                borderColor: 'var(--rush-border)',
                opacity: Math.max(0.45, 0.85 - layer * 0.16),
                transform: `translateY(${translateY}px) scale(${scale})`,
                transformOrigin: 'top center',
              }}
            />
          );
        })}

        {/* Active Top Modal (100% opaque elevated surface so underlying content never bleeds through) */}
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="nested-category-modal-title"
          data-testid="nested-category-modal"
          data-modal-depth={depthCount}
          data-level={childLevel}
          className="relative z-10 w-full max-h-[84vh] rounded-2xl border flex flex-col overflow-hidden shadow-2xl transition-all duration-150"
          style={{
            backgroundColor: 'var(--rush-bg-2)',
            borderColor: 'var(--rush-border-top)',
            color: 'var(--rush-on-surface)',
          }}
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
                  className="h-8 px-2.5 rounded-xl border inline-flex items-center gap-1.5 text-xs font-semibold hover:opacity-85 transition-opacity shrink-0"
                  style={{
                    borderColor: 'var(--rush-border)',
                    backgroundColor: 'var(--rush-surface-2)',
                    color: 'var(--rush-on-surface)',
                  }}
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
                    onClick={() => {
                      onCloseAll();
                      onOpenDeck(parentDeck.id);
                    }}
                    className="h-8 px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity"
                    style={{
                      backgroundColor: 'var(--rush-surface-2)',
                      color: 'var(--rush-primary)',
                    }}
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
                  className="w-8 h-8 rounded-xl border inline-flex items-center justify-center hover:opacity-85 transition-opacity"
                  style={{
                    borderColor: 'var(--rush-border)',
                    backgroundColor: 'var(--rush-surface-2)',
                    color: 'var(--rush-on-muted)',
                  }}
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
                  className="flex items-center gap-1 text-[11px] overflow-x-auto whitespace-nowrap"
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

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                <span>
                  {formatSubcategoryCount(activeParent.level, totalChildrenCount)} · {activeParent.metrics.totalCards} {activeParent.metrics.totalCards === 1 ? 'card' : 'cards'} · {activeParent.metrics.learnedCards} mastered
                </span>
                <span>
                  Acc {formatPct(activeParent.metrics.accuracyPercent)} · Ret {formatPct(activeParent.metrics.retentionPercent)}
                </span>
              </div>

              <div
                className="h-1.5 w-full rounded-full overflow-hidden"
                style={{ backgroundColor: 'color-mix(in srgb, var(--rush-on-surface) 10%, transparent)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{ width: `${parentProgress}%`, backgroundColor: parentAccent }}
                />
              </div>
            </div>

            {/* Modal Search (for larger lists) & Sort Row */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              {totalChildrenCount > 4 ? (
                <div
                  className="relative flex items-center rounded-xl border px-2.5 h-8 flex-1 min-w-0"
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
                    placeholder={`Filter ${childLevelTitle.toLowerCase()}...`}
                    aria-label={`Filter ${childLevelTitle.toLowerCase()}`}
                    data-testid="nested-modal-search"
                    className="w-full bg-transparent text-xs outline-none"
                  />
                  {localSearch && (
                    <button
                      type="button"
                      onClick={() => setLocalSearch('')}
                      aria-label="Clear modal filter"
                      className="p-0.5 hover:opacity-75"
                    >
                      <X className="w-3 h-3" style={{ color: 'var(--rush-on-muted)' }} />
                    </button>
                  )}
                </div>
              ) : (
                <span className="text-[11px]" style={{ color: 'var(--rush-on-muted)' }}>
                  Select any category to inspect deeper progress
                </span>
              )}

              <button
                type="button"
                onClick={onToggleSortOrder}
                className="h-8 px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity shrink-0"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                  color: 'var(--rush-on-surface)',
                }}
              >
                <ArrowDownUp className="w-3.5 h-3.5" style={{ color: 'var(--rush-primary)' }} />
                <span>{sortOrder === 'highest' ? 'Highest %' : 'Lowest %'}</span>
              </button>
            </div>
          </header>

          {/* Independently Scrollable Modal Body */}
          <div
            ref={scrollBodyRef}
            onScroll={handleScroll}
            data-testid="nested-modal-scroll-body"
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 sm:px-5 py-3.5 pb-6 space-y-2.5"
          >
            {!activeBatch ? (
              <div className="py-12 text-center text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                Loading {childLevelTitle.toLowerCase()}...
              </div>
            ) : visibleChildren.length === 0 ? (
              <div
                className="rounded-xl p-6 text-center text-xs"
                style={{ backgroundColor: 'var(--rush-surface-2)', color: 'var(--rush-on-muted)' }}
              >
                {localSearch.trim()
                  ? `No ${childLevelTitle.toLowerCase()} match "${localSearch.trim()}".`
                  : `No subcategories found under ${activeParent.label}.`}
              </div>
            ) : (
              <>
                {visibleChildren.map((node) => {
                  const hasChildren = node.childCount > 0;
                  const percent = Math.max(0, Math.min(100, node.metrics.masteryPercent));
                  const nodeAccent = HIERARCHY_LEVEL_ACCENTS[node.level]?.accent ?? childAccent;
                  const deckEntity = node.deckId ? decksById.get(node.deckId) ?? null : null;
                  const canPinDeck = Boolean(deckEntity && onTogglePinDeck);
                  const canPinCat = Boolean(!canPinDeck && node.categoryId && onTogglePinCategory);
                  const canPin = canPinDeck || canPinCat;
                  const metaPrefix = hasChildren
                    ? formatSubcategoryCount(node.level, node.childCount)
                    : HIERARCHY_LEVEL_ACCENTS[node.level].shortLabel;

                  const handlePrimary = () => {
                    if (hasChildren) {
                      onPushNode(node);
                    } else if (deckEntity) {
                      onCloseAll();
                      onOpenDeck(deckEntity.id);
                    }
                  };

                  const handlePin = () => {
                    if (deckEntity && onTogglePinDeck) {
                      onTogglePinDeck(deckEntity.id);
                    } else if (node.categoryId && onTogglePinCategory) {
                      onTogglePinCategory(node.categoryId);
                    }
                  };

                  return (
                    <div
                      key={node.id}
                      data-testid={`nested-modal-card-${slugId(node.label)}`}
                      data-level={node.level}
                      className="rounded-xl border transition-colors"
                      style={{
                        borderColor: node.isPinned
                          ? 'color-mix(in srgb, var(--rush-primary) 42%, var(--rush-border))'
                          : 'var(--rush-border)',
                        backgroundColor: 'var(--rush-surface-3)',
                      }}
                    >
                      <div className="p-3 sm:p-3.5 space-y-2.5">
                        {/* Primary clickable area */}
                        <button
                          type="button"
                          onClick={handlePrimary}
                          data-testid={`nested-modal-open-${slugId(node.label)}`}
                          className="w-full text-left focus:outline-none space-y-2"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <AdaptiveFitText
                                as="div"
                                text={node.label}
                                maxFontSize={14.5}
                                minFontSize={10.5}
                                maxLines={2}
                                className="font-bold tracking-tight"
                              />
                              <div
                                className="text-xs tabular-nums truncate"
                                style={{ color: 'var(--rush-on-muted)' }}
                              >
                                {metaPrefix} · {node.metrics.totalCards} {node.metrics.totalCards === 1 ? 'card' : 'cards'} · {node.metrics.learnedCards} mastered
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0 pt-0.5">
                              <span
                                className="text-sm font-bold tabular-nums"
                                style={{ color: nodeAccent }}
                              >
                                {percent}%
                              </span>
                              {hasChildren && (
                                <ChevronRight
                                  className="w-4 h-4 shrink-0"
                                  style={{ color: nodeAccent }}
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                          </div>

                          <div
                            className="h-1.5 w-full rounded-full overflow-hidden"
                            style={{ backgroundColor: 'color-mix(in srgb, var(--rush-on-surface) 10%, transparent)' }}
                          >
                            <div
                              className="h-full rounded-full transition-all duration-200"
                              style={{ width: `${percent}%`, backgroundColor: nodeAccent }}
                            />
                          </div>
                        </button>

                        {/* Footer: Always-visible 0/0/0 + Accuracy/Retention + Quick Actions */}
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1 overflow-hidden">
                            <div className="shrink-0">
                              <AdaptiveDeckCounters
                                newCards={node.metrics.newCards}
                                learningCards={node.metrics.learningCards}
                                reviewCards={node.metrics.learnedCards}
                                maxFontSize={11}
                                minFontSize={8.5}
                              />
                            </div>
                            <span
                              className="text-[11px] tabular-nums truncate"
                              style={{ color: 'var(--rush-on-muted)' }}
                            >
                              Acc {formatPct(node.metrics.accuracyPercent)} · Ret {formatPct(node.metrics.retentionPercent)}
                            </span>
                          </div>

                          <div className="flex items-center gap-0.5 shrink-0">
                            {canPin && (
                              <button
                                type="button"
                                onClick={handlePin}
                                aria-label={node.isPinned ? `Unpin ${node.label}` : `Pin ${node.label}`}
                                title={node.isPinned ? 'Unpin' : 'Pin'}
                                className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:opacity-80"
                                style={{ color: node.isPinned ? nodeAccent : 'var(--rush-on-muted)' }}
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
                                  className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:opacity-80"
                                  style={{ color: 'var(--rush-on-muted)' }}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onCloseAll();
                                    onOpenDeck(deckEntity.id);
                                  }}
                                  aria-label={`Open deck ${node.label}`}
                                  title="Open Deck"
                                  className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:opacity-80"
                                  style={{ color: 'var(--rush-primary)' }}
                                >
                                  <FolderOpen className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {activeBatch.hasMore && (
                  <button
                    type="button"
                    data-testid="nested-modal-load-more"
                    onClick={() => onLoadMoreChildren(activeParent.id)}
                    className="w-full py-2.5 px-4 rounded-xl border text-xs font-semibold hover:opacity-85 transition-opacity tabular-nums"
                    style={{
                      borderColor: 'var(--rush-border)',
                      backgroundColor: 'var(--rush-surface-2)',
                      color: 'var(--rush-on-surface)',
                    }}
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
