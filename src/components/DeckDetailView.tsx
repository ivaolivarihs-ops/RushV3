import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckSquare,
  ChevronRight,
  Download,
  FolderInput,
  FolderPlus,
  Layers,
  ListChecks,
  Pencil,
  Pin,
  Play,
  Plus,
  Star,
  Tags,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  HIERARCHY_LEVEL_LABELS,
  type CardEntity,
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
} from '../utils/deckOrganizer';
import {
  formatHierarchyPath,
  type ManualCategorizationInput,
} from '../utils/hierarchyCategorizer';
import { resolveEffectiveCardType } from '../utils/noteCodec';
import { createUuid } from '../utils/sha256';
import { AdaptiveFitText } from './AdaptiveFitText';
import { DeckGridTile } from './DeckGridTile';
import {
  CategorizeDeckModal,
  CreateSubdeckModal,
  DeleteDecksConfirmModal,
  EditDeckModal,
  MoveDecksModal,
} from './DeckModals';
import { RushExportIconBadge } from './RushSurface';

interface DeckDetailViewProps {
  deck: DeckEntity;
  allDecks: readonly DeckEntity[];
  allCards: readonly CardEntity[];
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
  ) => void;
  onConfirmDeckHierarchy?: (deckId: string) => void;
  onResetDeckHierarchy?: (deckId: string) => void;
  onCreateCategoryQuick: (name: string, level: CategoryLevel, parentId: string | null) => CategoryEntity;
  onMoveDecks: (deckIds: readonly string[], targetParentId: string | null) => void;
  onDeleteDecks: (deckIds: readonly string[]) => void;
}

