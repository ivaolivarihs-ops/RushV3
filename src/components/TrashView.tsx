import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckSquare,
  Clock,
  Eye,
  FileText,
  FolderClosed,
  FolderKanban,
  Layers,
  RotateCcw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { RushCollection } from '../types/rush';
import type {
  TrashCardRecord,
  TrashCategoryRecord,
  TrashDeckRecord,
  TrashFilterMode,
  TrashImpactSummary,
  TrashNoteRecord,
  TrashRecord,
  TrashRetentionDays,
  TrashSortOrder,
} from '../utils/trash';
import {
  TRASH_RETENTION_OPTIONS,
  computeTrashCardPreview,
  computeTrashDeckPreview,
  computeTrashImpactSummary,
  filterAndSortTrashRecords,
  formatTrashTimestampParts,
} from '../utils/trash';

export interface TrashViewProps {
  collection: RushCollection;
  records: TrashRecord[];
  retentionDays: TrashRetentionDays;
  onSetRetentionDays: (days: TrashRetentionDays) => void;
  onRestoreDeck: (deckId: string) => void;
  onRestoreCard: (
    cardId: string,
    options?: {
      restoreParentDeckIfTrashed?: boolean;
      useRecoveredDeckIfParentMissing?: boolean;
    },
  ) =>
    | { kind: 'PARENT_IN_TRASH'; parentDeckTitle: string }
    | { kind: 'PARENT_MISSING' }
    | { kind: 'DONE' };
  onRestoreCategory: (categoryId: string) => void;
  onRestoreNote?: (noteId: string) => void;
  onRestoreSelection: (selection: {
    deckIds: string[];
    cardIds: string[];
    categoryIds: string[];
    noteIds?: string[];
    moveOrphanCardsToRecoveredDeck?: boolean;
  }) => { orphanCardsPending: number };
  onPermanentDeleteDeck: (deckId: string) => void;
  onPermanentDeleteCard: (cardId: string) => void;
  onPermanentDeleteCategory: (categoryId: string) => void;
  onPermanentDeleteNote?: (noteId: string) => void;
  onPermanentDeleteSelection: (selection: {
    deckIds: string[];
    cardIds: string[];
    categoryIds: string[];
    noteIds?: string[];
  }) => void;
  onEmptyTrash: () => void;
}

type PendingConflict =
  | { kind: 'SINGLE_PARENT_IN_TRASH'; cardId: string; parentDeckTitle: string }
  | { kind: 'SINGLE_PARENT_MISSING'; cardId: string }
  | { kind: 'BULK_ORPHANS'; cardIds: string[]; orphanCount: number };

type PendingPreview =
  | { kind: 'DECK'; deckId: string; title: string }
  | { kind: 'CARD'; cardId: string };

const FILTER_OPTIONS: { id: TrashFilterMode; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'DECKS', label: 'Decks' },
  { id: 'FLASHCARDS', label: 'Flashcards' },
  { id: 'NOTES', label: 'Notes' },
  { id: 'CATEGORIES', label: 'Categories' },
];

const SORT_OPTIONS: { id: TrashSortOrder; label: string }[] = [
  { id: 'NEWEST_FIRST', label: 'Newest' },
  { id: 'OLDEST_FIRST', label: 'Oldest' },
  { id: 'NAME_ASC', label: 'Name' },
  { id: 'CARD_COUNT_DESC', label: 'Most cards' },
];

