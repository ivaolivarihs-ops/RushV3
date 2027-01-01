import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckSquare,
  ChevronRight,
  Download,
  Folder,
  FolderInput,
  FolderPlus,
  Layers,
  ListChecks,
  MoreVertical,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Star,
  Tags,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  HIERARCHY_LEVEL_LABELS,
  type CardEntity,
  type CardImageEntity,
  type CardType,
  type CategoryEntity,
  type CategoryLevel,
  type DeckEntity,
  type DeckNoteEntity,
  type HierarchicalCategorizationMetadata,
  type StudyCardFilter,
} from '../types/rush';
import {
  buildDeckBreadcrumbs,
  buildDeckCategorizationLabel,
  collectDescendantDeckIds,
  computeHierarchicalDeckStats,
  isCardDueForRecall,
} from '../utils/deckOrganizer';
import {
  formatHierarchyPath,
  type ManualCategorizationInput,
} from '../utils/hierarchyCategorizer';
import { resolveEffectiveCardType } from '../utils/noteCodec';
import {
  MCQ_LABELS,
  ensureStableChoices,
  parseCardTypeMetadataSafe,
  reconcileChoicesAndEvidence,
  resolveAnswerProvenance,
  resolveEffectiveMultiSelect,
} from '../utils/mcqAdaptive';
import { createUuid } from '../utils/sha256';
import { AdaptiveFitText } from './AdaptiveFitText';
import { CardImageStrip } from './CardImageStrip';
import { DeckGridTile } from './DeckGridTile';
import {
  CategorizeDeckModal,
  CreateSubdeckModal,
  DeleteDecksConfirmModal,
  EditDeckModal,
  MoveDecksModal,
} from './DeckModals';

interface DeckDetailViewProps {
  deck: DeckEntity;
  allDecks: readonly DeckEntity[];
  allCards: readonly CardEntity[];
  allCardImages?: readonly CardImageEntity[];
  allNotes: readonly DeckNoteEntity[];
  categories: readonly CategoryEntity[];
  categorizationMetadata?: HierarchicalCategorizationMetadata;
  onBack: () => void;
  onOpenDeck: (deckId: string) => void;
  onOpenDeckNotes: (deckId: string) => void;
  onExportDeck: (deckId: string) => void;
  onStartStudy: (mode: 'RECALL' | 'CRAM', filter: StudyCardFilter) => void;
  onAddCard: (card: CardEntity) => void;
  onUpdateCard: (card: CardEntity) => void;
  onDeleteCard: (cardId: string) => void;
  onToggleFavoriteDeck: (deckId: string) => void;
  onTogglePinDeck?: (deckId: string) => void;
  onCreateSubdeck: (parentDeck: DeckEntity, title: string, description: string) => void;
  onEditDeck: (deckId: string, title: string, description: string) => void;
  onCategorizeDeck: (
    deckId: string,
    assignment: {
      programCategoryId: string | null;
      courseCategoryId: string | null;
      topicCategoryId: string | null;
      categoryId: string | null;
    },
    manualHierarchy?: ManualCategorizationInput | null,
    parentMove?: { newParentDeckId: string | null; updateParentDeck: boolean },
  ) => void;
  onConfirmDeckHierarchy?: (deckId: string) => void;
  onResetDeckHierarchy?: (deckId: string) => void;
  onUncategorizeDeck?: (deckId: string) => void;
  onSetDeckAsNormal?: (deckId: string) => void;
  onCreateCategoryForDeck?: (deckId: string, name: string) => void;
  onDeleteCategory?: (categoryId: string) => void;
  onCreateCategoryQuick: (name: string, level: CategoryLevel, parentId: string | null) => CategoryEntity;
  onMoveDecks: (deckIds: readonly string[], targetParentId: string | null) => void;
  onDeleteDecks: (deckIds: readonly string[]) => void;
}

