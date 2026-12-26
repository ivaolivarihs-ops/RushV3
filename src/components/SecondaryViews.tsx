import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Check,
  CheckSquare,
  Download,
  FolderInput,
  FolderPlus,
  Pin,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { RUSH_THEMES } from '../data/themes';
import {
  normalizeCategoryLevel,
  type CategoryEntity,
  type CategoryLevel,
  type DeckEntity,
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
import { AdaptiveFitText } from './AdaptiveFitText';
import { DeckGridTile } from './DeckGridTile';
import {
  CategorizeDeckModal,
  DeleteDecksConfirmModal,
  EditDeckModal,
  MoveDecksModal,
} from './DeckModals';
import { RushBrandIcon, RushExportIconBadge } from './RushSurface';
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
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => handleDownload('changes')}
          disabled={activeDownload !== null}
          data-testid="download-changes-zip-button"
          className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 rounded-xl text-sm font-semibold whitespace-nowrap transition-opacity hover:opacity-90 disabled:opacity-60"
          style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
        >
          {lastDone === 'changes' ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
          <span>{activeDownload === 'changes' ? 'Preparing...' : 'Changes Only (47 files)'}</span>
        </button>
        <button
          type="button"
          onClick={() => handleDownload('patch')}
          disabled={activeDownload !== null}
          data-testid="download-connected-patch-zip-button"
          className="min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 rounded-xl text-sm font-medium whitespace-nowrap transition-opacity hover:opacity-85 disabled:opacity-60 border"
          style={{
            backgroundColor: 'var(--rush-surface)',
            borderColor: 'var(--rush-border)',
            color: 'var(--rush-on-surface)',
          }}
        >
          {lastDone === 'patch' ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
          <span>{activeDownload === 'patch' ? 'Preparing...' : 'Connected Patch (74 files)'}</span>
        </button>
        <button
          type="button"
          onClick={() => handleDownload('android')}
          disabled={activeDownload !== null}
          data-testid="download-android-project-zip-button"
          className="min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 rounded-xl text-sm font-medium whitespace-nowrap transition-opacity hover:opacity-85 disabled:opacity-60 border"
          style={{
            backgroundColor: 'var(--rush-surface)',
            borderColor: 'var(--rush-border)',
            color: 'var(--rush-on-surface)',
          }}
        >
          {lastDone === 'android' ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
          <span>{activeDownload === 'android' ? 'Preparing...' : 'Android + Workflow ZIP'}</span>
        </button>
        <button
          type="button"
          onClick={() => handleDownload('full')}
          disabled={activeDownload !== null}
          data-testid="download-full-repo-zip-button"
          className="min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 rounded-xl text-sm font-medium whitespace-nowrap transition-opacity hover:opacity-85 disabled:opacity-60 border"
          style={{
            backgroundColor: 'var(--rush-surface)',
            borderColor: 'var(--rush-border)',
            color: 'var(--rush-on-surface)',
          }}
        >
          {lastDone === 'full' ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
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
  ) => void;
  onConfirmDeckHierarchy?: (deckId: string) => void;
  onResetDeckHierarchy?: (deckId: string) => void;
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
        .filter((d) => !d.deletedAt)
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
  const activeCards = useMemo(() => collection.cards.filter((c) => !c.deletedAt), [collection.cards]);
  const activeNotes = useMemo(() => collection.deckNotes.filter((n) => !n.deletedAt), [collection.deckNotes]);
  const dueCount = useMemo(
    () => activeCards.filter((c) => !c.dueAt || c.dueAt <= Date.now()).length,
    [activeCards],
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

  return (
    <div className="px-4 sm:px-6 py-6 max-w-5xl mx-auto space-y-5 pb-24">
      {/* Header row */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <RushBrandIcon themeKey={collection.settings.themeKey} size={42} />
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight leading-tight">RUSH</h1>
            <p className="text-xs sm:text-sm tabular-nums truncate" style={{ color: 'var(--rush-on-muted)' }}>
              {activeDecks.length} decks · {activeCards.length} cards · {activeNotes.length} notes · {dueCount} due
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {topLevelDecks.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (isSelectionMode) exitSelectionMode();
                else setIsSelectionMode(true);
              }}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs sm:text-sm font-medium border whitespace-nowrap transition-colors"
              style={{
                backgroundColor: isSelectionMode ? 'var(--rush-primary-container)' : 'var(--rush-surface)',
                color: isSelectionMode ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
                borderColor: isSelectionMode ? 'var(--rush-primary)' : 'var(--rush-border)',
              }}
            >
              <CheckSquare className="w-4 h-4" />
              <span>{isSelectionMode ? 'Done' : 'Select'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onCreateDeck}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 sm:px-4 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">New Deck</span>
            <span className="sm:hidden">New</span>
          </button>
        </div>
      </div>

      {/* 1. Study Activity Heatmap positioned cleanly above quick actions and deck grid */}
      <StudyHeatmap
        reviewHistory={collection.reviewHistory}
        totalCardsInCollection={activeCards.length}
      />

      {/* Quick actions — uniform fixed-height boxes with adaptive text */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => onNavigate('statistics')}
          data-testid="home-quick-statistics"
          className="rounded-xl px-3.5 py-2.5 h-[64px] rush-card text-left flex items-center gap-3 hover:-translate-y-[1px] transition-transform min-w-0"
        >
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--rush-primary-container)', color: 'var(--rush-on-primary-container)' }}
          >
            <BarChart3 className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <AdaptiveFitText text="Statistics & Mastery" maxFontSize={13} minFontSize={10.5} maxLines={1} className="font-semibold" />
            <AdaptiveFitText text="Overview & drill-down" maxFontSize={11} minFontSize={9.5} maxLines={1} style={{ color: 'var(--rush-on-muted)' }} />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('export')}
          className="rounded-xl px-3.5 py-2.5 h-[64px] rush-card text-left flex items-center gap-3 hover:-translate-y-[1px] transition-transform min-w-0"
        >
          <RushExportIconBadge size={28} label="Export icon" />
          <div className="min-w-0 flex-1">
            <AdaptiveFitText text="Export Backup" maxFontSize={13} minFontSize={10.5} maxLines={1} className="font-semibold" />
            <AdaptiveFitText text=".rush & .apkg formats" maxFontSize={11} minFontSize={9.5} maxLines={1} style={{ color: 'var(--rush-on-muted)' }} />
          </div>
          <Download className="w-4 h-4 shrink-0 opacity-60 hidden sm:block" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('import')}
          className="rounded-xl px-3.5 py-2.5 h-[64px] rush-card text-left flex items-center gap-3 hover:-translate-y-[1px] transition-transform min-w-0"
        >
          <RushExportIconBadge size={28} label="Import icon" />
          <div className="min-w-0 flex-1">
            <AdaptiveFitText text="Import Archive" maxFontSize={13} minFontSize={10.5} maxLines={1} className="font-semibold" />
            <AdaptiveFitText text="Restore & validate backups" maxFontSize={11} minFontSize={9.5} maxLines={1} style={{ color: 'var(--rush-on-muted)' }} />
          </div>
          <Upload className="w-4 h-4 shrink-0 opacity-60 hidden sm:block" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('search')}
          className="rounded-xl px-3.5 py-2.5 h-[64px] rush-card text-left flex items-center gap-3 hover:-translate-y-[1px] transition-transform min-w-0"
        >
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--rush-surface-2)', color: 'var(--rush-primary)' }}
          >
            <Search className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <AdaptiveFitText text="Search Library" maxFontSize={13} minFontSize={10.5} maxLines={1} className="font-semibold" />
            <AdaptiveFitText text="Decks, cards & notes" maxFontSize={11} minFontSize={9.5} maxLines={1} style={{ color: 'var(--rush-on-muted)' }} />
          </div>
        </button>
      </div>

      {/* Multi-selection action bar */}
      {isSelectionMode && (
        <div className="rounded-2xl px-4 py-2.5 rush-card flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs sm:text-sm font-semibold tabular-nums">
            {selectedIds.size} deck{selectedIds.size === 1 ? '' : 's'} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => setMovingIds(Array.from(selectedIds))}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
              style={{ backgroundColor: 'var(--rush-surface-2)' }}
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span>Move</span>
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => setDeletingIds(Array.from(selectedIds))}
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

      {/* 2. Standardized Uniform Deck Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold tracking-tight">Your Decks</h2>
          <span className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
            {topLevelDecks.length} top-level
          </span>
        </div>

        {topLevelDecks.length === 0 ? (
          <div className="rounded-2xl p-10 text-center rush-card space-y-3">
            <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
              No decks yet. Create your first deck or import a .rush / .apkg backup.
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
            className="grid grid-cols-2 gap-3 sm:gap-4"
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

      {/* Update package download banner kept below main study workspace */}
      <ChangesZipDownloadBanner />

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
          categories={collection.categories}
          categorizationRecord={
            collection.categorizationMetadata?.records[categorizingDeck.id] ?? null
          }
          onCreateCategory={onCreateCategoryQuick}
          onApply={(assignment, manualHierarchy) =>
            onCategorizeDeck(categorizingDeck.id, assignment, manualHierarchy)
          }
          onConfirmAuto={
            onConfirmDeckHierarchy
              ? () => onConfirmDeckHierarchy(categorizingDeck.id)
              : undefined
          }
          onResetAuto={
            onResetDeckHierarchy ? () => onResetDeckHierarchy(categorizingDeck.id) : undefined
          }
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

