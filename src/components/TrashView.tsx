import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  FolderClosed,
  FolderKanban,
  Layers,
  RotateCcw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  TrashCardRecord,
  TrashCategoryRecord,
  TrashDeckRecord,
  TrashRecord,
} from '../utils/trash';
import { formatTrashTimestampParts } from '../utils/trash';

export interface TrashViewProps {
  records: TrashRecord[];
  onRestoreDeck: (deckId: string) => void;
  onRestoreCard: (
    cardId: string,
    options?: {
      restoreParentDeckIfTrashed?: boolean;
      useRecoveredDeckIfParentMissing?: boolean;
    },
  ) => { kind: 'PARENT_IN_TRASH'; parentDeckTitle: string } | { kind: 'PARENT_MISSING' } | { kind: 'DONE' };
  onRestoreCategory: (categoryId: string) => void;
  onRestoreSelection: (
    selection: {
      deckIds: string[];
      cardIds: string[];
      categoryIds: string[];
      moveOrphanCardsToRecoveredDeck?: boolean;
    },
  ) => { orphanCardsPending: number };
  onPermanentDeleteDeck: (deckId: string) => void;
  onPermanentDeleteCard: (cardId: string) => void;
  onPermanentDeleteCategory: (categoryId: string) => void;
  onPermanentDeleteSelection: (selection: {
    deckIds: string[];
    cardIds: string[];
    categoryIds: string[];
  }) => void;
  onEmptyTrash: () => void;
}

type PendingConflict =
  | { kind: 'SINGLE_PARENT_IN_TRASH'; cardId: string; parentDeckTitle: string }
  | { kind: 'SINGLE_PARENT_MISSING'; cardId: string }
  | { kind: 'BULK_ORPHANS'; cardIds: string[]; orphanCount: number };