export function DeckDetailView({
  deck,
  allDecks,
  allCards,
  allCardImages = [],
  allNotes,
  categories,
  categorizationMetadata,
  onBack,
  onOpenDeck,
  onOpenDeckNotes,
  onExportDeck,
  onStartStudy,
  onAddCard,
  onUpdateCard,
  onDeleteCard,
  onToggleFavoriteDeck,
  onTogglePinDeck,
  onCreateSubdeck,
  onEditDeck,
  onCategorizeDeck,
  onConfirmDeckHierarchy,
  onResetDeckHierarchy,
  onUncategorizeDeck,
  onSetDeckAsNormal,
  onCreateCategoryForDeck,
  onDeleteCategory,
  onCreateCategoryQuick,
  onMoveDecks,
  onDeleteDecks,
}: DeckDetailViewProps) {
  const [format, setFormat] = useState<StudyCardFilter>('FLASHCARDS');
  const [editingCard, setEditingCard] = useState<CardEntity | null>(null);
  const [showCardModal, setShowCardModal] = useState(false);

  const [showCreateSubdeck, setShowCreateSubdeck] = useState(false);
  const [editingDeckTarget, setEditingDeckTarget] = useState<DeckEntity | null>(null);
  const [categorizingDeckTarget, setCategorizingDeckTarget] = useState<DeckEntity | null>(null);
  const [movingIds, setMovingIds] = useState<string[] | null>(null);
  const [deletingIds, setDeletingIds] = useState<string[] | null>(null);

  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedSubdeckIds, setSelectedSubdeckIds] = useState<Set<string>>(() => new Set());
  const [deckMenuOpen, setDeckMenuOpen] = useState(false);
  const deckMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!deckMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (deckMenuRef.current && !deckMenuRef.current.contains(event.target as Node)) {
        setDeckMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    return () => window.removeEventListener('mousedown', handlePointerDown);
  }, [deckMenuOpen]);

  const activeDecks = useMemo(
    () => allDecks.filter((d) => !d.deletedAt),
    [allDecks],
  );
  const activeCards = useMemo(
    () => allCards.filter((c) => !c.deletedAt),
    [allCards],
  );
  const activeNotes = useMemo(
    () => allNotes.filter((n) => !n.deletedAt),
    [allNotes],
  );
  const categoriesById = useMemo(
    () => new Map(categories.filter((c) => !c.deletedAt).map((c) => [c.id, c])),
    [categories],
  );

  const breadcrumbs = useMemo(
    () => buildDeckBreadcrumbs(deck.id, activeDecks),
    [deck.id, activeDecks],
  );

  const childSubdecks = useMemo(
    () =>
      activeDecks
        .filter((d) => d.parentDeckId === deck.id)
        .sort(
          (a, b) =>
            Number(b.isPinned) - Number(a.isPinned) ||
            Number(b.isFavorite) - Number(a.isFavorite) ||
            a.sortOrder - b.sortOrder ||
            b.updatedAt - a.updatedAt,
        ),
    [activeDecks, deck.id],
  );

  const statsMap = useMemo(
    () => computeHierarchicalDeckStats(activeDecks, activeCards, categories),
    [activeDecks, activeCards, categories],
  );

  const scopeDeckIds = useMemo(
    () => new Set(collectDescendantDeckIds(deck.id, activeDecks)),
    [deck.id, activeDecks],
  );

  const directCards = useMemo(
    () => activeCards.filter((c) => c.deckId === deck.id),
    [activeCards, deck.id],
  );

  const scopedCards = useMemo(
    () => activeCards.filter((c) => scopeDeckIds.has(c.deckId)),
    [activeCards, scopeDeckIds],
  );

  const directNoteCount = useMemo(
    () => activeNotes.filter((n) => n.deckId === deck.id).length,
    [activeNotes, deck.id],
  );

  const subdeckNoteCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const sub of childSubdecks) {
      const scope = new Set(collectDescendantDeckIds(sub.id, activeDecks));
      map.set(sub.id, activeNotes.filter((n) => scope.has(n.deckId)).length);
    }
    return map;
  }, [childSubdecks, activeDecks, activeNotes]);

  const categorizationLabel = useMemo(
    () => buildDeckCategorizationLabel(deck, categoriesById),
    [deck, categoriesById],
  );

  const stats = useMemo(() => {
    const flashcards = scopedCards.filter((c) => resolveEffectiveCardType(c) !== 'MULTIPLE_CHOICE');
    const mcqs = scopedCards.filter((c) => resolveEffectiveCardType(c) === 'MULTIPLE_CHOICE');
    const now = Date.now();
    return {
      total: scopedCards.length,
      flashcardCount: flashcards.length,
      mcqCount: mcqs.length,
      flashcardDue: flashcards.filter((c) => isCardDueForRecall(c, now)).length,
      mcqDue: mcqs.filter((c) => isCardDueForRecall(c, now)).length,
    };
  }, [scopedCards]);

  useEffect(() => {
    if (stats.flashcardCount === 0 && stats.mcqCount > 0) {
      setFormat('MCQ');
    } else if (stats.mcqCount === 0 && stats.flashcardCount > 0) {
      setFormat('FLASHCARDS');
    }
  }, [deck.id, stats.flashcardCount, stats.mcqCount]);

  const activeCount = format === 'FLASHCARDS' ? stats.flashcardCount : stats.mcqCount;

  const toggleSelectSubdeck = (id: string) => {
    setIsSelectionMode(true);
    setSelectedSubdeckIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const exitSelectionMode = () => {
    setIsSelectionMode(false);
    setSelectedSubdeckIds(new Set());
  };

  return (
    <div className="px-4 sm:px-6 py-6 max-w-5xl mx-auto space-y-5 pb-24">
      {/* Breadcrumb bar with Back arrow (keeps Deck Card header full-width like Android Screenshot #1) */}
      <nav aria-label="Deck breadcrumbs" className="flex flex-wrap items-center gap-1 text-xs">
        <button
          type="button"
          onClick={() => {
            const parentId = deck.parentDeckId;
            if (parentId && activeDecks.some((d) => d.id === parentId)) {
              onOpenDeck(parentId);
            } else {
              onBack();
            }
          }}
          aria-label="Back"
          className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:opacity-80 shrink-0 -ml-1 mr-0.5"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onBack}
          className="font-medium hover:underline"
          style={{ color: 'var(--rush-on-muted)' }}
        >
          Home
        </button>
        {breadcrumbs.map((crumb, idx) => {
          const isCurrent = idx === breadcrumbs.length - 1;
          return (
            <React.Fragment key={crumb.id}>
              <ChevronRight className="w-3.5 h-3.5 opacity-50" />
              {isCurrent ? (
                <span className="font-semibold truncate max-w-[240px]">{crumb.title}</span>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenDeck(crumb.id)}
                  className="font-medium hover:underline truncate max-w-[180px]"
                  style={{ color: 'var(--rush-on-muted)' }}
                >
                  {crumb.title}
                </button>
              )}
            </React.Fragment>
          );
        })}
      </nav>

      {/* Unified Glossy Deck Card — exact match to Android DeckDetailScreen (Screenshot #1) */}
      <section className="rounded-[22px] p-4 sm:p-5 rush-card space-y-3.5">
        {/* Top Row: Folder + Title + Subtitle on left; Star + ⋮ + Notes icon below on right */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <Folder
              className="w-6 h-6 shrink-0 mt-0.5 fill-current"
              style={{ color: 'var(--rush-primary)' }}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-0.5">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight break-words leading-tight">
                {deck.isPinned && (
                  <Pin
                    className="inline-block w-3.5 h-3.5 mr-1.5 -mt-0.5 fill-current align-middle"
                    style={{ color: 'var(--rush-primary)' }}
                    aria-label="Pinned deck"
                  />
                )}
                {deck.title}
              </h1>
              <p className="text-xs sm:text-sm tabular-nums leading-snug" style={{ color: 'var(--rush-on-muted)' }}>
                {childSubdecks.length} subdeck{childSubdecks.length === 1 ? '' : 's'} · {stats.flashcardCount} flashcards · {stats.mcqCount} MCQ
              </p>
            </div>
          </div>

          {/* Right icon cluster matching Android Screenshot #1: Star + ⋮ on top, Book (Notes) below */}
          <div className="flex flex-col items-end gap-1 shrink-0">
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => onToggleFavoriteDeck(deck.id)}
                aria-label={deck.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                className="w-9 h-9 rounded-xl flex items-center justify-center hover:opacity-80"
              >
                <Star
                  className="w-5 h-5"
                  fill={deck.isFavorite ? 'currentColor' : 'none'}
                  style={{ color: deck.isFavorite ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
                />
              </button>

              <div ref={deckMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setDeckMenuOpen((prev) => !prev)}
                  aria-label="Deck options"
                  className="w-9 h-9 rounded-xl flex items-center justify-center hover:opacity-80"
                  style={{ color: 'var(--rush-on-surface)' }}
                >
                  <MoreVertical className="w-5 h-5" />
                </button>

                {deckMenuOpen && (
                  <div className="absolute right-0 top-10 z-30 w-44 rounded-xl p-1.5 shadow-xl rush-card space-y-0.5">
                    {onTogglePinDeck && (
                      <button
                        type="button"
                        data-testid="deck-detail-pin-btn"
                        onClick={() => {
                          setDeckMenuOpen(false);
                          onTogglePinDeck(deck.id);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                      >
                        <Pin className="w-3.5 h-3.5" />
                        <span>{deck.isPinned ? 'Unpin' : 'Pin to top'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setDeckMenuOpen(false);
                        setEditingDeckTarget(deck);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit Deck</span>
                    </button>
                    <button
                      type="button"
                      data-testid="new-subdeck-button"
                      onClick={() => {
                        setDeckMenuOpen(false);
                        setShowCreateSubdeck(true);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>Add Subdeck</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeckMenuOpen(false);
                        onExportDeck(deck.id);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeckMenuOpen(false);
                        setMovingIds([deck.id]);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                    >
                      <FolderInput className="w-3.5 h-3.5" />
                      <span>Move</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeckMenuOpen(false);
                        setDeletingIds([deck.id]);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium text-red-400 flex items-center gap-2 hover:bg-red-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onOpenDeckNotes(deck.id)}
              data-testid="open-deck-notes-button"
              aria-label={`Deck Notes (${directNoteCount})`}
              title={`Deck Notes (${directNoteCount})`}
              className="relative w-9 h-9 rounded-xl flex items-center justify-center hover:opacity-80"
              style={{ color: 'var(--rush-primary)' }}
            >
              <BookOpen className="w-5 h-5" />
              {directNoteCount > 0 && (
                <span
                  className="absolute -top-0.5 -right-0.5 min-w-[1rem] min-h-[1rem] px-1 rounded-full text-[0.625rem] font-bold flex items-center justify-center tabular-nums"
                  style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
                >
                  {directNoteCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Optional description */}
        {deck.description && (
          <p className="text-sm leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
            {deck.description}
          </p>
        )}

        {/* Choose Study Format — shared equal-sized option cards */}
        <div className="space-y-2.5 pt-0.5">
          <div className="text-xs sm:text-sm font-semibold" style={{ color: 'var(--rush-on-surface)' }}>
            Choose Study Format
          </div>

          <StudyFormatSelectorGroup
            flashcardCount={stats.flashcardCount}
            mcqCount={stats.mcqCount}
            selectedFormat={format}
            onSelectFormat={setFormat}
          />

          {/* RECALL & CRAM buttons — shared equal-sized mode buttons */}
          <div
            data-testid="study-mode-grid"
            className="grid grid-cols-2 gap-2.5 items-stretch"
          >
            <StudyModeOptionButton
              testId="study-mode-recall"
              label="RECALL"
              icon={<RotateCcw className="w-4 h-4 shrink-0" />}
              disabled={activeCount === 0}
              onClick={() => onStartStudy('RECALL', format)}
            />
            <StudyModeOptionButton
              testId="study-mode-cram"
              label="CRAM"
              icon={<Zap className="w-4 h-4 shrink-0" />}
              disabled={activeCount === 0}
              onClick={() => onStartStudy('CRAM', format)}
            />
          </div>
        </div>

        {/* Clean Deck Category action button (no "Uncategorized" or fake roles on uncategorized decks) */}
        {(() => {
          const rec = categorizationMetadata?.records[deck.id] ?? null;
          const isCategorized = Boolean(
            rec &&
              rec.assignedLevel !== 'UNCLASSIFIED' &&
              rec.source !== 'UNCATEGORIZED' &&
              rec.source !== 'NORMAL',
          );
          const roleLabel =
            isCategorized && rec && rec.assignedLevel !== 'UNCLASSIFIED'
              ? HIERARCHY_LEVEL_LABELS[rec.assignedLevel]
              : null;
          const hierarchyPath = isCategorized ? formatHierarchyPath(rec) : '';
          const sourceBadge = rec?.source === 'MANUAL' ? 'Manual' : 'Automatic';
          const primaryLine = roleLabel ? `${roleLabel} · ${sourceBadge}` : 'Category';
          const normalizedDeckTitle = deck.title.trim().toLowerCase();
          const showPath =
            isCategorized &&
            Boolean(hierarchyPath) &&
            hierarchyPath.trim().toLowerCase() !== normalizedDeckTitle;
          const fallbackCategory =
            isCategorized &&
            !showPath &&
            categorizationLabel &&
            categorizationLabel.trim().toLowerCase() !== normalizedDeckTitle
              ? categorizationLabel
              : null;
          const subtitleLine = showPath ? hierarchyPath : fallbackCategory;
          return (
            <button
              type="button"
              data-testid="deck-detail-categorize-btn"
              onClick={() => setCategorizingDeckTarget(deck)}
              aria-label="Category options"
              className="w-full rounded-[14px] px-3.5 py-2.5 text-left flex items-center justify-between gap-2.5 transition-opacity hover:opacity-90 rush-gloss-btn"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <Tags
                  className="w-4 h-4 shrink-0"
                  style={{ color: isCategorized ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
                />
                <div className="min-w-0 flex-1">
                  <div
                    className="text-xs font-bold truncate"
                    style={{
                      color: isCategorized ? 'var(--rush-on-surface)' : 'var(--rush-on-muted)',
                    }}
                  >
                    {primaryLine}
                  </div>
                  {subtitleLine && (
                    <div className="text-[0.6875rem] leading-snug rush-word-wrap" style={{ color: 'var(--rush-on-muted)' }}>
                      {subtitleLine}
                    </div>
                  )}
                </div>
              </div>
              <span
                className="inline-flex items-center gap-1 text-xs font-semibold shrink-0"
                style={{ color: isCategorized ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>{isCategorized ? 'Edit' : 'Set'}</span>
              </span>
            </button>
          );
        })()}
      </section>

      {/* Two-Column Subdecks Grid */}
      {(childSubdecks.length > 0 || deck.isMainDeck) && (
        <section className="space-y-3" data-testid="subdecks-section">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold tabular-nums">
              Subdecks ({childSubdecks.length})
            </h2>

            <div className="flex items-center gap-2">
              {childSubdecks.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (isSelectionMode) exitSelectionMode();
                    else setIsSelectionMode(true);
                  }}
                  className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 rounded-xl text-xs font-medium transition-opacity hover:opacity-85"
                  style={{
                    color: isSelectionMode ? 'var(--rush-primary)' : 'var(--rush-on-muted)',
                  }}
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  <span>{isSelectionMode ? 'Done' : 'Select'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowCreateSubdeck(true)}
                className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-semibold"
                style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Subdeck</span>
              </button>
            </div>
          </div>

          {isSelectionMode && (
            <div className="rounded-[18px] px-4 py-2.5 rush-card flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold tabular-nums">
                {selectedSubdeckIds.size} subdeck{selectedSubdeckIds.size === 1 ? '' : 's'} selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={selectedSubdeckIds.size === 0}
                  onClick={() => setMovingIds(Array.from(selectedSubdeckIds))}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 rush-gloss-btn"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  <span>Move</span>
                </button>
                <button
                  type="button"
                  disabled={selectedSubdeckIds.size === 0}
                  onClick={() => setDeletingIds(Array.from(selectedSubdeckIds))}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold text-red-400 inline-flex items-center gap-1.5 bg-red-500/15 disabled:opacity-45"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
                <button
                  type="button"
                  onClick={exitSelectionMode}
                  className="px-2.5 py-1.5 rounded-xl text-xs font-medium"
                  style={{ color: 'var(--rush-on-muted)' }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {childSubdecks.length === 0 ? (
            <div className="rounded-[18px] p-6 text-center rush-card text-xs" style={{ color: 'var(--rush-on-muted)' }}>
              No subdecks yet. Create a subdeck to organize chapters, modules, or lectures inside {deck.title}.
            </div>
          ) : (
            <div
              data-testid="subdecks-two-column-grid"
              className="grid grid-cols-2 gap-3"
            >
              {childSubdecks.map((sub) => {
                const item = statsMap.get(sub.id);
                if (!item) return null;
                return (
                  <DeckGridTile
                    key={sub.id}
                    item={item}
                    noteCount={subdeckNoteCounts.get(sub.id) ?? 0}
                    categorizationRecord={categorizationMetadata?.records[sub.id] ?? null}
                    onOpenDeck={() => onOpenDeck(sub.id)}
                    onOpenNotes={() => onOpenDeckNotes(sub.id)}
                    onToggleFavorite={() => onToggleFavoriteDeck(sub.id)}
                    onTogglePin={onTogglePinDeck ? () => onTogglePinDeck(sub.id) : undefined}
                    onEditDeck={() => setEditingDeckTarget(sub)}
                    onCategorizeDeck={() => setCategorizingDeckTarget(sub)}
                    onMoveDeck={() => setMovingIds([sub.id])}
                    onExportDeck={() => onExportDeck(sub.id)}
                    onDeleteDeck={() => setDeletingIds([sub.id])}
                    isSelectionMode={isSelectionMode}
                    isSelected={selectedSubdeckIds.has(sub.id)}
                    onToggleSelect={() => toggleSelectSubdeck(sub.id)}
                  />
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Cards list */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold tabular-nums">Cards in Deck ({directCards.length})</h2>
          <button
            type="button"
            onClick={() => {
              setEditingCard(null);
              setShowCardModal(true);
            }}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 rounded-xl text-sm font-semibold"
            style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
          >
            <Plus className="w-4 h-4" />
            <span>Add Card</span>
          </button>
        </div>

        <div className="space-y-2.5">
          {directCards.map((card) => {
            const effType = resolveEffectiveCardType(card);
            const cardImgs = allCardImages.filter((img) => img.cardId === card.id);
            return (
              <div key={card.id} className="rounded-2xl p-4 rush-card flex items-start gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-xs font-medium" style={{ color: 'var(--rush-primary)' }}>
                    {effType === 'MULTIPLE_CHOICE'
                      ? 'Multiple Choice'
                      : effType === 'CLOZE'
                        ? 'Cloze'
                        : 'Basic'}
                    {card.status !== 'NEW' ? ` · ${card.status.charAt(0) + card.status.slice(1).toLowerCase()}` : ''}
                  </div>
                  <div className="text-sm font-medium leading-snug">{card.front}</div>
                  <div className="text-xs leading-snug" style={{ color: 'var(--rush-on-muted)' }}>
                    {card.back}
                  </div>
                  {cardImgs.length > 0 && <CardImageStrip images={cardImgs} compact />}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCard(card);
                      setShowCardModal(true);
                    }}
                    aria-label="Edit card"
                    className="p-2 rounded-lg hover:opacity-75"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCard(card.id)}
                    aria-label="Delete card"
                    className="p-2 rounded-lg text-red-500 hover:bg-red-500/10"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {showCardModal && (
        <CardEditorModal
          deckId={deck.id}
          categoryId={deck.categoryId}
          initialCard={editingCard}
          onClose={() => setShowCardModal(false)}
          onSave={(saved) => {
            if (editingCard) onUpdateCard(saved);
            else onAddCard(saved);
            setShowCardModal(false);
          }}
        />
      )}

      {showCreateSubdeck && (
        <CreateSubdeckModal
          parentDeck={deck}
          onClose={() => setShowCreateSubdeck(false)}
          onCreate={(title, description) => onCreateSubdeck(deck, title, description)}
        />
      )}

      {editingDeckTarget && (
        <EditDeckModal
          deck={editingDeckTarget}
          onClose={() => setEditingDeckTarget(null)}
          onSave={(title, desc) => onEditDeck(editingDeckTarget.id, title, desc)}
        />
      )}

      {categorizingDeckTarget && (
        <CategorizeDeckModal
          deck={categorizingDeckTarget}
          allDecks={allDecks}
          categories={categories}
          categorizationRecord={
            categorizationMetadata?.records[categorizingDeckTarget.id] ?? null
          }
          allCategorizationRecords={categorizationMetadata?.records}
          onCreateCategory={onCreateCategoryQuick}
          onApply={(assignment, manualHierarchy, parentMove) =>
            onCategorizeDeck(categorizingDeckTarget.id, assignment, manualHierarchy, parentMove)
          }
          onConfirmAuto={
            onConfirmDeckHierarchy
              ? () => onConfirmDeckHierarchy(categorizingDeckTarget.id)
              : undefined
          }
          onResetAuto={
            onResetDeckHierarchy
              ? () => onResetDeckHierarchy(categorizingDeckTarget.id)
              : undefined
          }
          onUncategorize={
            onUncategorizeDeck
              ? () => onUncategorizeDeck(categorizingDeckTarget.id)
              : undefined
          }
          onSetNormal={
            onSetDeckAsNormal
              ? () => onSetDeckAsNormal(categorizingDeckTarget.id)
              : undefined
          }
          onCreateCategoryForDeck={
            onCreateCategoryForDeck
              ? (name) => onCreateCategoryForDeck(categorizingDeckTarget.id, name)
              : undefined
          }
          onDeleteCategory={onDeleteCategory}
          onClose={() => setCategorizingDeckTarget(null)}
        />
      )}

      {movingIds && (
        <MoveDecksModal
          movingDeckIds={movingIds}
          allDecks={allDecks}
          onMove={(targetParentId) => {
            onMoveDecks(movingIds, targetParentId);
            exitSelectionMode();
          }}
          onClose={() => setMovingIds(null)}
        />
      )}

      {deletingIds && (
        <DeleteDecksConfirmModal
          count={deletingIds.length}
          label={
            deletingIds.length === 1
              ? `Remove "${activeDecks.find((d) => d.id === deletingIds[0])?.title ?? 'this deck'}"?`
              : `Remove ${deletingIds.length} selected subdecks?`
          }
          onConfirm={() => {
            const deletingCurrentDeck = deletingIds.includes(deck.id);
            onDeleteDecks(deletingIds);
            exitSelectionMode();
            if (deletingCurrentDeck) {
              const parentId = deck.parentDeckId;
              if (parentId && activeDecks.some((d) => d.id === parentId)) {
                onOpenDeck(parentId);
              } else {
                onBack();
              }
            }
          }}
          onClose={() => setDeletingIds(null)}
        />
      )}
    </div>
  );
}

export function CardEditorModal({
  deckId,
  categoryId,
  initialCard,
  subtitle,
  onClose,
  onSave,
}: {
  deckId: string;
  categoryId: string | null;
  initialCard: CardEntity | null;
  subtitle?: string;
  onClose: () => void;
  onSave: (card: CardEntity) => void;
}) {
  const [cardType, setCardType] = useState<CardType>(initialCard?.cardType ?? 'BASIC');
  const [front, setFront] = useState(initialCard?.front ?? '');
  const [back, setBack] = useState(initialCard?.back ?? '');
  const [notes, setNotes] = useState(initialCard?.notes ?? '');
  const existingMeta = parseCardTypeMetadataSafe(initialCard?.typeMetadataJson);
  const existingMcq = existingMeta.mcq;
  const [choiceItems, setChoiceItems] = useState<{ choiceId?: string; text: string }[]>(() => {
    if (existingMcq?.choices?.length) {
      const stable = ensureStableChoices(existingMcq.choices);
      return stable.map((c) => ({ choiceId: c.choiceId, text: c.text }));
    }
    return [{ text: '' }, { text: '' }, { text: '' }, { text: '' }];
  });
  const [multiSelectOverride, setMultiSelectOverride] = useState<'AUTO' | 'SATA' | 'SINGLE'>(() => {
    if (existingMcq?.multiSelectOverride === true) return 'SATA';
    if (existingMcq?.multiSelectOverride === false) return 'SINGLE';
    return 'AUTO';
  });
  const [manualVerifiedIndices, setManualVerifiedIndices] = useState<number[]>(() => {
    const manual = existingMcq?.manuallyVerifiedLabels ?? [];
    if (manual.length > 0) {
      return manual
        .map((lbl) => MCQ_LABELS.indexOf(lbl.toUpperCase() as (typeof MCQ_LABELS)[number]))
        .filter((i) => i >= 0);
    }
    return [];
  });
  const [verifiedKeyTouched, setVerifiedKeyTouched] = useState(false);

  const moveChoice = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= choiceItems.length) return;
    setChoiceItems((prev) => {
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
    setManualVerifiedIndices((prev) =>
      prev.map((i) => {
        if (i === idx) return target;
        if (i === target) return idx;
        return i;
      }),
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!front.trim()) return;
    const now = Date.now();
    const overrideVal =
      multiSelectOverride === 'SATA' ? true : multiSelectOverride === 'SINGLE' ? false : null;
    const nonEmptyWithIndex = choiceItems
      .map((item, origIdx) => ({ item, origIdx, text: item.text.trim() }))
      .filter((entry) => entry.text.length > 0);
    const inputChoices = nonEmptyWithIndex.map((entry, idx) => ({
      label: MCQ_LABELS[idx] ?? String(idx + 1),
      text: entry.text,
      choiceId: entry.item.choiceId,
    }));

    const isMulti = resolveEffectiveMultiSelect(front.trim(), {
      multiSelectOverride: overrideVal,
      isMultiSelect: overrideVal ?? undefined,
    });

    const reconciled = reconcileChoicesAndEvidence(
      existingMcq?.choices ?? [],
      inputChoices,
      existingMcq?.studentEvidence,
      isMulti,
    );

    const verifiedLabels = nonEmptyWithIndex
      .map((entry, newIdx) =>
        manualVerifiedIndices.includes(entry.origIdx) ? MCQ_LABELS[newIdx] : null,
      )
      .filter((x): x is (typeof MCQ_LABELS)[number] => x !== null);

    const hadInitialManual = (existingMcq?.manuallyVerifiedLabels?.length ?? 0) > 0;
    const explicitlyCleared = (verifiedKeyTouched || hadInitialManual) && verifiedLabels.length === 0;
    const nextCorrect =
      verifiedLabels.length > 0
        ? verifiedLabels.join(',')
        : explicitlyCleared
          ? ''
          : (existingMcq?.correctLabel ?? existingMcq?.correctAnswer ?? '');
    const nextMcq = {
      ...(existingMcq ?? {}),
      question: front.trim(),
      choices: reconciled.choices,
      correctLabel: nextCorrect,
      correctAnswer: nextCorrect,
      importedCorrectAnswer: existingMcq?.importedCorrectAnswer ?? null,
      importedCorrectLabels: existingMcq?.importedCorrectLabels ?? [],
      manuallyVerifiedLabels: verifiedLabels,
      isMultiSelect: isMulti,
      multiSelectOverride: overrideVal,
      rationale: back.trim(),
      studentEvidence: reconciled.studentEvidence,
    };
    const answerStatus = resolveAnswerProvenance(nextMcq, isMulti);

    const typeMetadataJson =
      cardType === 'MULTIPLE_CHOICE'
        ? JSON.stringify({
            manualOverride: true,
            mcq: {
              ...nextMcq,
              answerStatus,
            },
          })
        : JSON.stringify({ manualOverride: true });

    const finalBack = back.trim();

    onSave({
      id: initialCard?.id ?? createUuid(),
      deckId,
      front: front.trim(),
      back: finalBack,
      notes: notes.trim(),
      categoryId: initialCard?.categoryId ?? categoryId,
      cardType,
      typeMetadataJson,
      isFavorite: initialCard?.isFavorite ?? false,
      cramDifficulty: initialCard?.cramDifficulty ?? 'NONE',
      cramReviewCount: initialCard?.cramReviewCount ?? 0,
      lastCramStudiedAt: initialCard?.lastCramStudiedAt ?? null,
      status: initialCard?.status ?? 'NEW',
      difficulty: initialCard?.difficulty ?? 5.0,
      stability: initialCard?.stability ?? 0,
      intervalDays: initialCard?.intervalDays ?? 0,
      previousIntervalDays: initialCard?.previousIntervalDays ?? 0,
      learningStepIndex: initialCard?.learningStepIndex ?? 0,
      reviewCount: initialCard?.reviewCount ?? 0,
      correctCount: initialCard?.correctCount ?? 0,
      lapses: initialCard?.lapses ?? 0,
      lastReviewedAt: initialCard?.lastReviewedAt ?? null,
      dueAt: initialCard?.dueAt ?? null,
      sortOrder: initialCard?.sortOrder ?? 0,
      createdAt: initialCard?.createdAt ?? now,
      updatedAt: now,
      contentUpdatedAt: now,
      fsrsStateUpdatedAt: initialCard?.fsrsStateUpdatedAt ?? (initialCard?.lastReviewedAt ?? 0),
      deletedAt: null,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        data-testid="card-editor-modal"
        className="w-full max-w-lg rounded-2xl p-6 space-y-4 rush-modal-surface max-h-[90vh] overflow-y-auto"
      >
        <div className="space-y-0.5">
          <h2 className="text-lg font-bold">{initialCard ? 'Edit Card' : 'New Card'}</h2>
          {subtitle && (
            <p className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
              {subtitle}
            </p>
          )}
        </div>

        <div className="flex gap-2">
          {(['BASIC', 'CLOZE', 'MULTIPLE_CHOICE'] as CardType[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setCardType(t)}
              className="px-3 py-1.5 rounded-xl text-xs font-medium border"
              style={{
                backgroundColor: cardType === t ? 'var(--rush-primary-container)' : 'transparent',
                color: cardType === t ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
                borderColor: cardType === t ? 'var(--rush-primary)' : 'var(--rush-border)',
              }}
            >
              {t === 'MULTIPLE_CHOICE' ? 'MCQ' : t === 'CLOZE' ? 'Cloze' : 'Basic'}
            </button>
          ))}
        </div>

        <div>
          <label className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
            {cardType === 'CLOZE' ? 'Front (use {{c1::answer::hint}})' : 'Front / Question'}
          </label>
          <textarea
            value={front}
            onChange={(e) => setFront(e.target.value)}
            rows={2}
            required
            autoFocus
            data-testid="card-editor-front"
            className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
            style={{ borderColor: 'var(--rush-border)' }}
          />
        </div>

        {cardType === 'MULTIPLE_CHOICE' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                Choices (optional manual key; reordering preserves evidence)
              </div>
              <div className="flex gap-1">
                {(['AUTO', 'SATA', 'SINGLE'] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    data-testid={`editor-multiselect-${opt.toLowerCase()}`}
                    onClick={() => setMultiSelectOverride(opt)}
                    className="px-2 py-1 rounded-lg border text-[11px] font-medium"
                    style={{
                      borderColor: multiSelectOverride === opt ? 'var(--rush-primary)' : 'var(--rush-border)',
                      backgroundColor:
                        multiSelectOverride === opt ? 'var(--rush-primary-container)' : 'transparent',
                      color:
                        multiSelectOverride === opt
                          ? 'var(--rush-on-primary-container)'
                          : 'var(--rush-on-surface)',
                    }}
                  >
                    {opt === 'AUTO' ? 'Auto' : opt === 'SATA' ? 'SATA' : 'Single'}
                  </button>
                ))}
              </div>
            </div>
            {choiceItems.map((item, idx) => {
              const label = MCQ_LABELS[idx] ?? String(idx + 1);
              const checked = manualVerifiedIndices.includes(idx);
              return (
                <div key={item.choiceId ?? `new-${idx}`} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      setVerifiedKeyTouched(true);
                      setManualVerifiedIndices((prev) =>
                        prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx],
                      );
                    }}
                    aria-label={`Mark choice ${label} as manually verified`}
                    title="Manually verified answer key"
                  />
                  <span className="text-xs font-semibold w-4">{label}</span>
                  <input
                    type="text"
                    value={item.text}
                    onChange={(e) => {
                      const val = e.target.value;
                      setChoiceItems((prev) =>
                        prev.map((entry, i) => (i === idx ? { ...entry, text: val } : entry)),
                      );
                    }}
                    placeholder={`Option ${label}`}
                    className="flex-1 px-3 py-1.5 rounded-lg border bg-transparent text-sm outline-none min-w-0"
                    style={{ borderColor: 'var(--rush-border)' }}
                  />
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveChoice(idx, -1)}
                    aria-label={`Move choice ${label} up`}
                    className="px-1.5 py-1 rounded border text-xs disabled:opacity-30"
                    style={{ borderColor: 'var(--rush-border)' }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={idx === choiceItems.length - 1}
                    onClick={() => moveChoice(idx, 1)}
                    aria-label={`Move choice ${label} down`}
                    className="px-1.5 py-1 rounded border text-xs disabled:opacity-30"
                    style={{ borderColor: 'var(--rush-border)' }}
                  >
                    ↓
                  </button>
                  {choiceItems.length > 2 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (manualVerifiedIndices.includes(idx)) setVerifiedKeyTouched(true);
                        setChoiceItems((prev) => prev.filter((_, i) => i !== idx));
                        setManualVerifiedIndices((prev) =>
                          prev.filter((i) => i !== idx).map((i) => (i > idx ? i - 1 : i)),
                        );
                      }}
                      aria-label={`Remove choice ${label}`}
                      className="px-1.5 py-1 rounded border text-xs opacity-70 hover:opacity-100"
                      style={{ borderColor: 'var(--rush-border)' }}
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
            {choiceItems.length < MCQ_LABELS.length && (
              <button
                type="button"
                onClick={() => setChoiceItems((prev) => [...prev, { text: '' }])}
                className="text-xs font-medium px-2.5 py-1 rounded-lg border"
                style={{ borderColor: 'var(--rush-border)' }}
              >
                + Add choice
              </button>
            )}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
            {cardType === 'MULTIPLE_CHOICE' ? 'Rationale / Answer Details' : 'Back / Answer'}
          </label>
          <textarea
            value={back}
            onChange={(e) => setBack(e.target.value)}
            rows={2}
            className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
            style={{ borderColor: 'var(--rush-border)' }}
          />
        </div>

        <div>
          <label className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
            Notes (optional)
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl border bg-transparent text-sm outline-none"
            style={{ borderColor: 'var(--rush-border)' }}
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm font-medium"
            style={{ backgroundColor: 'var(--rush-surface-2)' }}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl text-sm font-semibold"
            style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
          >
            Save Card
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * Paired selector for Flashcards and Multiple Choice that guarantees both boxes
 * share identical dimensions AND synchronized title/subtitle typography scaling
 * (and keeps subtitles strictly smaller than titles) at every Text Size setting.
 */
function StudyFormatSelectorGroup({
  flashcardCount,
  mcqCount,
  selectedFormat,
  onSelectFormat,
}: {
  flashcardCount: number;
  mcqCount: number;
  selectedFormat: StudyCardFilter;
  onSelectFormat: (format: StudyCardFilter) => void;
}) {
  const [naturalSizes, setNaturalSizes] = useState<{ fc: number | null; mcq: number | null }>({
    fc: null,
    mcq: null,
  });

  const syncedTitleSize =
    naturalSizes.fc != null && naturalSizes.mcq != null
      ? Math.min(naturalSizes.fc, naturalSizes.mcq)
      : undefined;
  const syncedSubtitleCap =
    syncedTitleSize != null ? Math.max(9.5, syncedTitleSize - 2) : undefined;

  return (
    <div
      data-testid="study-format-grid"
      className="grid grid-cols-2 gap-2.5 items-stretch"
    >
      <StudyFormatOptionCard
        testId="study-format-flashcards"
        title="Flashcards"
        subtitle={`${flashcardCount} cards`}
        icon={<Layers className="w-4 h-4 shrink-0" />}
        selected={selectedFormat === 'FLASHCARDS'}
        onClick={() => onSelectFormat('FLASHCARDS')}
        syncedTitleMaxSize={syncedTitleSize}
        syncedSubtitleMaxSize={syncedSubtitleCap}
        onTitleFitted={(size) =>
          setNaturalSizes((prev) =>
            prev.fc != null && Math.abs(prev.fc - size) < 0.2 ? prev : { ...prev, fc: size },
          )
        }
      />
      <StudyFormatOptionCard
        testId="study-format-mcq"
        title="Multiple Choice"
        subtitle={`${mcqCount} cards`}
        icon={<ListChecks className="w-4 h-4 shrink-0" />}
        selected={selectedFormat === 'MCQ'}
        onClick={() => onSelectFormat('MCQ')}
        syncedTitleMaxSize={syncedTitleSize}
        syncedSubtitleMaxSize={syncedSubtitleCap}
        onTitleFitted={(size) =>
          setNaturalSizes((prev) =>
            prev.mcq != null && Math.abs(prev.mcq - size) < 0.2 ? prev : { ...prev, mcq: size },
          )
        }
      />
    </div>
  );
}

/**
 * Shared selectable option card used by both Flashcards and Multiple Choice so
 * neighboring cards always have identical width, height, padding, corner radius,
 * icon alignment, and safe whole-word text scaling across every Text Size setting.
 */
function StudyFormatOptionCard({
  testId,
  title,
  subtitle,
  icon,
  selected,
  onClick,
  syncedTitleMaxSize,
  syncedSubtitleMaxSize,
  onTitleFitted,
}: {
  testId: string;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  selected: boolean;
  onClick: () => void;
  syncedTitleMaxSize?: number;
  syncedSubtitleMaxSize?: number;
  onTitleFitted?: (size: number) => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={selected}
      onClick={onClick}
      className={`h-full min-h-[4.25rem] w-full px-2.5 sm:px-3.5 py-2.5 sm:py-3 rounded-[16px] text-left transition-all flex items-center gap-2 sm:gap-2.5 min-w-0 ${
        selected ? 'rush-gloss-btn-active' : 'rush-gloss-btn'
      }`}
    >
      {icon}
      <div className="min-w-0 flex-1 flex flex-col justify-center gap-0.5">
        <AdaptiveFitText
          text={title}
          maxFontSize={14}
          minFontSize={11}
          maxLines={2}
          allowEllipsis={false}
          maxAllowedFontSize={syncedTitleMaxSize}
          onFittedFontSize={onTitleFitted}
          className="font-bold"
        />
        <AdaptiveFitText
          text={subtitle}
          maxFontSize={12}
          minFontSize={9.5}
          maxLines={1}
          allowEllipsis={false}
          maxAllowedFontSize={syncedSubtitleMaxSize}
          className="tabular-nums opacity-75"
        />
      </div>
    </button>
  );
}

/**
 * Shared study-mode action button used by both RECALL and CRAM to guarantee
 * equal dimensions, alignment, and non-clipping text scaling.
 */
function StudyModeOptionButton({
  testId,
  label,
  icon,
  disabled,
  onClick,
}: {
  testId: string;
  label: string;
  icon: React.ReactNode;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className="h-full min-h-[3rem] w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-[16px] font-bold tracking-wide disabled:opacity-40 transition-opacity hover:opacity-90 rush-gloss-btn min-w-0"
    >
      {icon}
      <div className="min-w-0">
        <AdaptiveFitText
          text={label}
          maxFontSize={14}
          minFontSize={11}
          maxLines={1}
          allowEllipsis={false}
          className="font-bold text-center"
        />
      </div>
    </button>
  );
}