export function DeckDetailView({
  deck,
  allDecks,
  allCards,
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
      flashcardDue: flashcards.filter((c) => !c.dueAt || c.dueAt <= now).length,
      mcqDue: mcqs.filter((c) => !c.dueAt || c.dueAt <= now).length,
    };
  }, [scopedCards]);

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
      {/* Breadcrumb bar */}
      <nav aria-label="Deck breadcrumbs" className="flex flex-wrap items-center gap-1 text-xs">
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
                <span className="font-semibold truncate max-w-[260px]">{crumb.title}</span>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenDeck(crumb.id)}
                  className="font-medium hover:underline truncate max-w-[200px]"
                  style={{ color: 'var(--rush-on-muted)' }}
                >
                  {crumb.title}
                </button>
              )}
            </React.Fragment>
          );
        })}
      </nav>

      {/* Deck Header */}
      <div className="rounded-2xl p-5 rush-card space-y-4">
        <div className="flex items-start gap-3">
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
            className="min-h-[42px] min-w-[42px] rounded-xl flex items-center justify-center hover:opacity-80 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <div className="min-w-0 flex-1 space-y-1.5">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight break-words">{deck.title}</h1>
            {deck.description && (
              <p className="text-sm leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
                {deck.description}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <span className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                {stats.total} cards · {childSubdecks.length} subdecks · {directNoteCount} notes
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onTogglePinDeck && (
              <button
                type="button"
                data-testid="deck-detail-pin-btn"
                onClick={() => onTogglePinDeck(deck.id)}
                aria-label={deck.isPinned ? 'Unpin deck' : 'Pin deck'}
                title={deck.isPinned ? 'Unpin deck' : 'Pin deck to top'}
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center hover:opacity-80"
              >
                <Pin
                  className="w-4 h-4"
                  fill={deck.isPinned ? 'currentColor' : 'none'}
                  style={{ color: deck.isPinned ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
                />
              </button>
            )}
            <button
              type="button"
              onClick={() => onToggleFavoriteDeck(deck.id)}
              aria-label={deck.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center hover:opacity-80"
            >
              <Star
                className="w-5 h-5"
                fill={deck.isFavorite ? 'currentColor' : 'none'}
                style={{ color: deck.isFavorite ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
              />
            </button>
            <button
              type="button"
              onClick={() => setEditingDeckTarget(deck)}
              aria-label="Edit deck details"
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center hover:opacity-80"
              style={{ color: 'var(--rush-on-muted)' }}
            >
              <Pencil className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Quick actions row */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t" style={{ borderColor: 'var(--rush-border)' }}>
          <button
            type="button"
            onClick={() => onOpenDeckNotes(deck.id)}
            data-testid="open-deck-notes-button"
            className="min-h-[38px] inline-flex items-center gap-2 px-3.5 rounded-xl text-sm font-medium whitespace-nowrap"
            style={{ backgroundColor: 'var(--rush-surface-2)' }}
          >
            <BookOpen className="w-4 h-4" style={{ color: 'var(--rush-primary)' }} />
            <span>Deck Notes ({directNoteCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCreateSubdeck(true)}
            data-testid="new-subdeck-button"
            className="min-h-[38px] inline-flex items-center gap-2 px-3.5 rounded-xl text-sm font-medium whitespace-nowrap"
            style={{ backgroundColor: 'var(--rush-surface-2)' }}
          >
            <FolderPlus className="w-4 h-4" style={{ color: 'var(--rush-primary)' }} />
            <span>Add Subdeck</span>
          </button>

          <button
            type="button"
            onClick={() => onExportDeck(deck.id)}
            className="min-h-[38px] inline-flex items-center gap-2 px-3.5 rounded-xl text-sm font-medium whitespace-nowrap"
            style={{ backgroundColor: 'var(--rush-surface-2)' }}
          >
            <RushExportIconBadge size={18} label="Export icon" />
            <span>Export</span>
            <Download className="w-3.5 h-3.5 opacity-70" />
          </button>

          <button
            type="button"
            onClick={() => setMovingIds([deck.id])}
            className="min-h-[38px] inline-flex items-center gap-2 px-3.5 rounded-xl text-sm font-medium whitespace-nowrap"
            style={{ backgroundColor: 'var(--rush-surface-2)' }}
          >
            <FolderInput className="w-4 h-4 opacity-80" />
            <span>Move</span>
          </button>

          <button
            type="button"
            onClick={() => setDeletingIds([deck.id])}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-xl text-sm font-medium text-red-500 hover:bg-red-500/10 ml-auto whitespace-nowrap"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete</span>
          </button>
        </div>
      </div>

      {/* Two-Column Subdecks Grid */}
      {(childSubdecks.length > 0 || deck.isMainDeck) && (
        <section className="space-y-3" data-testid="subdecks-section">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold tabular-nums">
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
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-medium border"
                  style={{
                    backgroundColor: isSelectionMode ? 'var(--rush-primary-container)' : 'var(--rush-surface)',
                    color: isSelectionMode ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
                    borderColor: isSelectionMode ? 'var(--rush-primary)' : 'var(--rush-border)',
                  }}
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  <span>{isSelectionMode ? 'Done' : 'Select'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowCreateSubdeck(true)}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-semibold"
                style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Subdeck</span>
              </button>
            </div>
          </div>

          {isSelectionMode && (
            <div className="rounded-2xl px-4 py-2.5 rush-card flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold tabular-nums">
                {selectedSubdeckIds.size} subdeck{selectedSubdeckIds.size === 1 ? '' : 's'} selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={selectedSubdeckIds.size === 0}
                  onClick={() => setMovingIds(Array.from(selectedSubdeckIds))}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
                  style={{ backgroundColor: 'var(--rush-surface-2)' }}
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  <span>Move</span>
                </button>
                <button
                  type="button"
                  disabled={selectedSubdeckIds.size === 0}
                  onClick={() => setDeletingIds(Array.from(selectedSubdeckIds))}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold text-red-500 inline-flex items-center gap-1.5 bg-red-500/10 disabled:opacity-45"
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
            <div className="rounded-2xl p-6 text-center rush-card text-xs" style={{ color: 'var(--rush-on-muted)' }}>
              No subdecks yet. Create a subdeck to organize chapters, modules, or lectures inside {deck.title}.
            </div>
          ) : (
            <div
              data-testid="subdecks-two-column-grid"
              className="grid grid-cols-2 gap-3 sm:gap-4"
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

      {/* Two-Step Study Format Selector — uniform fixed-height boxes with adaptive text */}
      <section className="rounded-2xl p-5 rush-card space-y-4">
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setFormat('FLASHCARDS')}
            className="p-3.5 rounded-xl border text-left transition-colors h-[78px] flex flex-col justify-between min-w-0"
            style={{
              backgroundColor: format === 'FLASHCARDS' ? 'var(--rush-primary-container)' : 'var(--rush-surface)',
              color: format === 'FLASHCARDS' ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
              borderColor: format === 'FLASHCARDS' ? 'var(--rush-primary)' : 'var(--rush-border)',
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Layers className="w-4 h-4 shrink-0" />
              <AdaptiveFitText text="Flashcards" maxFontSize={14} minFontSize={11} maxLines={1} className="font-semibold" />
            </div>
            <AdaptiveFitText
              text={`${stats.flashcardCount} cards · ${stats.flashcardDue} due`}
              maxFontSize={12}
              minFontSize={10}
              maxLines={1}
              className="tabular-nums opacity-80"
            />
          </button>

          <button
            type="button"
            onClick={() => setFormat('MCQ')}
            className="p-3.5 rounded-xl border text-left transition-colors h-[78px] flex flex-col justify-between min-w-0"
            style={{
              backgroundColor: format === 'MCQ' ? 'var(--rush-primary-container)' : 'var(--rush-surface)',
              color: format === 'MCQ' ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
              borderColor: format === 'MCQ' ? 'var(--rush-primary)' : 'var(--rush-border)',
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <ListChecks className="w-4 h-4 shrink-0" />
              <AdaptiveFitText text="Multiple Choice" maxFontSize={14} minFontSize={11} maxLines={1} className="font-semibold" />
            </div>
            <AdaptiveFitText
              text={`${stats.mcqCount} cards · ${stats.mcqDue} due`}
              maxFontSize={12}
              minFontSize={10}
              maxLines={1}
              className="tabular-nums opacity-80"
            />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={activeCount === 0}
            onClick={() => onStartStudy('RECALL', format)}
            className="min-h-[46px] inline-flex items-center justify-center gap-2 px-4 rounded-xl text-sm font-semibold disabled:opacity-45"
            style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
          >
            <Play className="w-4 h-4" />
            <span>Recall</span>
          </button>
          <button
            type="button"
            disabled={activeCount === 0}
            onClick={() => onStartStudy('CRAM', format)}
            className="min-h-[46px] inline-flex items-center justify-center gap-2 px-4 rounded-xl text-sm font-semibold disabled:opacity-45"
            style={{ backgroundColor: 'var(--rush-surface-2)', color: 'var(--rush-on-surface)' }}
          >
            <Zap className="w-4 h-4" />
            <span>Cram</span>
          </button>
        </div>
        {/* Unified directly-editable Category & Hierarchy Box */}
        {(() => {
          const rec = categorizationMetadata?.records[deck.id] ?? null;
          const roleLabel =
            rec && rec.assignedLevel !== 'UNCLASSIFIED'
              ? HIERARCHY_LEVEL_LABELS[rec.assignedLevel]
              : null;
          const hierarchyPath = formatHierarchyPath(rec);
          const categoryText = categorizationLabel ?? 'No category';
          const sourceSuffix = rec?.source === 'MANUAL' ? ' · Manual' : '';
          return (
            <button
              type="button"
              data-testid="deck-detail-categorize-btn"
              onClick={() => setCategorizingDeckTarget(deck)}
              aria-label="Edit category and hierarchy"
              className="w-full rounded-xl px-3.5 py-2.5 border text-left flex items-center justify-between gap-3 transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--rush-surface-2)',
                borderColor: 'var(--rush-border)',
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <Tags className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-primary)' }} />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold truncate" style={{ color: 'var(--rush-on-surface)' }}>
                    Category: {categoryText}
                    {roleLabel ? ` · ${roleLabel}${sourceSuffix}` : ''}
                  </div>
                  {hierarchyPath && (
                    <div className="text-[11px] truncate" style={{ color: 'var(--rush-on-muted)' }}>
                      {hierarchyPath}
                    </div>
                  )}
                </div>
              </div>
              <span
                className="inline-flex items-center gap-1 text-xs font-semibold shrink-0"
                style={{ color: 'var(--rush-primary)' }}
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit</span>
              </span>
            </button>
          );
        })()}
      </section>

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
          categories={categories}
          categorizationRecord={
            categorizationMetadata?.records[categorizingDeckTarget.id] ?? null
          }
          onCreateCategory={onCreateCategoryQuick}
          onApply={(assignment, manualHierarchy) =>
            onCategorizeDeck(categorizingDeckTarget.id, assignment, manualHierarchy)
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

function CardEditorModal({
  deckId,
  categoryId,
  initialCard,
  onClose,
  onSave,
}: {
  deckId: string;
  categoryId: string | null;
  initialCard: CardEntity | null;
  onClose: () => void;
  onSave: (card: CardEntity) => void;
}) {
  const [cardType, setCardType] = useState<CardType>(initialCard?.cardType ?? 'BASIC');
  const [front, setFront] = useState(initialCard?.front ?? '');
  const [back, setBack] = useState(initialCard?.back ?? '');
  const [notes, setNotes] = useState(initialCard?.notes ?? '');
  const [choices, setChoices] = useState<string[]>(() => {
    try {
      const parsed = initialCard?.typeMetadataJson ? JSON.parse(initialCard.typeMetadataJson) : null;
      if (parsed?.mcq?.choices?.length) {
        return parsed.mcq.choices.map((c: { text: string }) => c.text);
      }
    } catch {
      // ignore
    }
    return ['', '', '', ''];
  });
  const [correctIdx, setCorrectIdx] = useState(() => {
    try {
      const parsed = initialCard?.typeMetadataJson ? JSON.parse(initialCard.typeMetadataJson) : null;
      const lbl = parsed?.mcq?.correctLabel as string | undefined;
      if (lbl) return Math.max(0, lbl.charCodeAt(0) - 65);
    } catch {
      // ignore
    }
    return 0;
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!front.trim()) return;
    const now = Date.now();
    const labels = ['A', 'B', 'C', 'D'];
    const mcqChoices = choices
      .map((text, idx) => ({ label: labels[idx], text: text.trim() }))
      .filter((c) => c.text.length > 0);

    const typeMetadataJson =
      cardType === 'MULTIPLE_CHOICE'
        ? JSON.stringify({
            manualOverride: true,
            mcq: {
              question: front.trim(),
              choices: mcqChoices,
              correctLabel: labels[correctIdx] || 'A',
              rationale: back.trim(),
            },
          })
        : JSON.stringify({ manualOverride: true });

    const finalBack =
      cardType === 'MULTIPLE_CHOICE' && !back.trim()
        ? `${labels[correctIdx]}. ${choices[correctIdx] || ''}`
        : back.trim();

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
      deletedAt: null,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-lg rounded-2xl p-6 space-y-4 rush-card max-h-[90vh] overflow-y-auto">
        <h2 className="text-lg font-bold">{initialCard ? 'Edit Card' : 'New Card'}</h2>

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
            className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
            style={{ borderColor: 'var(--rush-border)' }}
          />
        </div>

        {cardType === 'MULTIPLE_CHOICE' && (
          <div className="space-y-2">
            <div className="text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
              Choices (select correct answer)
            </div>
            {choices.map((val, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="correctChoice"
                  checked={correctIdx === idx}
                  onChange={() => setCorrectIdx(idx)}
                  aria-label={`Mark choice ${String.fromCharCode(65 + idx)} correct`}
                />
                <span className="text-xs font-semibold w-4">{String.fromCharCode(65 + idx)}</span>
                <input
                  type="text"
                  value={val}
                  onChange={(e) => {
                    const next = [...choices];
                    next[idx] = e.target.value;
                    setChoices(next);
                  }}
                  placeholder={`Option ${String.fromCharCode(65 + idx)}`}
                  className="flex-1 px-3 py-1.5 rounded-lg border bg-transparent text-sm outline-none"
                  style={{ borderColor: 'var(--rush-border)' }}
                />
              </div>
            ))}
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
