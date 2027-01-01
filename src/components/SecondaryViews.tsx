import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Download,
  Folder,
  FolderInput,
  FolderPlus,
  Pin,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_TEXT_SCALE,
  MAX_TEXT_SCALE,
  MIN_TEXT_SCALE,
  RUSH_THEMES,
  TEXT_SCALE_PRESETS,
  clampTextScale,
} from '../data/themes';
import {
  normalizeCategoryLevel,
  type CategoryEntity,
  type CategoryLevel,
  type DeckEntity,
  type FsrsUserSettings,
  type RecallReviewOrder,
  type RushCollection,
  type RushThemeKey,
} from '../types/rush';
import {
  collectDescendantDeckIds,
  computeHierarchicalDeckStats,
} from '../utils/deckOrganizer';
import {
  reconcileCategorizationMetadata,
  type ManualCategorizationInput,
} from '../utils/hierarchyCategorizer';
import { createUuid } from '../utils/sha256';
import { triggerFileDownload } from '../utils/storage';
import {
  DEFAULT_RECALL_SCHEDULING_SETTINGS,
  sanitizeRecallSchedulingSettings,
} from '../utils/recallScheduler';
import { AdaptiveFitText } from './AdaptiveFitText';
import { DeckGridTile } from './DeckGridTile';
import {
  CategorizeDeckModal,
  CreateCategoryModal,
  DeleteDecksConfirmModal,
  EditDeckModal,
  MoveDecksModal,
} from './DeckModals';
import { RushBrandIcon } from './RushSurface';
import { StudyHeatmap } from './StudyHeatmap';

function ChangesZipDownloadBanner() {
  const [activeDownload, setActiveDownload] = useState<'patch' | 'android' | 'changes' | 'full' | null>(null);
  const [lastDone, setLastDone] = useState<'patch' | 'android' | 'changes' | 'full' | null>(null);
  const [message, setMessage] = useState<string>('');

  const handleDownload = async (kind: 'patch' | 'android' | 'changes' | 'full') => {
    const fileName =
      kind === 'patch'
        ? 'rush-connected-patch.zip'
        : kind === 'android'
          ? 'rush-android-project.zip'
          : kind === 'full'
            ? 'rush-full-repo.zip'
            : 'rush-changes-only.zip';
    setActiveDownload(kind);
    setMessage('');
    try {
      const res = await fetch(`/${fileName}`, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        throw new Error('Server did not return a valid ZIP archive.');
      }
      triggerFileDownload(bytes, fileName, 'application/zip');
      setLastDone(kind);
      const sizeLabel =
        bytes.byteLength >= 1024 * 1024
          ? `${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.round(bytes.byteLength / 1024)} KB`;
      setMessage(`Downloaded ${fileName} (${sizeLabel})`);
    } catch (err) {
      setMessage(
        err instanceof Error ? err.message : 'Unable to download ZIP archive.',
      );
    } finally {
      setActiveDownload(null);
    }
  };

  return (
    <div
      className="rounded-2xl p-4 rush-card flex flex-col md:flex-row md:items-center justify-between gap-3"
      style={{ backgroundColor: 'var(--rush-surface-2)' }}
    >
      <div className="min-w-0 space-y-0.5">
        <div className="text-sm font-semibold">Latest RUSH Update Package</div>
        <div className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
          {message || 'Changes Only ZIP (47 added/modified files + manifest listing 9 deleted legacy files, ~349 KB) includes Phases 1–5, Compose 1.7 FlowRow fix, scroll/frame-rate optimizations, nested Scaffold inset fix, and independent Study Timers (Flashcards 15s / MCQ 40s) with bundled pop sound & red expiration border.'}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 w-full md:w-auto md:shrink-0">
        <button
          type="button"
          onClick={() => handleDownload('changes')}
          disabled={activeDownload !== null}
          data-testid="download-changes-zip-button"
          className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-center whitespace-normal sm:whitespace-nowrap transition-opacity hover:opacity-90 disabled:opacity-60"
          style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
        >
          {lastDone === 'changes' ? <Check className="w-4 h-4 shrink-0" /> : <Download className="w-4 h-4 shrink-0" />}
          <span>{activeDownload === 'changes' ? 'Preparing...' : 'Changes Only (47 files)'}</span>
        </button>
        <button
          type="button"
          onClick={() => handleDownload('patch')}
          disabled={activeDownload !== null}
          data-testid="download-connected-patch-zip-button"
          className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium text-center whitespace-normal sm:whitespace-nowrap transition-opacity hover:opacity-85 disabled:opacity-60 border"
          style={{
            backgroundColor: 'var(--rush-surface)',
            borderColor: 'var(--rush-border)',
            color: 'var(--rush-on-surface)',
          }}
        >
          {lastDone === 'patch' ? <Check className="w-4 h-4 shrink-0" /> : <Download className="w-4 h-4 shrink-0" />}
          <span>{activeDownload === 'patch' ? 'Preparing...' : 'Connected Patch (74 files)'}</span>
        </button>
        <button
          type="button"
          onClick={() => handleDownload('android')}
          disabled={activeDownload !== null}
          data-testid="download-android-project-zip-button"
          className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium text-center whitespace-normal sm:whitespace-nowrap transition-opacity hover:opacity-85 disabled:opacity-60 border"
          style={{
            backgroundColor: 'var(--rush-surface)',
            borderColor: 'var(--rush-border)',
            color: 'var(--rush-on-surface)',
          }}
        >
          {lastDone === 'android' ? <Check className="w-4 h-4 shrink-0" /> : <Download className="w-4 h-4 shrink-0" />}
          <span>{activeDownload === 'android' ? 'Preparing...' : 'Android + Workflow ZIP'}</span>
        </button>
        <button
          type="button"
          onClick={() => handleDownload('full')}
          disabled={activeDownload !== null}
          data-testid="download-full-repo-zip-button"
          className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium text-center whitespace-normal sm:whitespace-nowrap transition-opacity hover:opacity-85 disabled:opacity-60 border"
          style={{
            backgroundColor: 'var(--rush-surface)',
            borderColor: 'var(--rush-border)',
            color: 'var(--rush-on-surface)',
          }}
        >
          {lastDone === 'full' ? <Check className="w-4 h-4 shrink-0" /> : <Download className="w-4 h-4 shrink-0" />}
          <span>{activeDownload === 'full' ? 'Preparing...' : 'Full Repo + Workflow ZIP'}</span>
        </button>
      </div>
    </div>
  );
}