export function TrashView({
  records,
  onRestoreDeck,
  onRestoreCard,
  onRestoreCategory,
  onRestoreSelection,
  onPermanentDeleteDeck,
  onPermanentDeleteCard,
  onPermanentDeleteCategory,
  onPermanentDeleteSelection,
  onEmptyTrash,
}: TrashViewProps) {
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [showDeleteAllModal, setShowDeleteAllModal] = useState(false);
  const [showDeleteSelectedModal, setShowDeleteSelectedModal] = useState(false);
  const [pendingSingleDelete, setPendingSingleDelete] = useState<TrashRecord | null>(null);
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null);

  const validKeys = useMemo(() => new Set(records.map((r) => r.selectionKey)), [records]);
  const activeSelectedKeys = useMemo(() => {
    const next = new Set<string>();
    for (const key of selectedKeys) {
      if (validKeys.has(key)) next.add(key);
    }
    return next;
  }, [selectedKeys, validKeys]);

  const deckRecords = useMemo(
    () => records.filter((r): r is TrashDeckRecord => r.type === 'DECK'),
    [records],
  );
  const cardRecords = useMemo(
    () => records.filter((r): r is TrashCardRecord => r.type === 'FLASHCARD'),
    [records],
  );
  const categoryRecords = useMemo(
    () => records.filter((r): r is TrashCategoryRecord => r.type === 'CATEGORY'),
    [records],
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
  const selectedCategoryIds = useMemo(
    () =>
      selectedRecords
        .filter((r): r is TrashCategoryRecord => r.type === 'CATEGORY')
        .map((r) => r.category.id),
    [selectedRecords],
  );

  const selectedCount = activeSelectedKeys.size;
  const allSelected = records.length > 0 && selectedCount === records.length;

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

  const handleToggleSelectAll = () => {
    if (allSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(records.map((r) => r.selectionKey)));
    }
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
    else onPermanentDeleteCategory(pendingSingleDelete.category.id);
    setPendingSingleDelete(null);
  };

  return (
    <div className="max-w-4xl mx-auto px-4 md:px-6 py-5 pb-20 space-y-5">
      {/* Header summary card */}
      <div className="rush-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Trash2 className="w-5 h-5" style={{ color: 'var(--rush-primary)' }} />
            <h1 className="text-xl font-bold tracking-tight">Trash & Recovery</h1>
          </div>
          <p className="text-xs sm:text-sm" style={{ color: 'var(--rush-on-muted)' }}>
            {records.length === 0
              ? 'No deleted items in Trash.'
              : `${deckRecords.length} ${deckRecords.length === 1 ? 'deck' : 'decks'} • ${cardRecords.length} ${cardRecords.length === 1 ? 'flashcard' : 'flashcards'}${categoryRecords.length > 0 ? ` • ${categoryRecords.length} ${categoryRecords.length === 1 ? 'category' : 'categories'}` : ''}`}
          </p>
        </div>

        {records.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleSelectAll}
              className="rush-gloss-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold hover:opacity-90 transition-opacity"
            >
              {allSelected ? (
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
      {records.length === 0 && (
        <div className="rush-card rounded-2xl p-10 text-center space-y-2">
          <div
            className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center rush-subsurface"
          >
            <Trash2 className="w-6 h-6" style={{ color: 'var(--rush-on-muted)' }} />
          </div>
          <h2 className="text-base font-bold">Trash is empty</h2>
          <p className="text-sm max-w-sm mx-auto" style={{ color: 'var(--rush-on-muted)' }}>
            Deleted decks and individually deleted flashcards appear here with exact 24-hour timestamps so you can restore them anytime.
          </p>
        </div>
      )}

      {/* Section: Deleted Decks */}
      {deckRecords.length > 0 && (
        <section className="space-y-3" aria-label="Deleted Decks">
          <div className="flex items-center gap-2 px-1">
            <FolderClosed className="w-4 h-4" style={{ color: 'var(--rush-primary)' }} />
            <h2 className="text-sm font-bold tracking-wide uppercase" style={{ color: 'var(--rush-on-muted)' }}>
              Deleted Decks ({deckRecords.length})
            </h2>
          </div>

          <div className="space-y-3">
            {deckRecords.map((rec) => {
              const selected = activeSelectedKeys.has(rec.selectionKey);
              const ts = formatTrashTimestampParts(rec.deletedAt);
              return (
                <article
                  key={rec.selectionKey}
                  className="rush-card rounded-2xl p-4 space-y-3 transition-colors"
                  style={{
                    borderColor: selected ? 'var(--rush-border-strong)' : undefined,
                  }}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleKey(rec.selectionKey)}
                      aria-label={`Select deck ${rec.deck.title}`}
                      className="mt-0.5 shrink-0 hover:opacity-80"
                      style={{ color: selected ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
                    >
                      {selected ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5" />}
                    </button>

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold tracking-wider uppercase rush-subsurface"
                        >
                          <FolderClosed className="w-3 h-3" />
                          DECK
                        </span>
                        <span className="text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                          Entire deck
                        </span>
                      </div>

                      <h3 className="text-base font-bold leading-snug break-words">
                        {rec.deck.title}
                      </h3>

                      <div className="text-xs sm:text-sm flex flex-wrap gap-x-3 gap-y-1 tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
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

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--rush-border)' }}>
                    <button
                      type="button"
                      onClick={() => onRestoreDeck(rec.deck.id)}
                      className="rush-gloss-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold hover:opacity-90"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restore Deck</span>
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
                      <span>Delete Permanently</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Section: Deleted Individual Flashcards */}
      {cardRecords.length > 0 && (
        <section className="space-y-3" aria-label="Deleted Flashcards">
          <div className="flex items-center gap-2 px-1">
            <Layers className="w-4 h-4" style={{ color: 'var(--rush-primary)' }} />
            <h2 className="text-sm font-bold tracking-wide uppercase" style={{ color: 'var(--rush-on-muted)' }}>
              Deleted Flashcards ({cardRecords.length})
            </h2>
          </div>

          <div className="space-y-3">
            {cardRecords.map((rec) => {
              const selected = activeSelectedKeys.has(rec.selectionKey);
              const ts = formatTrashTimestampParts(rec.deletedAt);
              const snippet = rec.card.front.trim().replace(/\s+/g, ' ').slice(0, 140) || '(Empty card front)';
              return (
                <article
                  key={rec.selectionKey}
                  className="rush-card rounded-2xl p-4 space-y-3 transition-colors"
                  style={{
                    borderColor: selected ? 'var(--rush-border-strong)' : undefined,
                  }}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleKey(rec.selectionKey)}
                      aria-label={`Select flashcard from ${rec.deckTitle}`}
                      className="mt-0.5 shrink-0 hover:opacity-80"
                      style={{ color: selected ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
                    >
                      {selected ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5" />}
                    </button>

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold tracking-wider uppercase rush-subsurface"
                        >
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
                        <p className="text-xs sm:text-sm line-clamp-2 break-words" style={{ color: 'var(--rush-on-muted)' }}>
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

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--rush-border)' }}>
                    <button
                      type="button"
                      onClick={() => handleRestoreCardClick(rec.card.id)}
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
                      <span>Delete Permanently</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Section: Deleted Categories */}
      {categoryRecords.length > 0 && (
        <section className="space-y-3" aria-label="Deleted Categories">
          <div className="flex items-center gap-2 px-1">
            <FolderKanban className="w-4 h-4" style={{ color: 'var(--rush-primary)' }} />
            <h2 className="text-sm font-bold tracking-wide uppercase" style={{ color: 'var(--rush-on-muted)' }}>
              Deleted Categories ({categoryRecords.length})
            </h2>
          </div>

          <div className="space-y-3">
            {categoryRecords.map((rec) => {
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
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold tracking-wider uppercase rush-subsurface">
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

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--rush-border)' }}>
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
                      <span>Delete Permanently</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Single permanent delete confirmation modal */}
      {pendingSingleDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="rush-modal-surface rounded-2xl p-5 max-w-md w-full space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" style={{ color: '#fca5a5' }} />
              <div className="space-y-1">
                <h3 className="text-base font-bold">Delete permanently?</h3>
                <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
                  {pendingSingleDelete.type === 'DECK'
                    ? `Permanently delete "${pendingSingleDelete.deck.title}" and all ${pendingSingleDelete.totalCards} flashcards inside it? This action cannot be undone.`
                    : pendingSingleDelete.type === 'FLASHCARD'
                      ? `Permanently delete this flashcard from "${pendingSingleDelete.deckTitle}"? This action cannot be undone.`
                      : `Permanently delete category "${pendingSingleDelete.category.name}"? This action cannot be undone.`}
                </p>
              </div>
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

      {/* Bulk permanent delete confirmation modal */}
      {showDeleteSelectedModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="rush-modal-surface rounded-2xl p-5 max-w-md w-full space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" style={{ color: '#fca5a5' }} />
              <div className="space-y-1">
                <h3 className="text-base font-bold">Delete {selectedCount} selected items?</h3>
                <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
                  These deleted items and any flashcards inside selected decks will be permanently removed. This action cannot be undone.
                </p>
              </div>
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

      {/* Delete all confirmation modal */}
      {showDeleteAllModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="rush-modal-surface rounded-2xl p-5 max-w-md w-full space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" style={{ color: '#fca5a5' }} />
              <div className="space-y-1">
                <h3 className="text-base font-bold">Empty Trash permanently?</h3>
                <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
                  All {records.length} items currently in Trash will be permanently deleted. This action cannot be undone.
                </p>
              </div>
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