function ImpactBreakdown({ summary }: { summary: TrashImpactSummary }) {
  const items: string[] = [];
  if (summary.subdeckCount > 0) {
    items.push(`${summary.subdeckCount} ${summary.subdeckCount === 1 ? 'subdeck' : 'subdecks'}`);
  }
  if (summary.cardCount > 0) {
    items.push(`${summary.cardCount} ${summary.cardCount === 1 ? 'flashcard' : 'flashcards'}`);
  }
  if (summary.noteCount > 0) {
    items.push(`${summary.noteCount} attached ${summary.noteCount === 1 ? 'note' : 'notes'}`);
  }
  if (summary.imageCount > 0) {
    items.push(`${summary.imageCount} attached ${summary.imageCount === 1 ? 'image' : 'images'}`);
  }
  if (summary.reviewHistoryCount > 0) {
    items.push(
      `${summary.reviewHistoryCount} review history ${summary.reviewHistoryCount === 1 ? 'record' : 'records'}`,
    );
  }
  if (summary.categoryCount > 0) {
    items.push(`${summary.categoryCount} ${summary.categoryCount === 1 ? 'category' : 'categories'}`);
  }
  if (items.length === 0) return null;

  return (
    <div className="rush-subsurface rounded-xl p-3 space-y-1.5">
      <p className="text-xs font-bold flex items-center gap-1.5">
        <AlertTriangle className="w-3.5 h-3.5" style={{ color: '#fca5a5' }} />
        <span>This will permanently remove:</span>
      </p>
      <ul className="text-xs space-y-0.5 pl-5 list-disc" style={{ color: 'var(--rush-on-muted)' }}>
        {items.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

export function TrashView({
  collection,
  records,
  retentionDays,
  onSetRetentionDays,
  onRestoreDeck,
  onRestoreCard,
  onRestoreCategory,
  onRestoreNote,
  onRestoreSelection,
  onPermanentDeleteDeck,
  onPermanentDeleteCard,
  onPermanentDeleteCategory,
  onPermanentDeleteNote,
  onPermanentDeleteSelection,
  onEmptyTrash,
}: TrashViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<TrashFilterMode>('ALL');
  const [sortOrder, setSortOrder] = useState<TrashSortOrder>('NEWEST_FIRST');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [showDeleteAllModal, setShowDeleteAllModal] = useState(false);
  const [showDeleteSelectedModal, setShowDeleteSelectedModal] = useState(false);
  const [pendingSingleDelete, setPendingSingleDelete] = useState<TrashRecord | null>(null);
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null);
  const [pendingPreview, setPendingPreview] = useState<PendingPreview | null>(null);

  const validKeys = useMemo(() => new Set(records.map((r) => r.selectionKey)), [records]);
  const activeSelectedKeys = useMemo(() => {
    const next = new Set<string>();
    for (const key of selectedKeys) {
      if (validKeys.has(key)) next.add(key);
    }
    return next;
  }, [selectedKeys, validKeys]);

  const allDeckCount = useMemo(() => records.filter((r) => r.type === 'DECK').length, [records]);
  const allCardCount = useMemo(() => records.filter((r) => r.type === 'FLASHCARD').length, [records]);
  const allNoteCount = useMemo(() => records.filter((r) => r.type === 'NOTE').length, [records]);
  const allCategoryCount = useMemo(() => records.filter((r) => r.type === 'CATEGORY').length, [records]);

  const visibleRecords = useMemo(
    () =>
      filterAndSortTrashRecords(records, {
        filterMode,
        sortOrder,
        searchQuery,
      }),
    [records, filterMode, sortOrder, searchQuery],
  );

  const deckRecords = useMemo(
    () => visibleRecords.filter((r): r is TrashDeckRecord => r.type === 'DECK'),
    [visibleRecords],
  );
  const cardRecords = useMemo(
    () => visibleRecords.filter((r): r is TrashCardRecord => r.type === 'FLASHCARD'),
    [visibleRecords],
  );
  const noteRecords = useMemo(
    () => visibleRecords.filter((r): r is TrashNoteRecord => r.type === 'NOTE'),
    [visibleRecords],
  );
  const categoryRecords = useMemo(
    () => visibleRecords.filter((r): r is TrashCategoryRecord => r.type === 'CATEGORY'),
    [visibleRecords],
  );

  const selectedRecords = useMemo(
    () => records.filter((r) => activeSelectedKeys.has(r.selectionKey)),
    [records, activeSelectedKeys],
  );
  const selectedDeckIds = useMemo(
    () => selectedRecords.filter((r): r is TrashDeckRecord => r.type === 'DECK').map((r) => r.deck.id),
    [selectedRecords],
  );
  const selectedCardIds = useMemo(
    () =>
      selectedRecords
        .filter((r): r is TrashCardRecord => r.type === 'FLASHCARD')
        .map((r) => r.card.id),
    [selectedRecords],
  );
  const selectedNoteIds = useMemo(
    () =>
      selectedRecords
        .filter((r): r is TrashNoteRecord => r.type === 'NOTE')
        .map((r) => r.note.id),
    [selectedRecords],
  );
  const selectedCategoryIds = useMemo(
    () =>
      selectedRecords
        .filter((r): r is TrashCategoryRecord => r.type === 'CATEGORY')
        .map((r) => r.category.id),
    [selectedRecords],
  );

  const allDeckIds = useMemo(
    () => records.filter((r): r is TrashDeckRecord => r.type === 'DECK').map((r) => r.deck.id),
    [records],
  );
  const allCardIds = useMemo(
    () => records.filter((r): r is TrashCardRecord => r.type === 'FLASHCARD').map((r) => r.card.id),
    [records],
  );
  const allNoteIds = useMemo(
    () => records.filter((r): r is TrashNoteRecord => r.type === 'NOTE').map((r) => r.note.id),
    [records],
  );
  const allCategoryIds = useMemo(
    () => records.filter((r): r is TrashCategoryRecord => r.type === 'CATEGORY').map((r) => r.category.id),
    [records],
  );

  const visibleKeys = useMemo(() => visibleRecords.map((r) => r.selectionKey), [visibleRecords]);
  const selectedCount = activeSelectedKeys.size;
  const allVisibleSelected =
    visibleKeys.length > 0 && visibleKeys.every((k) => activeSelectedKeys.has(k));

  const showSeparateSections =
    filterMode === 'ALL' && (sortOrder === 'NEWEST_FIRST' || sortOrder === 'OLDEST_FIRST');

  const deckPreview = useMemo(
    () =>
      pendingPreview?.kind === 'DECK'
        ? computeTrashDeckPreview(collection, pendingPreview.deckId)
        : null,
    [collection, pendingPreview],
  );

  const cardPreview = useMemo(
    () =>
      pendingPreview?.kind === 'CARD'
        ? computeTrashCardPreview(collection, pendingPreview.cardId)
        : null,
    [collection, pendingPreview],
  );

  const singleDeleteImpact = useMemo(() => {
    if (!pendingSingleDelete) return null;
    if (pendingSingleDelete.type === 'DECK') {
      return computeTrashImpactSummary(collection, { deckIds: [pendingSingleDelete.deck.id] });
    }
    if (pendingSingleDelete.type === 'FLASHCARD') {
      return computeTrashImpactSummary(collection, { cardIds: [pendingSingleDelete.card.id] });
    }
    if (pendingSingleDelete.type === 'NOTE') {
      return computeTrashImpactSummary(collection, { noteIds: [pendingSingleDelete.note.id] });
    }
    return computeTrashImpactSummary(collection, { categoryIds: [pendingSingleDelete.category.id] });
  }, [collection, pendingSingleDelete]);

  const selectedDeleteImpact = useMemo(
    () =>
      showDeleteSelectedModal
        ? computeTrashImpactSummary(collection, {
            deckIds: selectedDeckIds,
            cardIds: selectedCardIds,
            categoryIds: selectedCategoryIds,
            noteIds: selectedNoteIds,
          })
        : null,
    [collection, showDeleteSelectedModal, selectedDeckIds, selectedCardIds, selectedCategoryIds, selectedNoteIds],
  );

  const allDeleteImpact = useMemo(
    () =>
      showDeleteAllModal
        ? computeTrashImpactSummary(collection, {
            deckIds: allDeckIds,
            cardIds: allCardIds,
            categoryIds: allCategoryIds,
            noteIds: allNoteIds,
          })
        : null,
    [collection, showDeleteAllModal, allDeckIds, allCardIds, allCategoryIds, allNoteIds],
  );

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set<string>();
      for (const k of prev) {
        if (validKeys.has(k)) next.add(k);
      }
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleToggleSelectAllVisible = () => {
    setSelectedKeys((prev) => {
      const next = new Set<string>();
      for (const k of prev) {
        if (validKeys.has(k)) next.add(k);
      }
      if (allVisibleSelected) {
        for (const k of visibleKeys) next.delete(k);
      } else {
        for (const k of visibleKeys) next.add(k);
      }
      return next;
    });
  };

  const handleRestoreCardClick = (cardId: string) => {
    const res = onRestoreCard(cardId);
    if (res.kind === 'PARENT_IN_TRASH') {
      setPendingConflict({
        kind: 'SINGLE_PARENT_IN_TRASH',
        cardId,
        parentDeckTitle: res.parentDeckTitle,
      });
    } else if (res.kind === 'PARENT_MISSING') {
      setPendingConflict({ kind: 'SINGLE_PARENT_MISSING', cardId });
    }
  };

  const handleRestoreSelectedClick = () => {
    const res = onRestoreSelection({
      deckIds: selectedDeckIds,
      cardIds: selectedCardIds,
      categoryIds: selectedCategoryIds,
      noteIds: selectedNoteIds,
    });
    if (res.orphanCardsPending > 0) {
      setPendingConflict({
        kind: 'BULK_ORPHANS',
        cardIds: selectedCardIds,
        orphanCount: res.orphanCardsPending,
      });
    } else {
      setSelectedKeys(new Set());
    }
  };

  const handleConfirmSingleDelete = () => {
    if (!pendingSingleDelete) return;
    if (pendingSingleDelete.type === 'DECK') onPermanentDeleteDeck(pendingSingleDelete.deck.id);
    else if (pendingSingleDelete.type === 'FLASHCARD')
      onPermanentDeleteCard(pendingSingleDelete.card.id);
    else if (pendingSingleDelete.type === 'NOTE')
      onPermanentDeleteNote?.(pendingSingleDelete.note.id);
    else onPermanentDeleteCategory(pendingSingleDelete.category.id);
    setPendingSingleDelete(null);
  };

  const renderDeckCard = (rec: TrashDeckRecord) => {
    const selected = activeSelectedKeys.has(rec.selectionKey);
    const ts = formatTrashTimestampParts(rec.deletedAt);
    return (
      <article
        key={rec.selectionKey}
        onClick={() => setPendingPreview({ kind: 'DECK', deckId: rec.deck.id, title: rec.deck.title })}
        className="rush-card rounded-2xl p-4 space-y-3 transition-colors cursor-pointer"
        style={{
          borderColor: selected ? 'var(--rush-border-strong)' : undefined,
        }}
      >
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleKey(rec.selectionKey);
            }}
            aria-label={`Select deck ${rec.deck.title}`}
            className="mt-0.5 shrink-0 hover:opacity-80"
            style={{ color: selected ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
          >
            {selected ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5" />}
          </button>

          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[0.6875rem] font-bold tracking-wider uppercase rush-subsurface">
                <FolderClosed className="w-3 h-3" />
                DECK
              </span>
              <span className="text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                Entire deck
              </span>
            </div>

            <h3 className="text-base font-bold leading-snug break-words">{rec.deck.title}</h3>

            <div
              className="text-xs sm:text-sm flex flex-wrap gap-x-3 gap-y-1 tabular-nums"
              style={{ color: 'var(--rush-on-muted)' }}
            >
              <span>
                {rec.totalCards} {rec.totalCards === 1 ? 'flashcard' : 'flashcards'}
                {rec.subdeckCount > 0
                  ? ` • ${rec.subdeckCount} ${rec.subdeckCount === 1 ? 'subdeck' : 'subdecks'}`
                  : ''}
              </span>
            </div>

            <div className="text-xs font-semibold tabular-nums flex flex-wrap gap-x-3 gap-y-1">
              <span>Deleted: {ts.date}</span>
              <span>Time: {ts.time}</span>
            </div>
          </div>
        </div>

        <div
          className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t"
          style={{ borderColor: 'var(--rush-border)' }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPendingPreview({ kind: 'DECK', deckId: rec.deck.id, title: rec.deck.title });
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold hover:opacity-80"
            style={{ color: 'var(--rush-on-muted)' }}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRestoreDeck(rec.deck.id);
            }}
            className="rush-gloss-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold hover:opacity-90"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restore Deck</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPendingSingleDelete(rec);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border hover:opacity-90"
            style={{
              borderColor: 'color-mix(in srgb, var(--rush-error) 50%, transparent)',
              color: '#fca5a5',
            }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      </article>
    );
  };

  const renderCardRow = (rec: TrashCardRecord) => {
    const selected = activeSelectedKeys.has(rec.selectionKey);
    const ts = formatTrashTimestampParts(rec.deletedAt);
    const snippet = rec.card.front.trim().replace(/\s+/g, ' ').slice(0, 140) || '(Empty card front)';
    return (
      <article
        key={rec.selectionKey}
        onClick={() => setPendingPreview({ kind: 'CARD', cardId: rec.card.id })}
        className="rush-card rounded-2xl p-4 space-y-3 transition-colors cursor-pointer"
        style={{
          borderColor: selected ? 'var(--rush-border-strong)' : undefined,
        }}
      >
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleKey(rec.selectionKey);
            }}
            aria-label={`Select flashcard from ${rec.deckTitle}`}
            className="mt-0.5 shrink-0 hover:opacity-80"
            style={{ color: selected ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
          >
            {selected ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5" />}
          </button>

          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[0.6875rem] font-bold tracking-wider uppercase rush-subsurface">
                <Layers className="w-3 h-3" />
                FLASHCARD
              </span>
              <span className="text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                1 flashcard
              </span>
            </div>

            <div className="space-y-1">
              <h3 className="text-sm sm:text-base font-bold leading-snug break-words">
                {rec.deckTitle}
              </h3>
              <p
                className="text-xs sm:text-sm line-clamp-2 break-words"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                {snippet}
              </p>
            </div>

            {(!rec.parentDeckExists || rec.parentDeckIsDeleted) && (
              <p className="text-xs font-medium" style={{ color: 'var(--rush-amber)' }}>
                {rec.parentDeckIsDeleted
                  ? 'Original deck is currently in Trash'
                  : 'Original deck was permanently deleted'}
              </p>
            )}

            <div className="text-xs font-semibold tabular-nums flex flex-wrap gap-x-3 gap-y-1">
              <span>Deleted: {ts.date}</span>
              <span>Time: {ts.time}</span>
            </div>
          </div>
        </div>

        <div
          className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t"
          style={{ borderColor: 'var(--rush-border)' }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPendingPreview({ kind: 'CARD', cardId: rec.card.id });
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold hover:opacity-80"
            style={{ color: 'var(--rush-on-muted)' }}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleRestoreCardClick(rec.card.id);
            }}
            className="rush-gloss-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold hover:opacity-90"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restore</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPendingSingleDelete(rec);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border hover:opacity-90"
            style={{
              borderColor: 'color-mix(in srgb, var(--rush-error) 50%, transparent)',
              color: '#fca5a5',
            }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      </article>
    );
  };

  const renderCategoryRow = (rec: TrashCategoryRecord) => {
    const selected = activeSelectedKeys.has(rec.selectionKey);
    const ts = formatTrashTimestampParts(rec.deletedAt);
    return (
      <article
        key={rec.selectionKey}
        className="rush-card rounded-2xl p-4 space-y-3"
        style={{
          borderColor: selected ? 'var(--rush-border-strong)' : undefined,
        }}
      >
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => toggleKey(rec.selectionKey)}
            aria-label={`Select category ${rec.category.name}`}
            className="mt-0.5 shrink-0 hover:opacity-80"
            style={{ color: selected ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
          >
            {selected ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5" />}
          </button>
          <div className="min-w-0 flex-1 space-y-1.5">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[0.6875rem] font-bold tracking-wider uppercase rush-subsurface">
              <FolderKanban className="w-3 h-3" />
              CATEGORY
            </span>
            <h3 className="text-sm sm:text-base font-bold">{rec.category.name}</h3>
            <div className="text-xs font-semibold tabular-nums flex flex-wrap gap-x-3 gap-y-1">
              <span>Deleted: {ts.date}</span>
              <span>Time: {ts.time}</span>
            </div>
          </div>
        </div>

        <div
          className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t"
          style={{ borderColor: 'var(--rush-border)' }}
        >
          <button
            type="button"
            onClick={() => onRestoreCategory(rec.category.id)}
            className="rush-gloss-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold hover:opacity-90"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restore</span>
          </button>
          <button
            type="button"
            onClick={() => setPendingSingleDelete(rec)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border hover:opacity-90"
            style={{
              borderColor: 'color-mix(in srgb, var(--rush-error) 50%, transparent)',
              color: '#fca5a5',
            }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      </article>
    );
  };

  const renderNoteRow = (rec: TrashNoteRecord) => {
    const selected = activeSelectedKeys.has(rec.selectionKey);
    const ts = formatTrashTimestampParts(rec.deletedAt);
    return (
      <article
        key={rec.selectionKey}
        className="rush-card rounded-2xl p-4 space-y-3"
        style={{
          borderColor: selected ? 'var(--rush-border-strong)' : undefined,
        }}
      >
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => toggleKey(rec.selectionKey)}
            aria-label={`Select note ${rec.note.title}`}
            className="mt-0.5 shrink-0 hover:opacity-80"
            style={{ color: selected ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
          >
            {selected ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5" />}
          </button>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[0.6875rem] font-bold tracking-wider uppercase rush-subsurface">
                <FileText className="w-3 h-3" />
                NOTE
              </span>
              <span className="text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                {rec.deckTitle}
              </span>
            </div>
            <h3 className="text-sm sm:text-base font-bold break-words">
              {rec.note.title || 'Untitled Note'}
            </h3>
            {rec.note.plainTextPreview && (
              <p className="text-xs line-clamp-2 break-words" style={{ color: 'var(--rush-on-muted)' }}>
                {rec.note.plainTextPreview}
              </p>
            )}
            <div className="text-xs font-semibold tabular-nums flex flex-wrap gap-x-3 gap-y-1">
              <span>Deleted: {ts.date}</span>
              <span>Time: {ts.time}</span>
            </div>
          </div>
        </div>

        <div
          className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t"
          style={{ borderColor: 'var(--rush-border)' }}
        >
          <button
            type="button"
            onClick={() => onRestoreNote?.(rec.note.id)}
            className="rush-gloss-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold hover:opacity-90"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restore</span>
          </button>
          <button
            type="button"
            onClick={() => setPendingSingleDelete(rec)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border hover:opacity-90"
            style={{
              borderColor: 'color-mix(in srgb, var(--rush-error) 50%, transparent)',
              color: '#fca5a5',
            }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="max-w-4xl mx-auto px-4 md:px-6 py-5 pb-20 space-y-4">
      {/* Header summary + auto-cleanup retention */}
      <div className="rush-card rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Trash2 className="w-5 h-5" style={{ color: 'var(--rush-primary)' }} />
              <h1 className="text-xl font-bold tracking-tight">Trash & Recovery</h1>
            </div>
            <p className="text-xs sm:text-sm" style={{ color: 'var(--rush-on-muted)' }}>
              {records.length === 0
                ? 'No deleted items in Trash.'
                : `${allDeckCount} ${allDeckCount === 1 ? 'deck' : 'decks'} • ${allCardCount} ${allCardCount === 1 ? 'flashcard' : 'flashcards'}${allNoteCount > 0 ? ` • ${allNoteCount} ${allNoteCount === 1 ? 'note' : 'notes'}` : ''}${allCategoryCount > 0 ? ` • ${allCategoryCount} ${allCategoryCount === 1 ? 'category' : 'categories'}` : ''}`}
            </p>
          </div>

          {records.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleSelectAllVisible}
                className="rush-gloss-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold hover:opacity-90 transition-opacity"
              >
                {allVisibleSelected ? (
                  <>
                    <Square className="w-3.5 h-3.5" />
                    <span>Clear</span>
                  </>
                ) : (
                  <>
                    <CheckSquare className="w-3.5 h-3.5" />
                    <span>Select All</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowDeleteAllModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-opacity hover:opacity-90"
                style={{
                  borderColor: 'color-mix(in srgb, var(--rush-error) 55%, transparent)',
                  color: '#fca5a5',
                  backgroundColor: 'color-mix(in srgb, var(--rush-error) 14%, transparent)',
                }}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete All</span>
              </button>
            </div>
          )}
        </div>

        {/* Auto-cleanup retention selector */}
        <div
          className="flex flex-wrap items-center gap-2 pt-3 border-t"
          style={{ borderColor: 'var(--rush-border)' }}
        >
          <span
            className="inline-flex items-center gap-1.5 text-xs font-semibold mr-1"
            style={{ color: 'var(--rush-on-muted)' }}
          >
            <Clock className="w-3.5 h-3.5" />
            Auto-clean:
          </span>
          {TRASH_RETENTION_OPTIONS.map((days) => {
            const active = retentionDays === days;
            return (
              <button
                key={days}
                type="button"
                onClick={() => onSetRetentionDays(days)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  active ? 'rush-gloss-btn rush-gloss-btn-active' : 'rush-subsurface opacity-80 hover:opacity-100'
                }`}
              >
                {days === 0 ? 'Off' : `${days}d`}
              </button>
            );
          })}
          {retentionDays > 0 && (
            <span className="text-[0.6875rem] ml-auto" style={{ color: 'var(--rush-on-muted)' }}>
              Deletes items older than {retentionDays} days automatically
            </span>
          )}
        </div>
      </div>

      {/* In-Trash Search + Filter + Sort Controls */}
      {records.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--rush-on-muted)' }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search deleted decks, original decks, or card text..."
                className="w-full pl-9 pr-8 py-2.5 rounded-xl text-sm rush-subsurface outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear Trash search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 hover:opacity-80"
                  style={{ color: 'var(--rush-on-muted)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 rush-subsurface rounded-xl px-2.5 py-1.5 shrink-0">
              <ArrowUpDown className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--rush-on-muted)' }} />
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as TrashSortOrder)}
                aria-label="Sort Trash items"
                className="bg-transparent text-xs font-semibold outline-none cursor-pointer pr-1"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {FILTER_OPTIONS.map((opt) => {
              const count =
                opt.id === 'ALL'
                  ? records.length
                  : opt.id === 'DECKS'
                    ? allDeckCount
                    : opt.id === 'FLASHCARDS'
                      ? allCardCount
                      : opt.id === 'NOTES'
                        ? allNoteCount
                        : allCategoryCount;
              const active = filterMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilterMode(opt.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors tabular-nums ${
                    active ? 'rush-gloss-btn rush-gloss-btn-active' : 'rush-subsurface opacity-85 hover:opacity-100'
                  }`}
                >
                  {opt.label} ({count})
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Active multi-selection bulk action bar */}
      {selectedCount > 0 && (
        <div
          className="rush-card rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sticky top-16 z-20"
          style={{ borderColor: 'var(--rush-border-strong)' }}
        >
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold tabular-nums">{selectedCount} selected</span>
            <button
              type="button"
              onClick={() => setSelectedKeys(new Set())}
              aria-label="Clear selection"
              className="p-1 rounded-lg hover:opacity-80"
              style={{ color: 'var(--rush-on-muted)' }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRestoreSelectedClick}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--rush-primary)',
                color: 'var(--rush-on-primary)',
              }}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore Selected</span>
            </button>
            <button
              type="button"
              onClick={() => setShowDeleteSelectedModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-opacity hover:opacity-90"
              style={{
                borderColor: 'color-mix(in srgb, var(--rush-error) 60%, transparent)',
                color: '#fca5a5',
                backgroundColor: 'color-mix(in srgb, var(--rush-error) 18%, transparent)',
              }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Selected Permanently</span>
            </button>
          </div>
        </div>
      )}

      {/* Empty state */}
      {records.length === 0 ? (
        <div className="rush-card rounded-2xl p-10 text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center rush-subsurface">
            <Trash2 className="w-6 h-6" style={{ color: 'var(--rush-on-muted)' }} />
          </div>
          <h2 className="text-base font-bold">Trash is empty</h2>
          <p className="text-sm max-w-sm mx-auto" style={{ color: 'var(--rush-on-muted)' }}>
            Deleted decks and individually deleted flashcards appear here with exact 24-hour timestamps so you can preview or restore them anytime.
          </p>
        </div>
      ) : visibleRecords.length === 0 ? (
        <div className="rush-card rounded-2xl p-8 text-center space-y-3">
          <p className="text-sm font-semibold">No matching items in Trash</p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setFilterMode('ALL');
            }}
            className="rush-gloss-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold"
          >
            Reset filters
          </button>
        </div>
      ) : showSeparateSections ? (
        <>
          {deckRecords.length > 0 && (
            <section className="space-y-3" aria-label="Deleted Decks">
              <div className="flex items-center gap-2 px-1">
                <FolderClosed className="w-4 h-4" style={{ color: 'var(--rush-primary)' }} />
                <h2
                  className="text-sm font-bold tracking-wide uppercase"
                  style={{ color: 'var(--rush-on-muted)' }}
                >
                  Deleted Decks ({deckRecords.length})
                </h2>
              </div>
              <div className="space-y-3">{deckRecords.map(renderDeckCard)}</div>
            </section>
          )}

          {cardRecords.length > 0 && (
            <section className="space-y-3" aria-label="Deleted Flashcards">
              <div className="flex items-center gap-2 px-1">
                <Layers className="w-4 h-4" style={{ color: 'var(--rush-primary)' }} />
                <h2
                  className="text-sm font-bold tracking-wide uppercase"
                  style={{ color: 'var(--rush-on-muted)' }}
                >
                  Deleted Flashcards ({cardRecords.length})
                </h2>
              </div>
              <div className="space-y-3">{cardRecords.map(renderCardRow)}</div>
            </section>
          )}

          {noteRecords.length > 0 && (
            <section className="space-y-3" aria-label="Deleted Notes">
              <div className="flex items-center gap-2 px-1">
                <FileText className="w-4 h-4" style={{ color: 'var(--rush-primary)' }} />
                <h2
                  className="text-sm font-bold tracking-wide uppercase"
                  style={{ color: 'var(--rush-on-muted)' }}
                >
                  Deleted Notes ({noteRecords.length})
                </h2>
              </div>
              <div className="space-y-3">{noteRecords.map(renderNoteRow)}</div>
            </section>
          )}

          {categoryRecords.length > 0 && (
            <section className="space-y-3" aria-label="Deleted Categories">
              <div className="flex items-center gap-2 px-1">
                <FolderKanban className="w-4 h-4" style={{ color: 'var(--rush-primary)' }} />
                <h2
                  className="text-sm font-bold tracking-wide uppercase"
                  style={{ color: 'var(--rush-on-muted)' }}
                >
                  Deleted Categories ({categoryRecords.length})
                </h2>
              </div>
              <div className="space-y-3">{categoryRecords.map(renderCategoryRow)}</div>
            </section>
          )}
        </>
      ) : (
        <div className="space-y-3">
          {visibleRecords.map((rec) =>
            rec.type === 'DECK'
              ? renderDeckCard(rec)
              : rec.type === 'FLASHCARD'
                ? renderCardRow(rec)
                : rec.type === 'NOTE'
                  ? renderNoteRow(rec)
                  : renderCategoryRow(rec),
          )}
        </div>
      )}

      {/* Recovery Preview Modal */}
      {pendingPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="rush-modal-surface rounded-2xl p-5 max-w-lg w-full max-h-[85vh] flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold truncate">
                  {pendingPreview.kind === 'DECK' ? pendingPreview.title : 'Flashcard Preview'}
                </h3>
                {deckPreview && (
                  <p className="text-xs mt-0.5 tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                    Deleted: {formatTrashTimestampParts(deckPreview.deletedAt).date} • Time:{' '}
                    {formatTrashTimestampParts(deckPreview.deletedAt).time}
                  </p>
                )}
                {cardPreview && (
                  <p className="text-xs mt-0.5 tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                    {cardPreview.deckTitle} • Deleted:{' '}
                    {formatTrashTimestampParts(cardPreview.deletedAt).date} • Time:{' '}
                    {formatTrashTimestampParts(cardPreview.deletedAt).time}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPendingPreview(null)}
                aria-label="Close preview"
                className="p-1 rounded-lg hover:opacity-80 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto space-y-3 pr-1 flex-1">
              {pendingPreview.kind === 'DECK' && deckPreview && (
                <>
                  <p className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                    {deckPreview.totalCardCount} flashcards
                    {deckPreview.subdeckTitles.length > 0
                      ? ` • ${deckPreview.subdeckTitles.length} subdecks`
                      : ''}
                    {deckPreview.noteCount > 0 ? ` • ${deckPreview.noteCount} notes` : ''}
                    {deckPreview.imageCount > 0 ? ` • ${deckPreview.imageCount} images` : ''}
                    {deckPreview.reviewHistoryCount > 0
                      ? ` • ${deckPreview.reviewHistoryCount} reviews`
                      : ''}
                  </p>

                  {deckPreview.subdeckTitles.length > 0 && (
                    <div className="space-y-1">
                      <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--rush-on-muted)' }}>
                        Subdecks
                      </h4>
                      <ul className="text-xs space-y-1 pl-4 list-disc">
                        {deckPreview.subdeckTitles.map((t) => (
                          <li key={t}>{t}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {deckPreview.noteTitles.length > 0 && (
                    <div className="space-y-1">
                      <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--rush-on-muted)' }}>
                        Attached Notes
                      </h4>
                      <ul className="text-xs space-y-1 pl-4 list-disc">
                        {deckPreview.noteTitles.map((t, idx) => (
                          <li key={`${t}-${idx}`}>{t}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {deckPreview.sampleCards.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--rush-on-muted)' }}>
                        Sample Flashcards ({deckPreview.sampleCards.length} of{' '}
                        {deckPreview.totalCardCount})
                      </h4>
                      <div className="space-y-2">
                        {deckPreview.sampleCards.map((c) => (
                          <div key={c.id} className="rush-subsurface rounded-xl p-2.5 space-y-1">
                            <p className="text-xs font-semibold break-words">
                              {c.front || '(Empty front)'}
                            </p>
                            <p
                              className="text-xs break-words"
                              style={{ color: 'var(--rush-on-muted)' }}
                            >
                              {c.back || '(Empty back)'}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              {pendingPreview.kind === 'CARD' && cardPreview && (
                <>
                  <p className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                    Type: {cardPreview.card.cardType} • Images: {cardPreview.imageCount} • Reviews:{' '}
                    {cardPreview.reviewHistoryCount}
                  </p>
                  <div className="rush-subsurface rounded-xl p-3 space-y-1">
                    <span className="text-[0.6875rem] font-bold uppercase tracking-wide" style={{ color: 'var(--rush-on-muted)' }}>
                      Front
                    </span>
                    <p className="text-sm whitespace-pre-wrap break-words">
                      {cardPreview.card.front || '(Empty)'}
                    </p>
                  </div>
                  <div className="rush-subsurface rounded-xl p-3 space-y-1">
                    <span className="text-[0.6875rem] font-bold uppercase tracking-wide" style={{ color: 'var(--rush-on-muted)' }}>
                      Back
                    </span>
                    <p className="text-sm whitespace-pre-wrap break-words">
                      {cardPreview.card.back || '(Empty)'}
                    </p>
                  </div>
                  {cardPreview.card.notes && (
                    <div className="rush-subsurface rounded-xl p-3 space-y-1">
                      <span className="text-[0.6875rem] font-bold uppercase tracking-wide" style={{ color: 'var(--rush-on-muted)' }}>
                        Notes
                      </span>
                      <p
                        className="text-xs whitespace-pre-wrap break-words"
                        style={{ color: 'var(--rush-on-muted)' }}
                      >
                        {cardPreview.card.notes}
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--rush-border)' }}>
              <button
                type="button"
                onClick={() => setPendingPreview(null)}
                className="rush-gloss-btn px-3.5 py-2 rounded-xl text-xs font-semibold"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingPreview;
                  setPendingPreview(null);
                  if (target.kind === 'DECK') onRestoreDeck(target.deckId);
                  else handleRestoreCardClick(target.cardId);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--rush-primary)',
                  color: 'var(--rush-on-primary)',
                }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restore</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single permanent delete confirmation modal with impact warnings */}
      {pendingSingleDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="rush-modal-surface rounded-2xl p-5 max-w-md w-full space-y-4">
            <div className="space-y-2">
              <h3 className="text-base font-bold">Delete permanently?</h3>
              <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
                {pendingSingleDelete.type === 'DECK'
                  ? `Permanently delete "${pendingSingleDelete.deck.title}" and all contents inside it? This action cannot be undone.`
                  : pendingSingleDelete.type === 'FLASHCARD'
                    ? `Permanently delete this flashcard from "${pendingSingleDelete.deckTitle}"? This action cannot be undone.`
                    : pendingSingleDelete.type === 'NOTE'
                      ? `Permanently delete note "${pendingSingleDelete.note.title || 'Untitled Note'}"? This action cannot be undone.`
                      : `Permanently delete category "${pendingSingleDelete.category.name}"? This action cannot be undone.`}
              </p>
              {singleDeleteImpact && <ImpactBreakdown summary={singleDeleteImpact} />}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingSingleDelete(null)}
                className="rush-gloss-btn px-3.5 py-2 rounded-xl text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSingleDelete}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--rush-error)' }}
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk permanent delete confirmation modal with impact warnings */}
      {showDeleteSelectedModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="rush-modal-surface rounded-2xl p-5 max-w-md w-full space-y-4">
            <div className="space-y-2">
              <h3 className="text-base font-bold">Delete {selectedCount} selected items?</h3>
              <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
                These deleted items and any flashcards inside selected decks will be permanently removed. This action cannot be undone.
              </p>
              {selectedDeleteImpact && <ImpactBreakdown summary={selectedDeleteImpact} />}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteSelectedModal(false)}
                className="rush-gloss-btn px-3.5 py-2 rounded-xl text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onPermanentDeleteSelection({
                    deckIds: selectedDeckIds,
                    cardIds: selectedCardIds,
                    categoryIds: selectedCategoryIds,
                    noteIds: selectedNoteIds,
                  });
                  setSelectedKeys(new Set());
                  setShowDeleteSelectedModal(false);
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--rush-error)' }}
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete all confirmation modal with impact warnings */}
      {showDeleteAllModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="rush-modal-surface rounded-2xl p-5 max-w-md w-full space-y-4">
            <div className="space-y-2">
              <h3 className="text-base font-bold">Empty Trash permanently?</h3>
              <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
                All {records.length} items currently in Trash will be permanently deleted. This action cannot be undone.
              </p>
              {allDeleteImpact && <ImpactBreakdown summary={allDeleteImpact} />}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteAllModal(false)}
                className="rush-gloss-btn px-3.5 py-2 rounded-xl text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onEmptyTrash();
                  setSelectedKeys(new Set());
                  setShowDeleteAllModal(false);
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--rush-error)' }}
              >
                Delete All Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe parent-deck recovery conflict modal */}
      {pendingConflict && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="rush-modal-surface rounded-2xl p-5 max-w-md w-full space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-base font-bold">
                {pendingConflict.kind === 'SINGLE_PARENT_IN_TRASH'
                  ? 'Original deck is in Trash'
                  : pendingConflict.kind === 'SINGLE_PARENT_MISSING'
                    ? 'Original deck was removed'
                    : 'Some flashcards lost their deck'}
              </h3>
              <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
                {pendingConflict.kind === 'SINGLE_PARENT_IN_TRASH'
                  ? `This flashcard belonged to "${pendingConflict.parentDeckTitle}", which is currently in Trash. Restore the deck along with this card, or place it in "Recovered Cards".`
                  : pendingConflict.kind === 'SINGLE_PARENT_MISSING'
                    ? 'The original deck no longer exists. Restore this flashcard into a non-favorite "Recovered Cards" deck?'
                    : `${pendingConflict.orphanCount} selected ${pendingConflict.orphanCount === 1 ? 'flashcard belongs' : 'flashcards belong'} to missing or trashed decks. Move ${pendingConflict.orphanCount === 1 ? 'it' : 'them'} into "Recovered Cards"?`}
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConflict(null)}
                className="rush-gloss-btn px-3.5 py-2 rounded-xl text-xs font-semibold"
              >
                Cancel
              </button>
              {pendingConflict.kind === 'SINGLE_PARENT_IN_TRASH' && (
                <button
                  type="button"
                  onClick={() => {
                    onRestoreCard(pendingConflict.cardId, { restoreParentDeckIfTrashed: true });
                    setPendingConflict(null);
                  }}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--rush-primary)',
                    color: 'var(--rush-on-primary)',
                  }}
                >
                  Restore Deck + Card
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (pendingConflict.kind === 'BULK_ORPHANS') {
                    onRestoreSelection({
                      deckIds: selectedDeckIds,
                      cardIds: selectedCardIds,
                      categoryIds: selectedCategoryIds,
                      noteIds: selectedNoteIds,
                      moveOrphanCardsToRecoveredDeck: true,
                    });
                    setSelectedKeys(new Set());
                  } else {
                    onRestoreCard(pendingConflict.cardId, { useRecoveredDeckIfParentMissing: true });
                  }
                  setPendingConflict(null);
                }}
                className="rush-gloss-btn px-3.5 py-2 rounded-xl text-xs font-semibold"
              >
                Recovered Cards
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