export function HomeView({
  collection,
  onOpenDeck,
  onOpenDeckNotes,
  onCreateDeck,
  onExportDeck,
  onToggleFavoriteDeck,
  onTogglePinDeck,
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
  onNavigate,
}: {
  collection: RushCollection;
  onOpenDeck: (deckId: string) => void;
  onOpenDeckNotes: (deckId: string) => void;
  onCreateDeck: () => void;
  onExportDeck: (deckId: string) => void;
  onToggleFavoriteDeck: (deckId: string) => void;
  onTogglePinDeck?: (deckId: string) => void;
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
  onNavigate: (dest: 'statistics' | 'export' | 'import' | 'search' | 'categories' | 'settings') => void;
}) {
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [editingDeck, setEditingDeck] = useState<DeckEntity | null>(null);
  const [categorizingDeck, setCategorizingDeck] = useState<DeckEntity | null>(null);
  const [movingIds, setMovingIds] = useState<string[] | null>(null);
  const [deletingIds, setDeletingIds] = useState<string[] | null>(null);

  const activeDecks = useMemo(
    () =>
      collection.decks
        .filter((d) => !d.deletedAt && !d.isArchived)
        .sort(
          (a, b) =>
            Number(b.isPinned) - Number(a.isPinned) ||
            Number(b.isFavorite) - Number(a.isFavorite) ||
            b.updatedAt - a.updatedAt,
        ),
    [collection.decks],
  );
  const topLevelDecks = useMemo(
    () => activeDecks.filter((d) => !d.parentDeckId),
    [activeDecks],
  );
  const activeDeckIds = useMemo(() => new Set(activeDecks.map((d) => d.id)), [activeDecks]);
  const activeCards = useMemo(
    () => collection.cards.filter((c) => !c.deletedAt && activeDeckIds.has(c.deckId)),
    [collection.cards, activeDeckIds],
  );
  const activeNotes = useMemo(
    () => collection.deckNotes.filter((n) => !n.deletedAt && activeDeckIds.has(n.deckId)),
    [collection.deckNotes, activeDeckIds],
  );
  const heatmapHistory = useMemo(
    () =>
      collection.reviewHistory.filter(
        (h) => !h.deletedAt && (!h.reviewType || h.reviewType === 'SCHEDULED') && activeDeckIds.has(h.deckId),
      ),
    [collection.reviewHistory, activeDeckIds],
  );

  const statsMap = useMemo(
    () => computeHierarchicalDeckStats(activeDecks, activeCards, collection.categories),
    [activeDecks, activeCards, collection.categories],
  );

  const noteCountByRootDeck = useMemo(() => {
    const map = new Map<string, number>();
    for (const root of topLevelDecks) {
      const scope = new Set(collectDescendantDeckIds(root.id, activeDecks));
      map.set(root.id, activeNotes.filter((n) => scope.has(n.deckId)).length);
    }
    return map;
  }, [topLevelDecks, activeDecks, activeNotes]);

  const toggleSelectId = (id: string) => {
    setIsSelectionMode(true);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const exitSelectionMode = () => {
    setIsSelectionMode(false);
    setSelectedIds(new Set());
  };

  const favoriteDecks = useMemo(
    () =>
      activeDecks
        .filter((d) => d.isFavorite)
        .sort((a, b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)) || a.title.localeCompare(b.title)),
    [activeDecks],
  );

  return (
    <div className="px-4 py-4 sm:px-6 sm:py-5 max-w-5xl mx-auto space-y-4 pb-24">
      {/* 1. Study Activity Heatmap (tap title to open Stats, matching Android HomeScreen) */}
      <StudyHeatmap
        reviewHistory={heatmapHistory}
        totalCardsInCollection={activeCards.length}
        onTitleClick={() => onNavigate('statistics')}
      />

      {/* 2. Favorites horizontal strip (only shown when favorites exist, matching Android HomeScreen) */}
      {favoriteDecks.length > 0 && (
        <section className="rounded-[18px] p-3.5 rush-card space-y-2.5">
          <div className="flex items-center gap-1.5">
            <Star className="w-4 h-4 fill-current" style={{ color: 'var(--rush-primary)' }} />
            <h2 className="text-sm font-bold tracking-tight">Favorites</h2>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {favoriteDecks.map((fav) => {
              const stat = statsMap.get(fav.id);
              const suffix =
                fav.isMainDeck || (stat?.subdeckCount ?? 0) > 0
                  ? `${stat?.subdeckCount ?? 0} subdecks`
                  : `${stat?.totalCards ?? 0} cards`;
              return (
                <button
                  key={fav.id}
                  type="button"
                  onClick={() => onOpenDeck(fav.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 rush-gloss-btn hover:opacity-90 transition-opacity"
                >
                  {fav.isMainDeck ? (
                    <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--rush-primary)' }} />
                  ) : (
                    <Star className="w-3.5 h-3.5 shrink-0 fill-current" style={{ color: 'var(--rush-primary)' }} />
                  )}
                  <span>
                    {fav.title} ({suffix})
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Android 3-Button Action Row: Import | Create | Export */}
      <div data-testid="home-action-grid" className="grid grid-cols-3 gap-2.5 items-stretch">
        <button
          type="button"
          data-testid="home-import-btn"
          onClick={() => onNavigate('import')}
          className="h-full min-h-[2.75rem] inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[14px] font-semibold transition-opacity hover:opacity-90 min-w-0"
          style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
        >
          <Download className="w-4 h-4 shrink-0" />
          <div className="min-w-0">
            <AdaptiveFitText text="Import" maxFontSize={13.5} minFontSize={10.5} maxLines={1} allowEllipsis={false} className="font-semibold text-center" />
          </div>
        </button>

        <button
          type="button"
          onClick={onCreateDeck}
          data-testid="home-create-deck-btn"
          className="h-full min-h-[2.75rem] inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[14px] font-semibold transition-opacity hover:opacity-90 rush-gloss-btn min-w-0"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <div className="min-w-0">
            <AdaptiveFitText text="Create" maxFontSize={13.5} minFontSize={10.5} maxLines={1} allowEllipsis={false} className="font-semibold text-center" />
          </div>
        </button>

        <button
          type="button"
          data-testid="home-export-btn"
          onClick={() => onNavigate('export')}
          className="h-full min-h-[2.75rem] inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[14px] font-semibold border transition-opacity hover:opacity-85 min-w-0"
          style={{
            borderColor: 'var(--rush-border-strong)',
            color: 'var(--rush-on-bg)',
            backgroundColor: 'transparent',
          }}
        >
          <Upload className="w-4 h-4 shrink-0" />
          <div className="min-w-0">
            <AdaptiveFitText text="Export" maxFontSize={13.5} minFontSize={10.5} maxLines={1} allowEllipsis={false} className="font-semibold text-center" />
          </div>
        </button>
      </div>

      {/* Multi-selection action bar */}
      {isSelectionMode && (
        <div className="rounded-[18px] px-4 py-2.5 rush-card flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs sm:text-sm font-semibold tabular-nums">
            {selectedIds.size} deck{selectedIds.size === 1 ? '' : 's'} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => setMovingIds(Array.from(selectedIds))}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 rush-gloss-btn"
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span>Move</span>
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => setDeletingIds(Array.from(selectedIds))}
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

      {/* 4. Decks Section — exact 2-column glossy grid matching Android phone */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold tracking-tight">Decks</h2>
          {topLevelDecks.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (isSelectionMode) exitSelectionMode();
                else setIsSelectionMode(true);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-opacity hover:opacity-85"
              style={{
                color: isSelectionMode ? 'var(--rush-primary)' : 'var(--rush-on-muted)',
              }}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>{isSelectionMode ? 'Done' : 'Select'}</span>
            </button>
          )}
        </div>

        {topLevelDecks.length === 0 ? (
          <div className="rounded-[18px] p-8 text-center rush-card space-y-3">
            <p className="text-sm font-semibold">No decks yet</p>
            <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
              Create your first deck or import a .rush / .apkg archive.
            </p>
            <button
              type="button"
              onClick={onCreateDeck}
              className="px-4 py-2 rounded-xl text-sm font-semibold"
              style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
            >
              Create Deck
            </button>
          </div>
        ) : (
          <div
            data-testid="home-decks-grid"
            className="grid grid-cols-2 gap-3"
          >
            {topLevelDecks.map((deck) => {
              const item = statsMap.get(deck.id);
              if (!item) return null;
              return (
                <DeckGridTile
                  key={deck.id}
                  item={item}
                  noteCount={noteCountByRootDeck.get(deck.id) ?? 0}
                  categorizationRecord={collection.categorizationMetadata?.records[deck.id] ?? null}
                  onOpenDeck={() => onOpenDeck(deck.id)}
                  onOpenNotes={() => onOpenDeckNotes(deck.id)}
                  onToggleFavorite={() => onToggleFavoriteDeck(deck.id)}
                  onTogglePin={onTogglePinDeck ? () => onTogglePinDeck(deck.id) : undefined}
                  onEditDeck={() => setEditingDeck(deck)}
                  onCategorizeDeck={() => setCategorizingDeck(deck)}
                  onMoveDeck={() => setMovingIds([deck.id])}
                  onExportDeck={() => onExportDeck(deck.id)}
                  onDeleteDeck={() => setDeletingIds([deck.id])}
                  isSelectionMode={isSelectionMode}
                  isSelected={selectedIds.has(deck.id)}
                  onToggleSelect={() => toggleSelectId(deck.id)}
                />
              );
            })}
          </div>
        )}
      </section>

      {editingDeck && (
        <EditDeckModal
          deck={editingDeck}
          onClose={() => setEditingDeck(null)}
          onSave={(title, desc) => onEditDeck(editingDeck.id, title, desc)}
        />
      )}

      {categorizingDeck && (
        <CategorizeDeckModal
          deck={categorizingDeck}
          allDecks={collection.decks}
          categories={collection.categories}
          categorizationRecord={
            collection.categorizationMetadata?.records[categorizingDeck.id] ?? null
          }
          allCategorizationRecords={collection.categorizationMetadata?.records}
          onCreateCategory={onCreateCategoryQuick}
          onApply={(assignment, manualHierarchy, parentMove) =>
            onCategorizeDeck(categorizingDeck.id, assignment, manualHierarchy, parentMove)
          }
          onConfirmAuto={
            onConfirmDeckHierarchy
              ? () => onConfirmDeckHierarchy(categorizingDeck.id)
              : undefined
          }
          onResetAuto={
            onResetDeckHierarchy ? () => onResetDeckHierarchy(categorizingDeck.id) : undefined
          }
          onUncategorize={
            onUncategorizeDeck ? () => onUncategorizeDeck(categorizingDeck.id) : undefined
          }
          onSetNormal={
            onSetDeckAsNormal ? () => onSetDeckAsNormal(categorizingDeck.id) : undefined
          }
          onCreateCategoryForDeck={
            onCreateCategoryForDeck
              ? (name) => onCreateCategoryForDeck(categorizingDeck.id, name)
              : undefined
          }
          onDeleteCategory={onDeleteCategory}
          onClose={() => setCategorizingDeck(null)}
        />
      )}

      {movingIds && (
        <MoveDecksModal
          movingDeckIds={movingIds}
          allDecks={collection.decks}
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
              : `Remove ${deletingIds.length} selected decks?`
          }
          onConfirm={() => {
            onDeleteDecks(deletingIds);
            exitSelectionMode();
          }}
          onClose={() => setDeletingIds(null)}
        />
      )}
    </div>
  );
}

const LEVEL_BADGE_LABEL: Record<CategoryLevel, string> = {
  PROGRAM: 'Program',
  COURSE: 'Course',
  TOPIC: 'Topic',
  GENERAL: 'General',
};

type PrimaryCategorySection = 'PROGRAM' | 'COURSE' | 'TOPIC';

const CATEGORIES_PAGE_SIZE = 40;

export function CategoriesView({
  collection,
  onAddCategory,
  onDeleteCategory,
  onDeleteCategoriesBatch,
  canRestoreCategories = false,
  onRestoreCategories,
  onTogglePinCategory,
  onOpenDeck,
  onOpenDeckNotes,
  onToggleFavoriteDeck,
  onTogglePinDeck,
}: {
  collection: RushCollection;
  onAddCategory: (cat: CategoryEntity) => void;
  onDeleteCategory: (id: string) => void;
  onDeleteCategoriesBatch?: (ids: readonly string[]) => void;
  canRestoreCategories?: boolean;
  onRestoreCategories?: () => void;
  onTogglePinCategory?: (id: string) => void;
  onOpenDeck: (deckId: string) => void;
  onOpenDeckNotes: (deckId: string) => void;
  onToggleFavoriteDeck: (deckId: string) => void;
  onTogglePinDeck?: (deckId: string) => void;
}) {
  const [activeSection, setActiveSection] = useState<PrimaryCategorySection>('PROGRAM');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [showCreateCategory, setShowCreateCategory] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CategoryEntity | null>(null);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchDeleteIds, setBatchDeleteIds] = useState<string[] | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(CATEGORIES_PAGE_SIZE);

  const hierarchyMetadata = useMemo(
    () => collection.categorizationMetadata ?? reconcileCategorizationMetadata(collection),
    [collection],
  );

  const active = useMemo(
    () =>
      collection.categories
        .filter((c) => !c.deletedAt)
        .sort(
          (a, b) =>
            Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)) ||
            a.sortOrder - b.sortOrder ||
            a.name.localeCompare(b.name),
        ),
    [collection.categories],
  );
  const categoriesById = useMemo(() => new Map(active.map((c) => [c.id, c])), [active]);
  const activeDecks = useMemo(
    () =>
      collection.decks
        .filter((d) => !d.deletedAt && !d.isArchived)
        .sort(
          (a, b) =>
            Number(b.isPinned) - Number(a.isPinned) ||
            Number(b.isFavorite) - Number(a.isFavorite) ||
            b.updatedAt - a.updatedAt,
        ),
    [collection.decks],
  );
  const activeDeckIds = useMemo(
    () => new Set(activeDecks.map((d) => d.id)),
    [activeDecks],
  );
  const activeCards = useMemo(
    () => collection.cards.filter((c) => !c.deletedAt && activeDeckIds.has(c.deckId)),
    [collection.cards, activeDeckIds],
  );
  const activeNotes = useMemo(
    () => collection.deckNotes.filter((n) => !n.deletedAt && activeDeckIds.has(n.deckId)),
    [collection.deckNotes, activeDeckIds],
  );

  const statsMap = useMemo(
    () => computeHierarchicalDeckStats(activeDecks, activeCards, active),
    [activeDecks, activeCards, active],
  );

  const sectionCounts = useMemo(() => {
    let programs = 0;
    let courses = 0;
    let topics = 0;
    for (const c of active) {
      const lvl = normalizeCategoryLevel(c.level);
      if (lvl === 'PROGRAM') programs++;
      else if (lvl === 'COURSE') courses++;
      else topics++; // TOPIC + legacy GENERAL preserved safely in Topics section
    }
    return { PROGRAM: programs, COURSE: courses, TOPIC: topics };
  }, [active]);

  const sectionCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return active.filter((cat) => {
      const lvl = normalizeCategoryLevel(cat.level);
      const inSection =
        activeSection === 'PROGRAM'
          ? lvl === 'PROGRAM'
          : activeSection === 'COURSE'
            ? lvl === 'COURSE'
            : lvl === 'TOPIC' || lvl === 'GENERAL';
      if (!inSection) return false;
      if (!q) return true;
      const parentName = cat.parentCategoryId
        ? categoriesById.get(cat.parentCategoryId)?.name.toLowerCase() ?? ''
        : '';
      return cat.name.toLowerCase().includes(q) || parentName.includes(q);
    });
  }, [active, activeSection, searchQuery, categoriesById]);

  const groupedTopics = useMemo(() => {
    if (activeSection !== 'TOPIC') return [];
    const groups = new Map<
      string,
      { courseId: string | null; courseName: string; isPinned: boolean; topics: CategoryEntity[] }
    >();
    const UNASSIGNED_KEY = '__unassigned__';

    for (const topic of sectionCategories) {
      const parent = topic.parentCategoryId ? categoriesById.get(topic.parentCategoryId) : undefined;
      const parentIsCourse = parent && normalizeCategoryLevel(parent.level) === 'COURSE';
      const key = parentIsCourse ? parent.id : UNASSIGNED_KEY;
      let group = groups.get(key);
      if (!group) {
        group = {
          courseId: parentIsCourse ? parent.id : null,
          courseName: parentIsCourse ? parent.name : 'General / Unassigned',
          isPinned: parentIsCourse ? Boolean(parent.isPinned) : false,
          topics: [],
        };
        groups.set(key, group);
      }
      group.topics.push(topic);
    }

    return Array.from(groups.values()).sort((a, b) => {
      if (a.courseId === null && b.courseId !== null) return 1;
      if (b.courseId === null && a.courseId !== null) return -1;
      return (
        Number(b.isPinned) - Number(a.isPinned) ||
        a.courseName.localeCompare(b.courseName)
      );
    });
  }, [activeSection, sectionCategories, categoriesById]);

  const selectedCategory = useMemo(
    () => active.find((c) => c.id === selectedCategoryId) ?? null,
    [active, selectedCategoryId],
  );

  const decksInSelectedCategory = useMemo(() => {
    if (!selectedCategory) return [];
    return activeDecks.filter(
      (d) =>
        d.categoryId === selectedCategory.id ||
        d.programCategoryId === selectedCategory.id ||
        d.courseCategoryId === selectedCategory.id ||
        d.topicCategoryId === selectedCategory.id,
    );
  }, [selectedCategory, activeDecks]);

  const handleCreateCategory = (
    cleanName: string,
    resolvedLevel: CategoryLevel,
    resolvedParentId: string | null,
  ): CategoryEntity => {
    const now = Date.now();
    const cat: CategoryEntity = {
      id: createUuid(),
      name: cleanName,
      parentCategoryId: resolvedLevel === 'PROGRAM' ? null : resolvedParentId,
      level: resolvedLevel,
      description: '',
      colorHex:
        resolvedLevel === 'PROGRAM'
          ? '#818cf8'
          : resolvedLevel === 'COURSE'
            ? '#34d399'
            : '#38bdf8',
      sortOrder: active.length,
      isPinned: false,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    onAddCategory(cat);
    if (resolvedLevel === 'PROGRAM' || resolvedLevel === 'COURSE' || resolvedLevel === 'TOPIC') {
      setActiveSection(resolvedLevel);
    }
    return cat;
  };

  const exitSelectionMode = () => {
    setIsSelectionMode(false);
    setSelectedIds(new Set());
  };

  const toggleSelectCategory = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const visibleSectionIds = useMemo(
    () => sectionCategories.map((c) => c.id),
    [sectionCategories],
  );
  const allInSectionSelected =
    visibleSectionIds.length > 0 && visibleSectionIds.every((id) => selectedIds.has(id));

  const handleToggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allInSectionSelected) {
        for (const id of visibleSectionIds) next.delete(id);
      } else {
        for (const id of visibleSectionIds) next.add(id);
      }
      return next;
    });
  };

  // Precompute deck & card counts per category in O(D + C) instead of O(Categories * (D + C))
  const deckCountByCategoryId = useMemo(() => {
    const map = new Map<string, number>();
    const bump = (id: string | null | undefined, seen: Set<string>) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      map.set(id, (map.get(id) ?? 0) + 1);
    };
    for (const d of activeDecks) {
      const seen = new Set<string>();
      bump(d.categoryId, seen);
      bump(d.programCategoryId, seen);
      bump(d.courseCategoryId, seen);
      bump(d.topicCategoryId, seen);
    }
    return map;
  }, [activeDecks]);

  const cardCountByCategoryId = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of activeCards) {
      if (!c.categoryId) continue;
      map.set(c.categoryId, (map.get(c.categoryId) ?? 0) + 1);
    }
    return map;
  }, [activeCards]);

  const renderCategoryRow = (cat: CategoryEntity) => {
    const catLevel = normalizeCategoryLevel(cat.level);
    const parent = cat.parentCategoryId ? categoriesById.get(cat.parentCategoryId) : undefined;
    const deckCount = deckCountByCategoryId.get(cat.id) ?? 0;
    const cardCount = cardCountByCategoryId.get(cat.id) ?? 0;
    const isInspected = !isSelectionMode && selectedCategoryId === cat.id;
    const isChecked = isSelectionMode && selectedIds.has(cat.id);
    const isPinned = Boolean(cat.isPinned);

    return (
      <div
        key={cat.id}
        data-testid={`category-row-${cat.id}`}
        data-selected={isChecked ? 'true' : 'false'}
        className="rounded-2xl p-4 rush-card flex items-center gap-3 transition-colors border"
        style={{
          borderColor: isChecked
            ? 'var(--rush-primary)'
            : isInspected
              ? 'var(--rush-primary)'
              : 'var(--rush-border)',
          backgroundColor: isChecked
            ? 'color-mix(in srgb, var(--rush-primary-container) 35%, var(--rush-surface))'
            : undefined,
        }}
      >
        {isSelectionMode && (
          <button
            type="button"
            role="checkbox"
            aria-checked={isChecked}
            onClick={() => toggleSelectCategory(cat.id)}
            aria-label={`Select ${cat.name}`}
            data-testid={`category-checkbox-${cat.id}`}
            className="w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            style={{
              borderColor: isChecked ? 'var(--rush-primary)' : 'var(--rush-border-strong)',
              backgroundColor: isChecked ? 'var(--rush-primary)' : 'rgba(255,255,255,0.04)',
              color: isChecked ? 'var(--rush-on-primary)' : 'transparent',
            }}
          >
            {isChecked && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            if (isSelectionMode) {
              toggleSelectCategory(cat.id);
            } else {
              setSelectedCategoryId(isInspected ? null : cat.id);
            }
          }}
          className="min-w-0 flex-1 text-left"
        >
          <div className="flex items-center gap-2">
            <span
              className="px-2 py-0.5 rounded-md text-[0.625rem] font-bold uppercase tracking-wide shrink-0"
              style={{
                backgroundColor: 'var(--rush-primary-container)',
                color: 'var(--rush-on-primary-container)',
              }}
            >
              {LEVEL_BADGE_LABEL[catLevel]}
            </span>
            {isPinned && (
              <Pin
                className="w-3.5 h-3.5 shrink-0"
                fill="currentColor"
                style={{ color: 'var(--rush-primary)' }}
                aria-label="Pinned"
              />
            )}
            <span className="text-sm font-semibold truncate">{cat.name}</span>
          </div>
          <div className="text-xs tabular-nums mt-1" style={{ color: 'var(--rush-on-muted)' }}>
            {parent ? `${parent.name} › ${cat.name} · ` : ''}
            {deckCount} deck{deckCount === 1 ? '' : 's'}
            {cardCount > 0 ? ` · ${cardCount} card${cardCount === 1 ? '' : 's'}` : ''}
          </div>
        </button>

        {!isSelectionMode && onTogglePinCategory && (
          <button
            type="button"
            data-testid={`category-pin-${cat.id}`}
            onClick={() => onTogglePinCategory(cat.id)}
            aria-label={isPinned ? `Unpin ${cat.name}` : `Pin ${cat.name}`}
            title={isPinned ? 'Unpin category' : 'Pin category to top'}
            className="p-2 rounded-lg hover:opacity-80"
          >
            <Pin
              className="w-4 h-4"
              fill={isPinned ? 'currentColor' : 'none'}
              style={{ color: isPinned ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
            />
          </button>
        )}

        {!isSelectionMode && (
          <button
            type="button"
            data-testid={`category-delete-${cat.id}`}
            onClick={() => setDeleteTarget(cat)}
            aria-label={`Delete ${cat.name}`}
            className="p-2 rounded-lg text-red-500 hover:bg-red-500/10"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="px-4 sm:px-6 py-6 max-w-5xl mx-auto space-y-5 pb-24">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Categories</h1>
          <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
            Browse Programs, Courses, and Topics. Hierarchy levels are assigned automatically from parent-child relationships.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {onRestoreCategories && (
            <button
              type="button"
              data-testid="categories-restore-btn"
              disabled={!canRestoreCategories}
              onClick={onRestoreCategories}
              aria-label="Restore deleted categories"
              title={
                canRestoreCategories
                  ? 'Restore recently deleted categories'
                  : 'No deleted categories to restore'
              }
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 sm:px-3.5 rounded-xl text-xs sm:text-sm font-semibold border transition-opacity hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed rush-gloss-btn"
              style={{ borderColor: 'var(--rush-border)' }}
            >
              <Undo2 className="w-4 h-4 shrink-0" />
              <span>Restore</span>
            </button>
          )}

          {active.length > 0 && (
            <button
              type="button"
              data-testid="categories-select-mode-btn"
              onClick={() => {
                if (isSelectionMode) exitSelectionMode();
                else {
                  setSelectedCategoryId(null);
                  setIsSelectionMode(true);
                }
              }}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 sm:px-3.5 rounded-xl text-xs sm:text-sm font-semibold border transition-opacity hover:opacity-85"
              style={{
                borderColor: isSelectionMode ? 'var(--rush-primary)' : 'var(--rush-border)',
                backgroundColor: isSelectionMode ? 'var(--rush-primary-container)' : 'transparent',
                color: isSelectionMode ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
              }}
            >
              <CheckSquare className="w-4 h-4 shrink-0" />
              <span>{isSelectionMode ? 'Done' : 'Select'}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="categories-create-btn"
            onClick={() => setShowCreateCategory(true)}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-semibold hover:opacity-90 transition-opacity"
            style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
          >
            <FolderPlus className="w-4 h-4 shrink-0" />
            <span>Create Category</span>
          </button>
        </div>
      </div>

      {/* Multi-select action bar */}
      {isSelectionMode && (
        <div
          data-testid="categories-selection-bar"
          className="rounded-2xl px-4 py-3 rush-card border flex flex-wrap items-center justify-between gap-2.5"
          style={{ borderColor: 'var(--rush-primary)' }}
        >
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-semibold tabular-nums" data-testid="categories-selected-count">
              {selectedIds.size} selected
            </span>
            <button
              type="button"
              data-testid="categories-select-all-btn"
              disabled={visibleSectionIds.length === 0}
              onClick={handleToggleSelectAll}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border hover:opacity-85 disabled:opacity-40"
              style={{
                borderColor: 'var(--rush-border)',
                backgroundColor: 'var(--rush-surface-2)',
              }}
            >
              {allInSectionSelected ? 'Deselect All' : `Select All (${visibleSectionIds.length})`}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="categories-cancel-select-btn"
              onClick={exitSelectionMode}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold hover:opacity-80"
              style={{ backgroundColor: 'var(--rush-surface-2)' }}
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="categories-batch-delete-btn"
              disabled={selectedIds.size === 0}
              onClick={() => setBatchDeleteIds(Array.from(selectedIds))}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-40 inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete ({selectedIds.size})</span>
            </button>
          </div>
        </div>
      )}

      {/* Primary 3-Section Tabs: Programs (default), Courses, Topics + Search-Only Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          className="inline-flex items-center gap-1.5 p-1 rounded-2xl border"
          style={{ backgroundColor: 'var(--rush-surface)', borderColor: 'var(--rush-border)' }}
          role="tablist"
          aria-label="Category sections"
        >
          {(
            [
              { id: 'PROGRAM', label: 'Programs', count: sectionCounts.PROGRAM },
              { id: 'COURSE', label: 'Courses', count: sectionCounts.COURSE },
              { id: 'TOPIC', label: 'Topics', count: sectionCounts.TOPIC },
            ] as const
          ).map((tab) => {
            const selected = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`categories-tab-${tab.id.toLowerCase()}`}
                onClick={() => {
                  setActiveSection(tab.id);
                  setSelectedCategoryId(null);
                  setVisibleLimit(CATEGORIES_PAGE_SIZE);
                }}
                className="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors inline-flex items-center gap-1.5"
                style={{
                  backgroundColor: selected ? 'var(--rush-primary)' : 'transparent',
                  color: selected ? 'var(--rush-on-primary)' : 'var(--rush-on-surface)',
                }}
              >
                <span>{tab.label}</span>
                <span className="text-[0.6875rem] tabular-nums opacity-80">({tab.count})</span>
              </button>
            );
          })}
        </div>

        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setVisibleLimit(CATEGORIES_PAGE_SIZE);
          }}
          placeholder={`Search ${activeSection.toLowerCase()}s...`}
          aria-label="Filter categories"
          className="px-3 py-2 rounded-xl border bg-transparent text-xs outline-none min-w-[190px]"
          style={{ borderColor: 'var(--rush-border)' }}
        />
      </div>

      {/* Active Section List */}
      {activeSection === 'TOPIC' ? (
        groupedTopics.length === 0 ? (
          <div className="rounded-2xl p-8 text-center rush-card text-sm" style={{ color: 'var(--rush-on-muted)' }}>
            No topics found yet. Create a topic above or import decks to detect topics automatically.
          </div>
        ) : (
          <div className="space-y-4" data-testid="categories-topics-grouped">
            {groupedTopics.slice(0, visibleLimit).map((group) => (
              <div key={group.courseId ?? 'unassigned'} className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-1.5">
                    {group.isPinned && (
                      <Pin
                        className="w-3 h-3"
                        fill="currentColor"
                        style={{ color: 'var(--rush-primary)' }}
                      />
                    )}
                    <h2 className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--rush-on-muted)' }}>
                      {group.courseName}
                    </h2>
                  </div>
                  <span className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                    {group.topics.length} topic{group.topics.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="space-y-2">{group.topics.map(renderCategoryRow)}</div>
              </div>
            ))}
            {groupedTopics.length > visibleLimit && (
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + CATEGORIES_PAGE_SIZE)}
                className="w-full py-2.5 px-4 rounded-xl border text-xs font-semibold hover:opacity-85 tabular-nums"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                  color: 'var(--rush-primary)',
                }}
              >
                Show more topic groups ({groupedTopics.length - visibleLimit} remaining)
              </button>
            )}
          </div>
        )
      ) : sectionCategories.length === 0 ? (
        <div className="rounded-2xl p-8 text-center rush-card text-sm" style={{ color: 'var(--rush-on-muted)' }}>
          No {activeSection === 'PROGRAM' ? 'programs' : 'courses'} found yet. Add one above or import decks to detect them automatically.
        </div>
      ) : (
        <div className="space-y-2.5" data-testid={`categories-list-${activeSection.toLowerCase()}`}>
          {sectionCategories.slice(0, visibleLimit).map(renderCategoryRow)}
          {sectionCategories.length > visibleLimit && (
            <button
              type="button"
              onClick={() => setVisibleLimit((n) => n + CATEGORIES_PAGE_SIZE)}
              className="w-full py-2.5 px-4 rounded-xl border text-xs font-semibold hover:opacity-85 tabular-nums"
              style={{
                borderColor: 'var(--rush-border)',
                backgroundColor: 'var(--rush-surface-2)',
                color: 'var(--rush-primary)',
              }}
            >
              Show more ({sectionCategories.length - visibleLimit} remaining)
            </button>
          )}
        </div>
      )}

      {/* Decks associated with selected category */}
      {selectedCategory && !isSelectionMode && (
        <section className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">
              Decks in {selectedCategory.name} ({decksInSelectedCategory.length})
            </h2>
            <button
              type="button"
              onClick={() => setSelectedCategoryId(null)}
              className="p-1.5 rounded-lg hover:opacity-80"
              aria-label="Clear selected category"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {decksInSelectedCategory.length === 0 ? (
            <div className="rounded-2xl p-6 text-center rush-card text-xs" style={{ color: 'var(--rush-on-muted)' }}>
              No decks assigned to this category yet.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              {decksInSelectedCategory.map((d) => {
                const item = statsMap.get(d.id);
                if (!item) return null;
                const notesCount = activeNotes.filter((n) => n.deckId === d.id).length;
                return (
                  <DeckGridTile
                    key={d.id}
                    item={item}
                    noteCount={notesCount}
                    categorizationRecord={hierarchyMetadata.records[d.id] ?? null}
                    onOpenDeck={() => onOpenDeck(d.id)}
                    onOpenNotes={() => onOpenDeckNotes(d.id)}
                    onToggleFavorite={() => onToggleFavoriteDeck(d.id)}
                    onTogglePin={onTogglePinDeck ? () => onTogglePinDeck(d.id) : undefined}
                  />
                );
              })}
            </div>
          )}
        </section>
      )}
      {showCreateCategory && (
        <CreateCategoryModal
          categories={collection.categories}
          onCreate={handleCreateCategory}
          onClose={() => setShowCreateCategory(false)}
        />
      )}
      {deleteTarget && (() => {
        const affectedDecks = deckCountByCategoryId.get(deleteTarget.id) ?? 0;
        const childCount = active.filter((c) => c.parentCategoryId === deleteTarget.id).length;
        const parentLabel = deleteTarget.parentCategoryId
          ? categoriesById.get(deleteTarget.parentCategoryId)?.name ?? 'top-level'
          : 'top-level';
        return (
          <div
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            data-testid="categories-delete-confirm-modal"
          >
            <div className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card">
              <div className="flex items-center gap-2.5 text-rose-500">
                <Trash2 className="w-5 h-5 shrink-0" />
                <h2 className="text-lg font-bold" style={{ color: 'var(--rush-on-surface)' }}>
                  Delete Category?
                </h2>
              </div>
              <div className="space-y-2 text-sm">
                <p className="font-semibold">Delete &ldquo;{deleteTarget.name}&rdquo;?</p>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
                  {affectedDecks} associated deck{affectedDecks === 1 ? '' : 's'} will be kept with
                  all flashcards and review history intact.
                </p>
                {childCount > 0 && (
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
                    {childCount} child categor{childCount === 1 ? 'y' : 'ies'} will NOT be deleted —
                    they will be moved up to {parentLabel}.
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 rounded-xl text-sm font-medium"
                  style={{ backgroundColor: 'var(--rush-surface-2)' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="categories-delete-confirm-btn"
                  onClick={() => {
                    const targetId = deleteTarget.id;
                    if (selectedCategoryId === targetId) setSelectedCategoryId(null);
                    setDeleteTarget(null);
                    onDeleteCategory(targetId);
                  }}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-rose-600 text-white hover:bg-rose-700"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {batchDeleteIds && batchDeleteIds.length > 0 && (() => {
        const batchSet = new Set(batchDeleteIds);
        const affectedDecks = activeDecks.filter(
          (d) =>
            (d.categoryId != null && batchSet.has(d.categoryId)) ||
            (d.programCategoryId != null && batchSet.has(d.programCategoryId)) ||
            (d.courseCategoryId != null && batchSet.has(d.courseCategoryId)) ||
            (d.topicCategoryId != null && batchSet.has(d.topicCategoryId)),
        ).length;
        const survivingChildren = active.filter(
          (c) => !batchSet.has(c.id) && c.parentCategoryId != null && batchSet.has(c.parentCategoryId),
        ).length;
        return (
          <div
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            data-testid="categories-batch-delete-confirm-modal"
          >
            <div className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card">
              <div className="flex items-center gap-2.5 text-rose-500">
                <Trash2 className="w-5 h-5 shrink-0" />
                <h2 className="text-lg font-bold" style={{ color: 'var(--rush-on-surface)' }}>
                  Delete {batchDeleteIds.length} Categor{batchDeleteIds.length === 1 ? 'y' : 'ies'}?
                </h2>
              </div>
              <div className="space-y-2 text-sm">
                <p className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
                  All {affectedDecks} associated deck{affectedDecks === 1 ? '' : 's'}, flashcards,
                  and review history will be preserved safely. You can restore deleted categories
                  anytime using the Restore button.
                </p>
                {survivingChildren > 0 && (
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
                    {survivingChildren} surviving child categor
                    {survivingChildren === 1 ? 'y' : 'ies'} will be promoted automatically.
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setBatchDeleteIds(null)}
                  className="px-4 py-2 rounded-xl text-sm font-medium"
                  style={{ backgroundColor: 'var(--rush-surface-2)' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="categories-batch-delete-confirm-btn"
                  onClick={() => {
                    const idsToDelete = [...batchDeleteIds];
                    setBatchDeleteIds(null);
                    if (selectedCategoryId && idsToDelete.includes(selectedCategoryId)) {
                      setSelectedCategoryId(null);
                    }
                    exitSelectionMode();
                    if (onDeleteCategoriesBatch) {
                      onDeleteCategoriesBatch(idsToDelete);
                    } else {
                      idsToDelete.forEach((cid) => onDeleteCategory(cid));
                    }
                  }}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-rose-600 text-white hover:bg-rose-700"
                >
                  Delete {batchDeleteIds.length}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

export function SearchView({
  collection,
  onOpenDeck,
  onOpenDeckNotes,
}: {
  collection: RushCollection;
  onOpenDeck: (deckId: string) => void;
  onOpenDeckNotes: (deckId: string) => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  const results = useMemo(() => {
    if (!q) return { decks: [] as DeckEntity[], cards: [], notes: [] };
    const activeDeckIds = new Set(
      collection.decks.filter((d) => !d.deletedAt && !d.isArchived).map((d) => d.id),
    );
    return {
      decks: collection.decks
        .filter(
          (d) =>
            !d.deletedAt &&
            !d.isArchived &&
            (d.title.toLowerCase().includes(q) || d.description.toLowerCase().includes(q)),
        )
        .sort(
          (a, b) =>
            Number(b.isPinned) - Number(a.isPinned) ||
            Number(b.isFavorite) - Number(a.isFavorite) ||
            b.updatedAt - a.updatedAt,
        ),
      cards: collection.cards.filter(
        (c) =>
          !c.deletedAt &&
          activeDeckIds.has(c.deckId) &&
          (c.front.toLowerCase().includes(q) ||
            c.back.toLowerCase().includes(q) ||
            c.notes.toLowerCase().includes(q)),
      ),
      notes: collection.deckNotes.filter(
        (n) =>
          !n.deletedAt &&
          activeDeckIds.has(n.deckId) &&
          (n.title.toLowerCase().includes(q) || n.plainTextPreview.toLowerCase().includes(q)),
      ),
    };
  }, [collection, q]);

  return (
    <div className="px-4 sm:px-6 py-6 max-w-4xl mx-auto space-y-5 pb-24">
      <h1 className="text-2xl font-bold tracking-tight">Search</h1>
      <div className="rounded-2xl p-3 rush-card flex items-center gap-3">
        <Search className="w-5 h-5 shrink-0 ml-1" style={{ color: 'var(--rush-on-muted)' }} />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search decks, flashcards, and deck notes..."
          aria-label="Global search"
          autoFocus
          className="flex-1 bg-transparent text-sm outline-none py-1"
        />
      </div>

      {q && (
        <div className="space-y-5">
          {results.decks.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold" style={{ color: 'var(--rush-on-muted)' }}>
                Decks ({results.decks.length})
              </h2>
              {results.decks.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onOpenDeck(d.id)}
                  className="w-full text-left rounded-2xl p-4 rush-card hover:opacity-90"
                >
                  <div className="flex items-center gap-1.5 text-sm font-semibold">
                    {d.isPinned && (
                      <Pin
                        className="w-3.5 h-3.5 shrink-0"
                        fill="currentColor"
                        style={{ color: 'var(--rush-primary)' }}
                        aria-label="Pinned"
                      />
                    )}
                    <span>{d.title}</span>
                  </div>
                  {d.description && (
                    <div className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                      {d.description}
                    </div>
                  )}
                </button>
              ))}
            </section>
          )}

          {results.notes.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold" style={{ color: 'var(--rush-on-muted)' }}>
                Deck Notes ({results.notes.length})
              </h2>
              {results.notes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => onOpenDeckNotes(n.deckId)}
                  className="w-full text-left rounded-2xl p-4 rush-card hover:opacity-90"
                >
                  <div className="text-sm font-semibold">{n.title}</div>
                  {n.plainTextPreview && (
                    <div className="text-xs line-clamp-2" style={{ color: 'var(--rush-on-muted)' }}>
                      {n.plainTextPreview}
                    </div>
                  )}
                </button>
              ))}
            </section>
          )}

          {results.cards.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold" style={{ color: 'var(--rush-on-muted)' }}>
                Cards ({results.cards.length})
              </h2>
              {results.cards.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onOpenDeck(c.deckId)}
                  className="w-full text-left rounded-2xl p-4 rush-card hover:opacity-90"
                >
                  <div className="text-sm font-medium">{c.front}</div>
                  <div className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                    {c.back}
                  </div>
                </button>
              ))}
            </section>
          )}

          {results.decks.length === 0 && results.notes.length === 0 && results.cards.length === 0 && (
            <p className="text-sm text-center py-8" style={{ color: 'var(--rush-on-muted)' }}>
              No matches found for &ldquo;{query}&rdquo;.
            </p>
          )}
        </div>
      )}
    </div>
  );
}


const REVIEW_ORDER_OPTIONS: Array<{ value: RecallReviewOrder; label: string }> = [
  { value: 'DUE_FIRST', label: 'Due first' },
  { value: 'NEW_FIRST', label: 'New first' },
  { value: 'MIXED', label: 'Mixed' },
];

function parseMinutesSteps(raw: string): number[] {
  return raw
    .split(/[,\s]+/)
    .map((part) => Number(part.trim()))
    .filter((num) => Number.isFinite(num) && num >= 1)
    .map((num) => Math.max(1, Math.min(1440, Math.round(num))));
}

function FsrsSchedulingCard({
  schedulingSettings,
  onUpdateSchedulingSettings,
}: {
  schedulingSettings: FsrsUserSettings;
  onUpdateSchedulingSettings: (next: FsrsUserSettings) => void;
}) {
  const safe = useMemo(
    () => sanitizeRecallSchedulingSettings(schedulingSettings),
    [schedulingSettings],
  );
  const [expanded, setExpanded] = useState(false);
  const [retentionDraft, setRetentionDraft] = useState(safe.desiredRetention);
  const [learningStepsDraft, setLearningStepsDraft] = useState(safe.learningStepsMinutes.join(', '));
  const [relearningStepsDraft, setRelearningStepsDraft] = useState(
    safe.relearningStepsMinutes.join(', '),
  );
  const [newPerDayDraft, setNewPerDayDraft] = useState(String(safe.newCardsPerDay));
  const [maxReviewsDraft, setMaxReviewsDraft] = useState(String(safe.maxReviewsPerDay));
  const [maxIntervalDraft, setMaxIntervalDraft] = useState(String(safe.maxIntervalDays));
  const [learnAheadDraft, setLearnAheadDraft] = useState(String(safe.learnAheadMinutes));
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    setRetentionDraft(safe.desiredRetention);
  }, [safe.desiredRetention]);

  useEffect(() => {
    setLearningStepsDraft(safe.learningStepsMinutes.join(', '));
    setRelearningStepsDraft(safe.relearningStepsMinutes.join(', '));
    setNewPerDayDraft(String(safe.newCardsPerDay));
    setMaxReviewsDraft(String(safe.maxReviewsPerDay));
    setMaxIntervalDraft(String(safe.maxIntervalDays));
    setLearnAheadDraft(String(safe.learnAheadMinutes));
  }, [
    safe.learningStepsMinutes,
    safe.relearningStepsMinutes,
    safe.newCardsPerDay,
    safe.maxReviewsPerDay,
    safe.maxIntervalDays,
    safe.learnAheadMinutes,
  ]);

  const commit = (patch: Partial<FsrsUserSettings>) => {
    const next = sanitizeRecallSchedulingSettings({ ...safe, ...patch });
    onUpdateSchedulingSettings(next);
  };

  const commitRetention = (value = retentionDraft) => {
    const rounded = Math.max(0.7, Math.min(0.99, Math.round(value * 100) / 100));
    setRetentionDraft(rounded);
    if (Math.abs(rounded - safe.desiredRetention) >= 0.005) {
      commit({ desiredRetention: rounded });
    }
  };

  const handleSaveStepsAndLimits = () => {
    const parsedLearning = parseMinutesSteps(learningStepsDraft);
    const parsedRelearning = parseMinutesSteps(relearningStepsDraft);
    const next = sanitizeRecallSchedulingSettings({
      ...safe,
      desiredRetention: retentionDraft,
      learningStepsMinutes:
        parsedLearning.length > 0 ? parsedLearning : safe.learningStepsMinutes,
      relearningStepsMinutes:
        parsedRelearning.length > 0 ? parsedRelearning : safe.relearningStepsMinutes,
      newCardsPerDay: Number(newPerDayDraft),
      maxReviewsPerDay: Number(maxReviewsDraft),
      maxIntervalDays: Number(maxIntervalDraft),
      learnAheadMinutes: Number(learnAheadDraft),
    });
    onUpdateSchedulingSettings(next);
    setRetentionDraft(next.desiredRetention);
    setLearningStepsDraft(next.learningStepsMinutes.join(', '));
    setRelearningStepsDraft(next.relearningStepsMinutes.join(', '));
    setNewPerDayDraft(String(next.newCardsPerDay));
    setMaxReviewsDraft(String(next.maxReviewsPerDay));
    setMaxIntervalDraft(String(next.maxIntervalDays));
    setLearnAheadDraft(String(next.learnAheadMinutes));
    setSavedFeedback(true);
    window.setTimeout(() => setSavedFeedback(false), 1800);
  };

  const handleResetDefaults = () => {
    const defaults = sanitizeRecallSchedulingSettings(DEFAULT_RECALL_SCHEDULING_SETTINGS);
    onUpdateSchedulingSettings(defaults);
    setSavedFeedback(false);
  };

  const retentionPercent = Math.round(retentionDraft * 100);
  const summaryLabel = safe.fsrsEnabled
    ? `${retentionPercent}% retention · ${safe.newCardsPerDay} new / ${safe.maxReviewsPerDay} rev · ${safe.learnAheadMinutes}m ahead`
    : 'Disabled (SM-2 fallback active)';

  return (
    <section
      data-testid="fsrs-settings-card"
      className="rounded-2xl p-5 rush-card space-y-4"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-3 text-left"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{
              backgroundColor: 'var(--rush-primary-container)',
              color: 'var(--rush-on-primary-container)',
            }}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold leading-snug">FSRS-6 Scheduling</h2>
            <p className="text-xs leading-snug truncate" style={{ color: 'var(--rush-on-muted)' }}>
              {summaryLabel}
            </p>
          </div>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-on-muted)' }} />
        ) : (
          <ChevronDown className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-on-muted)' }} />
        )}
      </button>

      {expanded && (
        <div className="pt-3 border-t space-y-4" style={{ borderColor: 'var(--rush-border)' }}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label
              className="flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer"
              style={{
                borderColor: 'var(--rush-border)',
                backgroundColor: 'var(--rush-surface-2)',
              }}
            >
              <input
                type="checkbox"
                data-testid="fsrs-enabled-toggle"
                checked={safe.fsrsEnabled}
                onChange={(e) => commit({ fsrsEnabled: e.target.checked })}
                className="mt-0.5 accent-[var(--rush-primary)]"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium leading-snug">Enable FSRS-6</span>
                <span className="block text-xs leading-snug" style={{ color: 'var(--rush-on-muted)' }}>
                  Logs SM-2 fallback metadata when turned off.
                </span>
              </span>
            </label>

            <label
              className="flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer"
              style={{
                borderColor: 'var(--rush-border)',
                backgroundColor: 'var(--rush-surface-2)',
              }}
            >
              <input
                type="checkbox"
                data-testid="fsrs-fuzz-toggle"
                checked={safe.enableFuzz}
                onChange={(e) => commit({ enableFuzz: e.target.checked })}
                className="mt-0.5 accent-[var(--rush-primary)]"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium leading-snug">Interval fuzzing</span>
                <span className="block text-xs leading-snug" style={{ color: 'var(--rush-on-muted)' }}>
                  Deterministic spread to prevent review bunching.
                </span>
              </span>
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="fsrs-retention-slider" className="text-sm font-medium">
                Desired retention
              </label>
              <span
                data-testid="fsrs-retention-value"
                className="text-sm font-semibold tabular-nums"
                style={{ color: 'var(--rush-primary)' }}
              >
                {retentionPercent}%
              </span>
            </div>
            <input
              id="fsrs-retention-slider"
              data-testid="fsrs-retention-slider"
              type="range"
              min={0.7}
              max={0.99}
              step={0.01}
              value={retentionDraft}
              onChange={(e) => setRetentionDraft(Number(e.target.value))}
              onPointerUp={(e) => commitRetention(Number((e.target as HTMLInputElement).value))}
              onMouseUp={(e) => commitRetention(Number((e.target as HTMLInputElement).value))}
              onTouchEnd={(e) => commitRetention(Number((e.target as HTMLInputElement).value))}
              onKeyUp={(e) => commitRetention(Number((e.target as HTMLInputElement).value))}
              className="w-full accent-[var(--rush-primary)]"
            />
            <div
              className="flex justify-between text-[0.6875rem] tabular-nums"
              style={{ color: 'var(--rush-on-muted)' }}
            >
              <span>70% (fewer reviews)</span>
              <span>90% default</span>
              <span>99% (very frequent)</span>
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-sm font-medium">Review order</span>
            <div className="grid grid-cols-3 gap-2">
              {REVIEW_ORDER_OPTIONS.map((opt) => {
                const active = safe.reviewOrder === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-testid={`fsrs-order-${opt.value}`}
                    onClick={() => commit({ reviewOrder: opt.value })}
                    className="px-3 py-2 rounded-xl border text-xs font-semibold transition-colors"
                    style={{
                      borderColor: active ? 'var(--rush-primary)' : 'var(--rush-border)',
                      backgroundColor: active
                        ? 'var(--rush-primary-container)'
                        : 'var(--rush-surface-2)',
                      color: active
                        ? 'var(--rush-on-primary-container)'
                        : 'var(--rush-on-surface)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="block text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                Learning steps (min, comma-separated)
              </span>
              <input
                type="text"
                data-testid="fsrs-learning-steps-input"
                value={learningStepsDraft}
                onChange={(e) => setLearningStepsDraft(e.target.value)}
                placeholder="1, 10"
                className="w-full px-3 py-2 rounded-xl border text-sm"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                  color: 'var(--rush-on-surface)',
                }}
              />
            </label>

            <label className="space-y-1">
              <span className="block text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                Relearning steps (min, comma-separated)
              </span>
              <input
                type="text"
                data-testid="fsrs-relearning-steps-input"
                value={relearningStepsDraft}
                onChange={(e) => setRelearningStepsDraft(e.target.value)}
                placeholder="10"
                className="w-full px-3 py-2 rounded-xl border text-sm"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                  color: 'var(--rush-on-surface)',
                }}
              />
            </label>

            <label className="space-y-1">
              <span className="block text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                New cards / day
              </span>
              <input
                type="number"
                min={0}
                max={9999}
                data-testid="fsrs-new-per-day-input"
                value={newPerDayDraft}
                onChange={(e) => setNewPerDayDraft(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border text-sm tabular-nums"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                  color: 'var(--rush-on-surface)',
                }}
              />
            </label>

            <label className="space-y-1">
              <span className="block text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                Max reviews / day
              </span>
              <input
                type="number"
                min={0}
                max={9999}
                data-testid="fsrs-max-reviews-input"
                value={maxReviewsDraft}
                onChange={(e) => setMaxReviewsDraft(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border text-sm tabular-nums"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                  color: 'var(--rush-on-surface)',
                }}
              />
            </label>

            <label className="space-y-1">
              <span className="block text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                Max interval (days)
              </span>
              <input
                type="number"
                min={1}
                max={36500}
                data-testid="fsrs-max-interval-input"
                value={maxIntervalDraft}
                onChange={(e) => setMaxIntervalDraft(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border text-sm tabular-nums"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                  color: 'var(--rush-on-surface)',
                }}
              />
            </label>

            <label className="space-y-1">
              <span className="block text-xs font-medium" style={{ color: 'var(--rush-on-muted)' }}>
                Learn ahead limit (minutes)
              </span>
              <input
                type="number"
                min={0}
                max={120}
                data-testid="fsrs-learn-ahead-input"
                value={learnAheadDraft}
                onChange={(e) => setLearnAheadDraft(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border text-sm tabular-nums"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                  color: 'var(--rush-on-surface)',
                }}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              data-testid="fsrs-reset-defaults-button"
              onClick={handleResetDefaults}
              className="px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors hover:opacity-90"
              style={{
                borderColor: 'var(--rush-border)',
                backgroundColor: 'var(--rush-surface-2)',
                color: 'var(--rush-on-surface)',
              }}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Defaults
            </button>

            <div className="flex items-center gap-2.5">
              {savedFeedback && (
                <span className="text-xs font-medium" style={{ color: 'var(--rush-primary)' }}>
                  Saved
                </span>
              )}
              <button
                type="button"
                data-testid="fsrs-save-limits-button"
                onClick={handleSaveStepsAndLimits}
                className="px-4 py-2 rounded-xl text-xs font-semibold transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--rush-primary)',
                  color: 'var(--rush-on-primary)',
                }}
              >
                Save Steps &amp; Limits
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export function SettingsView({
  themeKey,
  onSelectTheme,
  textScale = DEFAULT_TEXT_SCALE,
  onSetTextScale,
  schedulingSettings,
  onUpdateSchedulingSettings,
}: {
  themeKey: RushThemeKey;
  onSelectTheme: (key: RushThemeKey) => void;
  textScale?: number;
  onSetTextScale?: (scale: number) => void;
  schedulingSettings?: FsrsUserSettings;
  onUpdateSchedulingSettings?: (next: FsrsUserSettings) => void;
}) {
  const safeScale = clampTextScale(textScale);
  const scalePercent = Math.round(safeScale * 100);
  const isDefaultScale = Math.abs(safeScale - DEFAULT_TEXT_SCALE) < 0.005;

  return (
    <div
      data-testid="settings-view"
      className="px-4 sm:px-6 py-5 sm:py-6 max-w-4xl mx-auto space-y-5 pb-[max(6rem,calc(env(safe-area-inset-bottom)+2.5rem))]"
    >
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
          Customize text scaling and visual themes across RUSH. Changes apply immediately and persist offline.
        </p>
      </div>

      {/* Global Text Size Card — matches Android Settings */}
      {onSetTextScale && (
        <section
          data-testid="text-size-settings-section"
          className="rounded-2xl p-5 rush-card space-y-4"
        >
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border"
                  style={{
                    backgroundColor: 'var(--rush-surface-2)',
                    borderColor: 'var(--rush-border)',
                    color: 'var(--rush-primary)',
                  }}
                >
                  <Type className="w-5 h-5" />
                </div>
                <h2 className="text-base font-semibold leading-snug">Text Size</h2>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span
                  data-testid="text-scale-value"
                  className="px-2.5 py-1 rounded-lg text-xs font-bold tabular-nums border"
                  style={{
                    backgroundColor: 'var(--rush-surface-2)',
                    borderColor: 'var(--rush-border)',
                    color: 'var(--rush-primary)',
                  }}
                >
                  {scalePercent}%
                </span>
                {!isDefaultScale && (
                  <button
                    type="button"
                    data-testid="text-scale-reset"
                    onClick={() => onSetTextScale(DEFAULT_TEXT_SCALE)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold rush-gloss-btn hover:opacity-85 transition-opacity"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </div>

            <p className="text-xs leading-relaxed rush-word-wrap" style={{ color: 'var(--rush-on-muted)' }}>
              Adjusts text and component sizing across menus, cards, study screens, and statistics.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold opacity-75 shrink-0">A</span>
              <input
                type="range"
                data-testid="text-scale-slider"
                aria-label="Text Size"
                min={MIN_TEXT_SCALE}
                max={MAX_TEXT_SCALE}
                step={0.05}
                value={safeScale}
                onChange={(e) => onSetTextScale(Number(e.target.value))}
                className="w-full accent-[var(--rush-primary)] cursor-pointer"
              />
              <span className="text-lg font-bold shrink-0">A</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-stretch">
              {TEXT_SCALE_PRESETS.map((preset) => {
                const active = Math.abs(safeScale - preset.value) < 0.025;
                const pct = Math.round(preset.value * 100);
                return (
                  <button
                    key={preset.value}
                    type="button"
                    data-testid={`text-scale-preset-${preset.value}`}
                    onClick={() => onSetTextScale(preset.value)}
                    className="h-full px-3 py-2 rounded-xl border text-center flex flex-col items-center justify-center gap-0.5 transition-colors hover:opacity-90 min-w-0"
                    style={{
                      borderColor: active ? 'var(--rush-primary)' : 'var(--rush-border)',
                      backgroundColor: active
                        ? 'var(--rush-primary-container)'
                        : 'var(--rush-surface-2)',
                      color: active
                        ? 'var(--rush-on-primary-container)'
                        : 'var(--rush-on-surface)',
                    }}
                  >
                    <AdaptiveFitText
                      text={preset.label}
                      maxFontSize={12.5}
                      minFontSize={10.5}
                      maxLines={1}
                      allowEllipsis={false}
                      className="font-semibold text-center"
                    />
                    <span className="text-[0.6875rem] tabular-nums opacity-75">{pct}%</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      <section className="rounded-2xl p-5 rush-card space-y-4">
        <h2 className="text-base font-semibold">Theme Gallery</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {RUSH_THEMES.map((theme) => {
            const active = theme.key === themeKey;
            return (
              <button
                key={theme.key}
                type="button"
                onClick={() => onSelectTheme(theme.key)}
                className="h-full p-3.5 rounded-2xl border text-left flex items-center gap-3.5 transition-transform hover:-translate-y-[1px]"
                style={{
                  borderColor: active ? 'var(--rush-primary)' : 'var(--rush-border)',
                  backgroundColor: active ? 'var(--rush-surface-2)' : 'var(--rush-surface)',
                }}
              >
                <RushBrandIcon themeKey={theme.key} size={42} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold leading-snug rush-word-wrap">
                      {theme.displayName}
                    </span>
                    {active && <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-primary)' }} />}
                  </div>
                  <p className="text-xs leading-snug break-normal [overflow-wrap:break-word]" style={{ color: 'var(--rush-on-muted)' }}>
                    {theme.subtitle}
                  </p>
                  <div className="flex items-center gap-1 pt-0.5">
                    {theme.swatches.map((hex) => (
                      <span
                        key={hex}
                        className="w-3.5 h-3.5 rounded-full border border-black/10"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {onUpdateSchedulingSettings && (
        <FsrsSchedulingCard
          schedulingSettings={schedulingSettings ?? DEFAULT_RECALL_SCHEDULING_SETTINGS}
          onUpdateSchedulingSettings={onUpdateSchedulingSettings}
        />
      )}

      {/* Android build/update ZIP packages live cleanly inside Settings */}
      <ChangesZipDownloadBanner />
    </div>
  );
}