export function CategoriesView({
  collection,
  onAddCategory,
  onDeleteCategory,
  onTogglePinCategory,
  onOpenDeck,
  onOpenDeckNotes,
  onToggleFavoriteDeck,
  onTogglePinDeck,
}: {
  collection: RushCollection;
  onAddCategory: (cat: CategoryEntity) => void;
  onDeleteCategory: (id: string) => void;
  onTogglePinCategory?: (id: string) => void;
  onOpenDeck: (deckId: string) => void;
  onOpenDeckNotes: (deckId: string) => void;
  onToggleFavoriteDeck: (deckId: string) => void;
  onTogglePinDeck?: (deckId: string) => void;
}) {
  const [name, setName] = useState('');
  const [activeSection, setActiveSection] = useState<PrimaryCategorySection>('PROGRAM');
  const [level, setLevel] = useState<PrimaryCategorySection>('PROGRAM');
  const [parentId, setParentId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);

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
        .filter((d) => !d.deletedAt)
        .sort(
          (a, b) =>
            Number(b.isPinned) - Number(a.isPinned) ||
            Number(b.isFavorite) - Number(a.isFavorite) ||
            b.updatedAt - a.updatedAt,
        ),
    [collection.decks],
  );
  const activeCards = useMemo(
    () => collection.cards.filter((c) => !c.deletedAt),
    [collection.cards],
  );
  const activeNotes = useMemo(
    () => collection.deckNotes.filter((n) => !n.deletedAt),
    [collection.deckNotes],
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

  const parentOptions = useMemo(() => {
    if (level === 'PROGRAM') return [];
    if (level === 'COURSE') {
      return active.filter((c) => normalizeCategoryLevel(c.level) === 'PROGRAM');
    }
    return active.filter((c) => normalizeCategoryLevel(c.level) === 'COURSE');
  }, [active, level]);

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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    const duplicate = active.some(
      (c) =>
        normalizeCategoryLevel(c.level) === level &&
        (c.parentCategoryId ?? null) === (level === 'PROGRAM' ? null : parentId || null) &&
        c.name.trim().toLowerCase() === clean.toLowerCase(),
    );
    if (duplicate) return;
    const now = Date.now();
    onAddCategory({
      id: createUuid(),
      name: clean,
      parentCategoryId: level === 'PROGRAM' ? null : parentId || null,
      level,
      description: '',
      colorHex: level === 'PROGRAM' ? '#7C4DFF' : level === 'COURSE' ? '#A53860' : '#0F766E',
      sortOrder: active.length,
      isPinned: false,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
    setName('');
    setParentId('');
    setActiveSection(level);
  };

  const renderCategoryRow = (cat: CategoryEntity) => {
    const catLevel = normalizeCategoryLevel(cat.level);
    const parent = cat.parentCategoryId ? categoriesById.get(cat.parentCategoryId) : undefined;
    const deckCount = activeDecks.filter(
      (d) =>
        d.categoryId === cat.id ||
        d.programCategoryId === cat.id ||
        d.courseCategoryId === cat.id ||
        d.topicCategoryId === cat.id,
    ).length;
    const cardCount = activeCards.filter((c) => c.categoryId === cat.id).length;
    const isSelected = selectedCategoryId === cat.id;
    const isPinned = Boolean(cat.isPinned);

    return (
      <div
        key={cat.id}
        data-testid={`category-row-${cat.id}`}
        className="rounded-2xl p-4 rush-card flex items-center gap-3 transition-colors"
        style={isSelected ? { borderColor: 'var(--rush-primary)' } : undefined}
      >
        <button
          type="button"
          onClick={() => setSelectedCategoryId(isSelected ? null : cat.id)}
          className="min-w-0 flex-1 text-left"
        >
          <div className="flex items-center gap-2">
            <span
              className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide shrink-0"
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

        {onTogglePinCategory && (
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

        <button
          type="button"
          onClick={() => {
            if (selectedCategoryId === cat.id) setSelectedCategoryId(null);
            onDeleteCategory(cat.id);
          }}
          aria-label={`Delete ${cat.name}`}
          className="p-2 rounded-lg text-red-500 hover:bg-red-500/10"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    );
  };

  return (
    <div className="px-4 sm:px-6 py-6 max-w-5xl mx-auto space-y-5 pb-24">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">Categories</h1>
        <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
          Browse Programs, Courses, and Topics. Automatically detected categories sync directly here and persist in .rush exports.
        </p>
      </div>

      {/* Primary 3-Section Tabs: Programs (default), Courses, Topics */}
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
                  setLevel(tab.id);
                  setParentId('');
                  setSelectedCategoryId(null);
                }}
                className="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors inline-flex items-center gap-1.5"
                style={{
                  backgroundColor: selected ? 'var(--rush-primary)' : 'transparent',
                  color: selected ? 'var(--rush-on-primary)' : 'var(--rush-on-surface)',
                }}
              >
                <span>{tab.label}</span>
                <span className="text-[11px] tabular-nums opacity-80">({tab.count})</span>
              </button>
            );
          })}
        </div>

        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={`Search ${activeSection.toLowerCase()}s...`}
          aria-label="Filter categories"
          className="px-3 py-2 rounded-xl border bg-transparent text-xs outline-none min-w-[190px]"
          style={{ borderColor: 'var(--rush-border)' }}
        />
      </div>

      {/* Quick Create Form */}
      <form onSubmit={handleSubmit} className="rounded-2xl p-4 rush-card flex flex-wrap gap-2.5">
        <select
          value={level}
          onChange={(e) => {
            setLevel(e.target.value as PrimaryCategorySection);
            setParentId('');
          }}
          aria-label="Category level"
          className="px-3 py-2 rounded-xl border bg-transparent text-sm outline-none"
          style={{ borderColor: 'var(--rush-border)' }}
        >
          <option value="PROGRAM">Program</option>
          <option value="COURSE">Course</option>
          <option value="TOPIC">Topic</option>
        </select>

        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={`New ${LEVEL_BADGE_LABEL[level].toLowerCase()} name...`}
          aria-label="New category name"
          className="flex-1 min-w-[180px] px-3.5 py-2 rounded-xl border bg-transparent text-sm outline-none"
          style={{ borderColor: 'var(--rush-border)' }}
        />

        {parentOptions.length > 0 && (
          <select
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            aria-label="Parent category"
            className="px-3 py-2 rounded-xl border bg-transparent text-sm outline-none"
            style={{ borderColor: 'var(--rush-border)' }}
          >
            <option value="">
              {level === 'COURSE' ? 'No parent program' : 'No parent course'}
            </option>
            {parentOptions.map((c) => (
              <option key={c.id} value={c.id}>
                Under {c.name}
              </option>
            ))}
          </select>
        )}

        <button
          type="submit"
          className="min-h-[40px] inline-flex items-center gap-1.5 px-4 rounded-xl text-sm font-semibold"
          style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
        >
          <FolderPlus className="w-4 h-4" />
          <span>Add</span>
        </button>
      </form>

      {/* Active Section List */}
      {activeSection === 'TOPIC' ? (
        groupedTopics.length === 0 ? (
          <div className="rounded-2xl p-8 text-center rush-card text-sm" style={{ color: 'var(--rush-on-muted)' }}>
            No topics found yet. Create a topic above or import decks to detect topics automatically.
          </div>
        ) : (
          <div className="space-y-4" data-testid="categories-topics-grouped">
            {groupedTopics.map((group) => (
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
          </div>
        )
      ) : sectionCategories.length === 0 ? (
        <div className="rounded-2xl p-8 text-center rush-card text-sm" style={{ color: 'var(--rush-on-muted)' }}>
          No {activeSection === 'PROGRAM' ? 'programs' : 'courses'} found yet. Add one above or import decks to detect them automatically.
        </div>
      ) : (
        <div className="space-y-2.5" data-testid={`categories-list-${activeSection.toLowerCase()}`}>
          {sectionCategories.map(renderCategoryRow)}
        </div>
      )}

      {/* Decks associated with selected category */}
      {selectedCategory && (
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
    return {
      decks: collection.decks
        .filter(
          (d) =>
            !d.deletedAt &&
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
          (c.front.toLowerCase().includes(q) ||
            c.back.toLowerCase().includes(q) ||
            c.notes.toLowerCase().includes(q)),
      ),
      notes: collection.deckNotes.filter(
        (n) =>
          !n.deletedAt &&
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

export function SettingsView({
  themeKey,
  onSelectTheme,
}: {
  themeKey: RushThemeKey;
  onSelectTheme: (key: RushThemeKey) => void;
}) {
  return (
    <div className="px-4 sm:px-6 py-6 max-w-4xl mx-auto space-y-5 pb-24">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
          Choose a RUSH theme and matching app icon. Changes apply immediately and persist offline.
        </p>
      </div>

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
                className="p-3.5 rounded-2xl border text-left flex items-center gap-3.5 transition-transform hover:-translate-y-[1px]"
                style={{
                  borderColor: active ? 'var(--rush-primary)' : 'var(--rush-border)',
                  backgroundColor: active ? 'var(--rush-surface-2)' : 'var(--rush-surface)',
                }}
              >
                <RushBrandIcon themeKey={theme.key} size={42} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold truncate">{theme.displayName}</span>
                    {active && <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-primary)' }} />}
                  </div>
                  <p className="text-xs truncate" style={{ color: 'var(--rush-on-muted)' }}>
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
    </div>
  );
}
