import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Download,
  FolderTree,
  Home,
  Menu,
  Monitor,
  Plus,
  Redo2,
  Search,
  Settings,
  Smartphone,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { AdaptiveFitText } from './components/AdaptiveFitText';
import { createSeedData } from './data/seedData';
import {
  applyTextScaleToDocument,
  applyThemeToDocument,
  clampTextScale,
  getThemeByKey,
} from './data/themes';
import {
  DEFAULT_PARAMETER_SET_ID,
  DEFAULT_SCHEDULER_VERSION,
  type CardEntity,
  type CategoryEntity,
  type CategoryLevel,
  type CramDifficulty,
  type DeckEntity,
  type DeckNoteEntity,
  type ReviewRating,
  type ReviewType,
  type Route,
  type RushCollection,
  type FsrsUserSettings,
  type RushThemeKey,
  type StudyCardFilter,
} from './types/rush';
import {
  collectDescendantDeckIds,
  formatLocalDateKey,
  resolveDeckCategorizationIds,
  wouldCreateDeckCycle,
} from './utils/deckOrganizer';
import {
  SM2_FALLBACK_PARAMETER_SET_ID,
  SM2_FALLBACK_SCHEDULER_VERSION,
  resolveEffectiveFsrsWeights,
  computeTodayScheduledStudyCounts,
  sanitizeRecallSchedulingSettings,
  scheduleRecallCard,
} from './utils/recallScheduler';
import {
  confirmDeckCategorization,
  deleteCategoriesBatchSafely,
  inferCategoryTargetForDeck,
  markDecksUncategorized,
  resetDeckCategorizationToAuto,
  restoreCategoriesBatchSnapshot,
  restoreLatestDeletedCategoriesBatch,
  setDeckAsNormal,
  setManualDeckCategorization,
  syncDetectedCategoriesIntoCollection,
  uncategorizeDeck,
  type CategoryBatchDeletionSnapshot,
  type ManualCategorizationInput,
} from './utils/hierarchyCategorizer';
import { buildUniqueQuickDeckTitle, createQuickDeckEntity } from './utils/quickDeck';
import { createUuid } from './utils/sha256';
import {
  clearLastStoragePersistenceError,
  deleteAttachment,
  flushPendingCollectionSaves,
  loadCollectionFromIndexedDb,
  persistCollectionDurably,
  saveAttachment,
  saveCollectionToStorage,
  subscribeStoragePersistenceErrors,
  type StoragePersistenceErrorEvent,
} from './utils/storage';
import { CardEditorModal, DeckDetailView } from './components/DeckDetailView';
import { CategorizeDeckModal } from './components/DeckModals';
import { DeckNotesView } from './components/DeckNotesView';
import { ExportView, ImportView } from './components/ExportImportViews';
import {
  MAX_REVIEW_TRANSACTIONS,
  applyReversibleReviewRedo,
  applyReversibleReviewRollback,
  findLatestRedoableTransactionIndex,
  findLatestRevertibleTransactionIndex,
  loadPersistedReviewTransactions,
  savePersistedReviewTransactions,
  type ReversibleReviewTransaction,
} from './utils/mcqAdaptive';
import { resolveEffectiveCardType } from './utils/noteCodec';
import {
  ReviewerView,
  type McqJudgmentContext,
  type RevertRestoreToken,
  type ReviewSubmissionContext,
} from './components/ReviewerView';
import { RushBrandIcon } from './components/RushSurface';
import {
  CategoriesView,
  HomeView,
  SearchView,
  SettingsView,
} from './components/SecondaryViews';
import {
  buildUnifiedTrashRecords,
  emptyTrash,
  normalizeTrashRetentionDays,
  permanentlyDeleteTrashSelection,
  purgeExpiredTrashItems,
  restoreCardFromTrash,
  restoreDeckFromTrash,
  restoreNoteFromTrash,
  restoreTrashSelection,
  type TrashRetentionDays,
} from './utils/trash';
import { StatisticsView } from './components/StatisticsView';
import { TrashView } from './components/TrashView';

export default function App() {
  const [collection, setCollection] = useState<RushCollection | null>(null);
  const [route, setRoute] = useState<Route>({ name: 'home' });
  const [toast, setToast] = useState<{ message: string; onUndo?: () => void; token: number } | null>(null);
  const [showCreateDeck, setShowCreateDeck] = useState(false);
  const [newDeckTitle, setNewDeckTitle] = useState('');
  const [newDeckDesc, setNewDeckDesc] = useState('');
  const [newDeckProgramId, setNewDeckProgramId] = useState('');
  const [newDeckCourseId, setNewDeckCourseId] = useState('');
  const [newDeckCatId, setNewDeckCatId] = useState('');
  const [globalCategorizingDeckId, setGlobalCategorizingDeckId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [phonePreviewMode, setPhonePreviewMode] = useState(false);
  const [showQuickCardEditor, setShowQuickCardEditor] = useState(false);
  const [quickCardDraftPreview, setQuickCardDraftPreview] = useState('');
  const [categoryUndoStack, setCategoryUndoStack] = useState<CategoryBatchDeletionSnapshot[]>([]);
  const [storageError, setStorageError] = useState<StoragePersistenceErrorEvent | null>(null);

  // P-02: Surface IndexedDB / QuotaExceededError failures to the user and flush queued writes on tab hide/close.
  useEffect(() => {
    const unsubscribe = subscribeStoragePersistenceErrors((event) => {
      setStorageError(event);
    });
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingCollectionSaves();
      }
    };
    const handlePageHide = () => {
      void flushPendingCollectionSaves();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, []);

  const notify = useCallback((msg: string, onUndo?: () => void) => {
    setToast({ message: msg, onUndo, token: Date.now() + Math.random() });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.onUndo ? 5500 : 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Bootstrap collection from normalized IndexedDB (auto-migrating legacy localStorage if present)
  useEffect(() => {
    let active = true;
    async function init() {
      const saved = await loadCollectionFromIndexedDb();
      if (saved) {
        const syncedSaved = syncDetectedCategoriesIntoCollection(saved);
        const retention = normalizeTrashRetentionDays(syncedSaved.settings.trashRetentionDays);
        const purged = retention > 0 ? purgeExpiredTrashItems(syncedSaved, retention) : null;
        if (purged && purged.removedAttachmentKeys.length > 0) {
          void Promise.allSettled(purged.removedAttachmentKeys.map((k) => deleteAttachment(k)));
        }
        const finalSaved = purged ? purged.collection : syncedSaved;
        if (finalSaved !== saved) {
          saveCollectionToStorage(finalSaved);
        }
        if (active) {
          setCollection(finalSaved);
          applyThemeToDocument(getThemeByKey(finalSaved.settings.themeKey));
          applyTextScaleToDocument(finalSaved.settings.textScale);
          const removedTotal = purged
            ? purged.deletedDecks +
              purged.deletedCards +
              purged.deletedCategories +
              (purged.deletedNotes ?? 0)
            : 0;
          if (removedTotal > 0) {
            notify(`Auto-cleaned ${removedTotal} expired Trash item(s)`);
          }
        }
        return;
      }
      const seeded = await createSeedData();
      for (const att of seeded.attachments) {
        await saveAttachment(att);
      }
      const syncedSeeded = syncDetectedCategoriesIntoCollection(seeded.collection);
      saveCollectionToStorage(syncedSeeded);
      if (active) {
        setCollection(syncedSeeded);
        applyThemeToDocument(getThemeByKey(syncedSeeded.settings.themeKey));
        applyTextScaleToDocument(syncedSeeded.settings.textScale);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    const shouldLockBody = !phonePreviewMode;
    const prevOverflow = document.body.style.overflow;
    if (shouldLockBody) {
      document.body.style.overflow = 'hidden';
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (shouldLockBody) {
        document.body.style.overflow = prevOverflow;
      }
    };
  }, [drawerOpen, phonePreviewMode]);

  const collectionRef = useRef<RushCollection | null>(collection);
  collectionRef.current = collection;

  const commit = useCallback((updater: (prev: RushCollection) => RushCollection) => {
    setCollection((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      collectionRef.current = next;
      saveCollectionToStorage(next);
      return next;
    });
  }, []);

  const handleSelectTheme = (key: RushThemeKey) => {
    applyThemeToDocument(getThemeByKey(key));
    commit((prev) => ({
      ...prev,
      settings: { ...prev.settings, themeKey: key },
    }));
  };

  const handleSetTextScale = (rawScale: number) => {
    const clamped = applyTextScaleToDocument(rawScale);
    commit((prev) => ({
      ...prev,
      settings: { ...prev.settings, textScale: clamped },
    }));
  };

  const reviewSessionIdRef = useRef<string>(createUuid());
  const lastReviewEventAtRef = useRef<number>(Date.now());

  const handleUpdateSchedulingSettings = (updated: FsrsUserSettings) => {
    const sanitized = sanitizeRecallSchedulingSettings(updated);
    commit((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        schedulingSettings: sanitized,
        schedulingSettingsUpdatedAt: Date.now(),
      },
    }));
    notify('FSRS-6 scheduling settings saved');
  };

  const handleCreateDeckSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeckTitle.trim()) return;
    const now = Date.now();
    const categoriesById = new Map(
      (collection?.categories ?? []).filter((c) => !c.deletedAt).map((c) => [c.id, c]),
    );
    const resolved = resolveDeckCategorizationIds(
      {
        categoryId: newDeckCatId || newDeckCourseId || newDeckProgramId || null,
        programCategoryId: newDeckProgramId || null,
        courseCategoryId: newDeckCourseId || null,
        topicCategoryId: null,
      },
      categoriesById,
    );
    const deck: DeckEntity = {
      id: createUuid(),
      title: newDeckTitle.trim(),
      description: newDeckDesc.trim(),
      categoryId: resolved.categoryId,
      programCategoryId: resolved.programCategoryId,
      courseCategoryId: resolved.courseCategoryId,
      topicCategoryId: resolved.topicCategoryId,
      parentDeckId: null,
      isMainDeck: true,
      coverIcon: 'style',
      sourceType: 'LOCAL',
      sourceUrl: null,
      isPinned: false,
      isFavorite: false,
      isArchived: false,
      sortOrder: collection?.decks.length ?? 0,
      createdAt: now,
      updatedAt: now,
      lastStudiedAt: null,
      deletedAt: null,
    };
    commit((prev) => {
      const next = { ...prev, decks: [...prev.decks, deck] };
      return syncDetectedCategoriesIntoCollection(next, { nowMs: now });
    });
    setNewDeckTitle('');
    setNewDeckDesc('');
    setNewDeckProgramId('');
    setNewDeckCourseId('');
    setNewDeckCatId('');
    setShowCreateDeck(false);
    setRoute({ name: 'deck', deckId: deck.id });
    notify(`Created "${deck.title}"`);
  };

  const handleOpenQuickCardEditor = useCallback(() => {
    if (!collection) return;
    setQuickCardDraftPreview(buildUniqueQuickDeckTitle(collection.decks, new Date()));
    setShowQuickCardEditor(true);
  }, [collection]);

  const handleSaveQuickCard = useCallback(
    (card: CardEntity) => {
      if (!collection) return;
      const now = new Date();
      const previewTitle = buildUniqueQuickDeckTitle(collection.decks, now);
      commit((prev) => {
        const quickDeck = createQuickDeckEntity(prev.decks, now);
        const assignedCard: CardEntity = {
          ...card,
          deckId: quickDeck.id,
          categoryId: null,
          isFavorite: false,
          createdAt: now.getTime(),
          updatedAt: now.getTime(),
          deletedAt: null,
        };
        const nextDecks = [...prev.decks, quickDeck];
        return {
          ...prev,
          decks: nextDecks,
          cards: [...prev.cards, assignedCard],
          categorizationMetadata: markDecksUncategorized(
            prev.categorizationMetadata,
            [quickDeck.id],
            nextDecks,
            now.getTime(),
          ),
        };
      });
      setShowQuickCardEditor(false);
      notify(`Added flashcard to "${previewTitle}"`);
    },
    [collection, commit, notify],
  );

  const handleCreateSubdeck = useCallback(
    (parentDeck: DeckEntity, title: string, description: string) => {
      const now = Date.now();
      const subdeck: DeckEntity = {
        id: createUuid(),
        title,
        description,
        categoryId: parentDeck.categoryId,
        programCategoryId: parentDeck.programCategoryId ?? null,
        courseCategoryId: parentDeck.courseCategoryId ?? null,
        topicCategoryId: parentDeck.topicCategoryId ?? null,
        parentDeckId: parentDeck.id,
        isMainDeck: false,
        coverIcon: 'style',
        sourceType: 'LOCAL',
        sourceUrl: null,
        isPinned: false,
        isFavorite: false,
        isArchived: false,
        sortOrder: collection?.decks.length ?? 0,
        createdAt: now,
        updatedAt: now,
        lastStudiedAt: null,
        deletedAt: null,
      };
      commit((prev) => {
        const next = {
          ...prev,
          decks: [
            ...prev.decks.map((d) =>
              d.id === parentDeck.id ? { ...d, isMainDeck: true, updatedAt: now } : d,
            ),
            subdeck,
          ],
        };
        return syncDetectedCategoriesIntoCollection(next, { nowMs: now });
      });
      notify(`Created subdeck "${subdeck.title}"`);
    },
    [collection?.decks.length, commit, notify],
  );

  const handleEditDeck = useCallback(
    (deckId: string, title: string, description: string) => {
      const now = Date.now();
      commit((prev) => {
        const next = {
          ...prev,
          decks: prev.decks.map((d) =>
            d.id === deckId ? { ...d, title, description, updatedAt: now } : d,
          ),
        };
        return syncDetectedCategoriesIntoCollection(next, {
          nowMs: now,
          forceAutoRedetect: true,
        });
      });
      notify('Deck updated');
    },
    [commit, notify],
  );

  const handleCategorizeDeck = useCallback(
    (
      deckId: string,
      assignment: {
        programCategoryId: string | null;
        courseCategoryId: string | null;
        topicCategoryId: string | null;
        categoryId: string | null;
      },
      manualHierarchy?: ManualCategorizationInput | null,
      parentMove?: { newParentDeckId: string | null; updateParentDeck: boolean },
    ) => {
      const now = Date.now();
      commit((prev) => {
        const activeDecks = prev.decks.filter((d) => !d.deletedAt);
        const canApplyParentMove = Boolean(
          parentMove?.updateParentDeck &&
            !wouldCreateDeckCycle(deckId, parentMove.newParentDeckId, activeDecks),
        );
        const targetParentId = canApplyParentMove ? (parentMove?.newParentDeckId ?? null) : null;

        const updatedCollection: RushCollection = {
          ...prev,
          decks: prev.decks.map((d) => {
            if (d.id === deckId) {
              return {
                ...d,
                programCategoryId: assignment.programCategoryId,
                courseCategoryId: assignment.courseCategoryId,
                topicCategoryId: assignment.topicCategoryId,
                categoryId: assignment.categoryId,
                parentDeckId: canApplyParentMove ? targetParentId : d.parentDeckId,
                isMainDeck: canApplyParentMove
                  ? targetParentId === null
                    ? true
                    : false
                  : d.isMainDeck,
                updatedAt: now,
              };
            }
            if (canApplyParentMove && targetParentId && d.id === targetParentId) {
              return { ...d, isMainDeck: true, updatedAt: now };
            }
            return d;
          }),
        };
        const categorizationMetadata = manualHierarchy
          ? setManualDeckCategorization(updatedCollection, deckId, manualHierarchy, now)
          : resetDeckCategorizationToAuto(updatedCollection, deckId, now);
        return syncDetectedCategoriesIntoCollection(
          {
            ...updatedCollection,
            categorizationMetadata,
          },
          { nowMs: now },
        );
      });
      notify('Deck categorization saved');
    },
    [commit, notify],
  );

  const handleConfirmDeckHierarchy = useCallback(
    (deckId: string) => {
      commit((prev) => ({
        ...prev,
        categorizationMetadata: confirmDeckCategorization(prev, deckId),
      }));
      notify('Categorization confirmed');
    },
    [commit, notify],
  );

  const handleResetDeckHierarchy = useCallback(
    (deckId: string) => {
      const now = Date.now();
      commit((prev) => {
        const nextMeta = resetDeckCategorizationToAuto(prev, deckId, now);
        return syncDetectedCategoriesIntoCollection(
          { ...prev, categorizationMetadata: nextMeta },
          { nowMs: now },
        );
      });
      notify('Automatic hierarchy applied');
    },
    [commit, notify],
  );

  const handleUncategorizeDeck = useCallback(
    (deckId: string) => {
      const now = Date.now();
      commit((prev) => {
        const clearedDecks = prev.decks.map((d) =>
          d.id === deckId
            ? {
                ...d,
                categoryId: null,
                programCategoryId: null,
                courseCategoryId: null,
                topicCategoryId: null,
                updatedAt: now,
              }
            : d,
        );
        const cleared = { ...prev, decks: clearedDecks };
        return {
          ...cleared,
          categorizationMetadata: uncategorizeDeck(cleared, deckId, now),
        };
      });
      notify('Category removed');
    },
    [commit, notify],
  );

  const handleSetDeckAsNormal = useCallback(
    (deckId: string) => {
      const now = Date.now();
      commit((prev) => {
        const clearedDecks = prev.decks.map((d) =>
          d.id === deckId
            ? {
                ...d,
                categoryId: null,
                programCategoryId: null,
                courseCategoryId: null,
                topicCategoryId: null,
                updatedAt: now,
              }
            : d,
        );
        const cleared = { ...prev, decks: clearedDecks };
        return {
          ...cleared,
          categorizationMetadata: setDeckAsNormal(cleared, deckId, now),
        };
      });
      notify('Set as normal deck');
    },
    [commit, notify],
  );

  const handleCreateCategoryForDeck = useCallback(
    (deckId: string, name: string) => {
      const cleanName = name.trim();
      if (!cleanName) return;
      const now = Date.now();
      commit((prev) => {
        const target = inferCategoryTargetForDeck(
          deckId,
          prev.decks,
          prev.categories,
          prev.categorizationMetadata,
        );
        const existingMatch = prev.categories.find(
          (c) =>
            !c.deletedAt &&
            c.level === target.level &&
            (c.parentCategoryId ?? null) === (target.parentCategoryId ?? null) &&
            c.name.trim().toLowerCase() === cleanName.toLowerCase(),
        );
        const cat: CategoryEntity = existingMatch ?? {
          id: createUuid(),
          name: cleanName,
          parentCategoryId: target.level === 'PROGRAM' ? null : target.parentCategoryId,
          level: target.level,
          description: '',
          colorHex: '#A53860',
          sortOrder: prev.categories.length,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        };
        const nextCategories = existingMatch ? prev.categories : [...prev.categories, cat];
        const catsById = new Map(nextCategories.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
        const resolved = resolveDeckCategorizationIds(
          {
            categoryId: cat.id,
            programCategoryId: cat.level === 'PROGRAM' ? cat.id : null,
            courseCategoryId: cat.level === 'COURSE' ? cat.id : null,
            topicCategoryId: cat.level === 'TOPIC' ? cat.id : null,
          },
          catsById,
        );
        const updatedCollection: RushCollection = {
          ...prev,
          categories: nextCategories,
          decks: prev.decks.map((d) =>
            d.id === deckId
              ? {
                  ...d,
                  categoryId: resolved.categoryId,
                  programCategoryId: resolved.programCategoryId,
                  courseCategoryId: resolved.courseCategoryId,
                  topicCategoryId: resolved.topicCategoryId,
                  updatedAt: now,
                }
              : d,
          ),
        };
        const nextMeta = resetDeckCategorizationToAuto(updatedCollection, deckId, now);
        return syncDetectedCategoriesIntoCollection(
          { ...updatedCollection, categorizationMetadata: nextMeta },
          { nowMs: now },
        );
      });
      notify(`Created category "${cleanName}"`);
    },
    [commit, notify],
  );

  const handleCreateCategoryQuick = useCallback(
    (name: string, level: CategoryLevel, parentId: string | null): CategoryEntity => {
      const now = Date.now();
      const cat: CategoryEntity = {
        id: createUuid(),
        name,
        parentCategoryId: level === 'PROGRAM' ? null : parentId,
        level,
        description: '',
        colorHex: '#A53860',
        sortOrder: collection?.categories.length ?? 0,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      commit((prev) => ({ ...prev, categories: [...prev.categories, cat] }));
      notify(`Created ${level.toLowerCase()} "${cat.name}"`);
      return cat;
    },
    [collection?.categories.length, commit, notify],
  );

  const handleToggleFavoriteDeck = useCallback(
    (deckId: string) => {
      const now = Date.now();
      commit((prev) => ({
        ...prev,
        decks: prev.decks.map((d) =>
          d.id === deckId ? { ...d, isFavorite: !d.isFavorite, updatedAt: now } : d,
        ),
      }));
    },
    [commit],
  );

  const handleTogglePinDeck = useCallback(
    (deckId: string) => {
      const now = Date.now();
      commit((prev) => ({
        ...prev,
        decks: prev.decks.map((d) =>
          d.id === deckId ? { ...d, isPinned: !d.isPinned, updatedAt: now } : d,
        ),
      }));
    },
    [commit],
  );

  const handleTogglePinCategory = useCallback(
    (categoryId: string) => {
      const now = Date.now();
      commit((prev) => ({
        ...prev,
        categories: prev.categories.map((c) =>
          c.id === categoryId ? { ...c, isPinned: !c.isPinned, updatedAt: now } : c,
        ),
      }));
    },
    [commit],
  );

  const handleMoveDecks = useCallback(
    (deckIds: readonly string[], targetParentId: string | null) => {
      const now = Date.now();
      const movingSet = new Set(deckIds);
      commit((prev) => {
        const activeDecks = prev.decks.filter((d) => !d.deletedAt);
        const safeMoving = deckIds.filter(
          (id) => !wouldCreateDeckCycle(id, targetParentId, activeDecks),
        );
        if (safeMoving.length === 0) return prev;
        const safeSet = new Set(safeMoving);
        const next = {
          ...prev,
          decks: prev.decks.map((d) => {
            if (safeSet.has(d.id)) {
              return {
                ...d,
                parentDeckId: targetParentId,
                isMainDeck: targetParentId === null ? d.isMainDeck : false,
                updatedAt: now,
              };
            }
            if (targetParentId && d.id === targetParentId && !movingSet.has(d.id)) {
              return { ...d, isMainDeck: true, updatedAt: now };
            }
            return d;
          }),
        };
        return syncDetectedCategoriesIntoCollection(next, { nowMs: now });
      });
      notify(`Moved ${deckIds.length === 1 ? 'deck' : `${deckIds.length} decks`}`);
    },
    [commit, notify],
  );

  const handleDeleteDecks = useCallback(
    (deckIds: readonly string[]) => {
      const now = Date.now();
      let deletedDeckIds: string[] = [];
      let deletedCardIds: string[] = [];
      let deletedNoteIds: string[] = [];
      commit((prev) => {
        const activeDecks = prev.decks.filter((d) => !d.deletedAt);
        const toDelete = new Set<string>();
        for (const rootId of deckIds) {
          for (const did of collectDescendantDeckIds(rootId, activeDecks, { includeArchived: true })) {
            toDelete.add(did);
          }
        }
        deletedDeckIds = prev.decks
          .filter((d) => toDelete.has(d.id) && d.deletedAt == null)
          .map((d) => d.id);
        deletedCardIds = prev.cards
          .filter((c) => toDelete.has(c.deckId) && c.deletedAt == null)
          .map((c) => c.id);
        deletedNoteIds = prev.deckNotes
          .filter((n) => toDelete.has(n.deckId) && n.deletedAt == null)
          .map((n) => n.id);
        return {
          ...prev,
          decks: prev.decks.map((d) =>
            toDelete.has(d.id) && d.deletedAt == null ? { ...d, deletedAt: now, updatedAt: now } : d,
          ),
          cards: prev.cards.map((c) =>
            toDelete.has(c.deckId) && c.deletedAt == null ? { ...c, deletedAt: now, updatedAt: now } : c,
          ),
          deckNotes: prev.deckNotes.map((n) =>
            toDelete.has(n.deckId) && n.deletedAt == null ? { ...n, deletedAt: now, updatedAt: now } : n,
          ),
        };
      });
      notify(
        `Moved ${deckIds.length === 1 ? 'deck' : `${deckIds.length} decks`} to Trash`,
        () => {
          const restoredAt = Math.max(Date.now(), now + 1);
          const dSet = new Set(deletedDeckIds);
          const cSet = new Set(deletedCardIds);
          const nSet = new Set(deletedNoteIds);
          commit((prev) => ({
            ...prev,
            decks: prev.decks.map((d) =>
              dSet.has(d.id) && d.deletedAt === now
                ? { ...d, deletedAt: null, updatedAt: Math.max(d.updatedAt, restoredAt) }
                : d,
            ),
            cards: prev.cards.map((c) =>
              cSet.has(c.id) && c.deletedAt === now
                ? {
                    ...c,
                    deletedAt: null,
                    updatedAt: Math.max(c.updatedAt, restoredAt),
                    contentUpdatedAt: Math.max(c.contentUpdatedAt ?? 0, restoredAt),
                  }
                : c,
            ),
            deckNotes: prev.deckNotes.map((n) =>
              nSet.has(n.id) && n.deletedAt === now
                ? { ...n, deletedAt: null, updatedAt: Math.max(n.updatedAt, restoredAt) }
                : n,
            ),
          }));
          notify('Restored from Trash');
        },
      );
    },
    [commit, notify],
  );

  const handleRestoreCategorySnapshot = useCallback(
    (snapshot: CategoryBatchDeletionSnapshot) => {
      const current = collectionRef.current;
      if (!current) return;
      const now = Date.now();
      const res = restoreCategoriesBatchSnapshot(current, snapshot, now);
      commit(() => res.nextCollection);
      setCategoryUndoStack((stack) => stack.filter((entry) => entry !== snapshot));
      if (res.restoredCount === 1 && snapshot.deletedCategories.length === 1) {
        notify(`Restored "${snapshot.deletedCategories[0].name}"`);
      } else if (res.restoredCount > 0) {
        notify(`Restored ${res.restoredCount} categories`);
      } else {
        notify('Categories already restored');
      }
    },
    [commit, notify],
  );

  const handleDeleteCategoriesBatch = useCallback(
    (ids: readonly string[]) => {
      const current = collectionRef.current;
      if (!current || ids.length === 0) return;
      const now = Date.now();
      const result = deleteCategoriesBatchSafely(current, ids, now);
      if (result.deletedCategories.length === 0) return;

      let summaryMsg = 'Category removed';
      if (result.deletedCategories.length === 1) {
        const single = result.deletedCategories[0];
        const childPart =
          result.reparentedChildCount > 0
            ? `; ${result.reparentedChildCount} child category(ies) moved up`
            : '';
        summaryMsg = `Deleted "${single.name}". ${result.affectedDeckCount} deck(s) kept${childPart}.`;
      } else {
        const childPart =
          result.reparentedChildCount > 0
            ? `; ${result.reparentedChildCount} child category(ies) moved up`
            : '';
        summaryMsg = `Deleted ${result.deletedCategories.length} categories. ${result.affectedDeckCount} deck(s) and all flashcards kept${childPart}.`;
      }

      commit(() => result.nextCollection);
      if (result.snapshot) {
        const snap = result.snapshot;
        setCategoryUndoStack((stack) => [...stack.slice(-19), snap]);
        notify(summaryMsg, () => handleRestoreCategorySnapshot(snap));
      } else {
        notify(summaryMsg);
      }
    },
    [commit, handleRestoreCategorySnapshot, notify],
  );

  const handleDeleteCategory = useCallback(
    (id: string) => {
      handleDeleteCategoriesBatch([id]);
    },
    [handleDeleteCategoriesBatch],
  );

  const handleRestoreCategories = useCallback(() => {
    if (categoryUndoStack.length > 0) {
      const latest = categoryUndoStack[categoryUndoStack.length - 1];
      handleRestoreCategorySnapshot(latest);
      return;
    }
    const current = collectionRef.current;
    if (!current) return;
    const now = Date.now();
    const res = restoreLatestDeletedCategoriesBatch(current, now);
    if (res.restoredCategories.length > 0) {
      commit(() => res.nextCollection);
    }
    if (res.restoredCategories.length === 1) {
      notify(`Restored "${res.restoredCategories[0].name}"`);
    } else if (res.restoredCategories.length > 1) {
      notify(`Restored ${res.restoredCategories.length} categories`);
    } else {
      notify('No deleted categories to restore');
    }
  }, [categoryUndoStack, commit, handleRestoreCategorySnapshot, notify]);

  const [reviewTxStack, setReviewTxStack] = useState<ReversibleReviewTransaction[]>(() =>
    loadPersistedReviewTransactions(),
  );
  const [revertRestoreToken, setRevertRestoreToken] = useState<RevertRestoreToken | null>(null);
  const [cramPassId, setCramPassId] = useState<string>(() => createUuid());

  const handleRecordMcqJudgment = useCallback(
    (cardId: string, judgment: 'RIGHT' | 'WRONG', ctx: McqJudgmentContext): string | null => {
      const currentCollection = collectionRef.current ?? collection;
      if (!currentCollection) return null;
      const now = Date.now();
      const target = currentCollection.cards.find((c) => c.id === cardId);
      if (!target) return null;
      const deck = currentCollection.decks.find((d) => d.id === target.deckId);
      const txId = createUuid();
      const preCard = ctx.preJudgmentCardSnapshot ?? target;
      const effectiveMode = route.name === 'review' ? route.mode : 'CRAM';
      const updatedCard: CardEntity = {
        ...target,
        typeMetadataJson: ctx.nextTypeMetadataJson,
        contentUpdatedAt:
          target.contentUpdatedAt && target.contentUpdatedAt > 0
            ? target.contentUpdatedAt
            : target.updatedAt,
        lastCramStudiedAt: effectiveMode === 'CRAM' ? now : target.lastCramStudiedAt,
        updatedAt: now,
      };

      commit((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === cardId ? updatedCard : c)),
      }));

      setReviewTxStack((prev) => {
        const activePrev = prev.filter((t) => t.revertedAt == null);
        const base = ctx.previousPendingTxId
          ? activePrev.filter((t) => t.txId !== ctx.previousPendingTxId)
          : activePrev;
        const next: ReversibleReviewTransaction[] = [
          ...base,
          {
            txId,
            deckId: target.deckId,
            parentDeckId: deck?.parentDeckId ?? null,
            mode: effectiveMode,
            filter: route.name === 'review' ? route.filter : 'MCQ',
            cardId,
            cardIndex: ctx.cardIndex,
            previousCompletedCount: ctx.completedCount,
            newCompletedCount: ctx.completedCount,
            previousCardSnapshot: { ...preCard },
            updatedCardSnapshot: { ...updatedCard },
            previousDeckLastStudiedAt: deck?.lastStudiedAt ?? null,
            newDeckLastStudiedAt: deck?.lastStudiedAt ?? null,
            createdHistoryEntryId: null,
            createdHistoryEntry: null,
            replacedHistoryEntryId: null,
            previousSelectedChoices: [...ctx.selectedChoices],
            previousJudgment: ctx.previousJudgment,
            newJudgment: judgment,
            previousCramEvaluation: ctx.previousJudgment,
            previousCramDifficulty: preCard.cramDifficulty,
            advancesCard: false,
            sessionPassId: effectiveMode === 'CRAM' ? cramPassId : undefined,
            recordedAt: now,
            synced: false,
            revertedAt: null,
          },
        ].slice(-MAX_REVIEW_TRANSACTIONS);
        savePersistedReviewTransactions(next);
        return next;
      });
      return txId;
    },
    [collection, commit, cramPassId, route],
  );

  const handleRateCard = (
    cardId: string,
    rating: ReviewRating,
    reviewType: ReviewType = 'SCHEDULED',
    ctx?: ReviewSubmissionContext,
    studyFilter?: StudyCardFilter,
  ) => {
    const currentCollection = collectionRef.current ?? collection;
    if (!currentCollection) return;
    const target = currentCollection.cards.find((c) => c.id === cardId);
    if (!target) return;
    const deck = currentCollection.decks.find((d) => d.id === target.deckId);
    const now = Date.now();
    const txId = createUuid();
    const historyId = createUuid();
    const activeScheduling = sanitizeRecallSchedulingSettings(currentCollection.settings.schedulingSettings);
    const resolvedWeights = resolveEffectiveFsrsWeights(currentCollection.fsrsParameterSets);
    const outcome = scheduleRecallCard(target, rating, now, activeScheduling, resolvedWeights.weights);
    const nextCard: CardEntity = outcome.updatedCard;

    const preSnapshot = ctx?.preJudgmentCardSnapshot
      ? { ...ctx.preJudgmentCardSnapshot }
      : { ...target };

    const effectiveFilter: StudyCardFilter =
      studyFilter ??
      (resolveEffectiveCardType(target) === 'MULTIPLE_CHOICE' ? 'MCQ' : 'FLASHCARDS');

    const elapsedSincePrev = now - lastReviewEventAtRef.current;
    lastReviewEventAtRef.current = now;
    const measuredDurationMs =
      elapsedSincePrev >= 250 && elapsedSincePrev <= 300_000 ? elapsedSincePrev : 0;

    const createdHistoryEntry = {
      id: historyId,
      cardId,
      deckId: target.deckId,
      rating,
      previousIntervalDays: target.intervalDays,
      newIntervalDays: outcome.intervalDays,
      dueAt: outcome.dueAt,
      difficultyAfter: nextCard.difficulty,
      stabilityAfter: nextCard.stability,
      reviewedAt: now,
      reviewedLocalDate: formatLocalDateKey(new Date(now)),
      sessionId: reviewSessionIdRef.current,
      durationMs: measuredDurationMs,
      deletedAt: null,
      reviewType,
      schedulerVersion: !activeScheduling.fsrsEnabled
        ? SM2_FALLBACK_SCHEDULER_VERSION
        : resolvedWeights.activeSet && !resolvedWeights.usedDefaultWeights
          ? resolvedWeights.activeSet.schedulerVersion
          : DEFAULT_SCHEDULER_VERSION,
      parameterSetId: !activeScheduling.fsrsEnabled
        ? SM2_FALLBACK_PARAMETER_SET_ID
        : resolvedWeights.activeSet && !resolvedWeights.usedDefaultWeights
          ? resolvedWeights.activeSet.parameterSetId
          : DEFAULT_PARAMETER_SET_ID,
    };

    const txToPush: ReversibleReviewTransaction = {
      txId,
      deckId: target.deckId,
      parentDeckId: deck?.parentDeckId ?? null,
      mode: reviewType === 'CRAM' ? 'CRAM' : 'RECALL',
      filter: effectiveFilter,
      cardId,
      cardIndex: ctx?.cardIndex ?? 0,
      previousCompletedCount: ctx?.completedCount ?? 0,
      newCompletedCount: (ctx?.completedCount ?? 0) + 1,
      previousCardSnapshot: preSnapshot,
      updatedCardSnapshot: { ...nextCard },
      previousDeckLastStudiedAt: deck?.lastStudiedAt ?? null,
      newDeckLastStudiedAt: now,
      createdHistoryEntryId: historyId,
      createdHistoryEntry,
      replacedHistoryEntryId: null,
      previousSelectedChoices: [...(ctx?.selectedChoices ?? [])],
      previousJudgment: ctx?.pendingEvidenceTxId ? null : (ctx?.judgment ?? null),
      newJudgment: ctx?.judgment ?? null,
      previousCramEvaluation: ctx?.pendingEvidenceTxId ? null : (ctx?.judgment ?? null),
      previousCramDifficulty: preSnapshot.cramDifficulty,
      advancesCard: true,
      recordedAt: now,
      synced: false,
      revertedAt: null,
    };

    commit((prev) => ({
      ...prev,
      cards: prev.cards.map((c) => (c.id === cardId ? nextCard : c)),
      decks: prev.decks.map((d) => (d.id === target.deckId ? { ...d, lastStudiedAt: now } : d)),
      reviewHistory: [...prev.reviewHistory, createdHistoryEntry],
    }));

    setReviewTxStack((prev) => {
      const activePrev = prev.filter((t) => t.revertedAt == null);
      const base = ctx?.pendingEvidenceTxId
        ? activePrev.filter((t) => t.txId !== ctx.pendingEvidenceTxId)
        : activePrev;
      const next = [...base, txToPush].slice(-MAX_REVIEW_TRANSACTIONS);
      savePersistedReviewTransactions(next);
      return next;
    });
  };

  const handleTagCram = (
    cardId: string,
    difficulty: CramDifficulty,
    ctx?: ReviewSubmissionContext,
    studyFilter?: StudyCardFilter,
  ) => {
    const currentCollection = collectionRef.current ?? collection;
    if (!currentCollection) return;
    const target = currentCollection.cards.find((c) => c.id === cardId);
    if (!target) return;
    const deck = currentCollection.decks.find((d) => d.id === target.deckId);
    const now = Date.now();
    const txId = createUuid();
    const frozenContentUpdatedAt =
      target.contentUpdatedAt && target.contentUpdatedAt > 0
        ? target.contentUpdatedAt
        : target.updatedAt && target.updatedAt > 0
          ? target.updatedAt
          : target.createdAt;
    const nextCard: CardEntity = {
      ...target,
      cramDifficulty: difficulty,
      cramReviewCount: target.cramReviewCount + 1,
      lastCramStudiedAt: now,
      contentUpdatedAt: frozenContentUpdatedAt,
      updatedAt: now,
    };
    const preSnapshot = ctx?.preJudgmentCardSnapshot
      ? { ...ctx.preJudgmentCardSnapshot }
      : { ...target };

    const effectiveFilter: StudyCardFilter =
      studyFilter ??
      (resolveEffectiveCardType(target) === 'MULTIPLE_CHOICE' ? 'MCQ' : 'FLASHCARDS');

    const txToPush: ReversibleReviewTransaction = {
      txId,
      deckId: target.deckId,
      parentDeckId: deck?.parentDeckId ?? null,
      mode: 'CRAM',
      filter: effectiveFilter,
      cardId,
      cardIndex: ctx?.cardIndex ?? 0,
      previousCompletedCount: ctx?.completedCount ?? 0,
      newCompletedCount: (ctx?.completedCount ?? 0) + 1,
      previousCardSnapshot: preSnapshot,
      updatedCardSnapshot: { ...nextCard },
      previousDeckLastStudiedAt: deck?.lastStudiedAt ?? null,
      newDeckLastStudiedAt: deck?.lastStudiedAt ?? null,
      createdHistoryEntryId: null,
      createdHistoryEntry: null,
      replacedHistoryEntryId: null,
      previousSelectedChoices: [...(ctx?.selectedChoices ?? [])],
      previousJudgment: ctx?.pendingEvidenceTxId ? null : (ctx?.judgment ?? null),
      newJudgment: ctx?.judgment ?? null,
      previousCramEvaluation: ctx?.pendingEvidenceTxId ? null : (ctx?.judgment ?? null),
      previousCramDifficulty: preSnapshot.cramDifficulty,
      advancesCard: true,
      sessionPassId: cramPassId,
      recordedAt: now,
      synced: false,
      revertedAt: null,
    };

    commit((prev) => ({
      ...prev,
      cards: prev.cards.map((c) => (c.id === cardId ? nextCard : c)),
    }));

    setReviewTxStack((prev) => {
      const activePrev = prev.filter((t) => t.revertedAt == null);
      const base = ctx?.pendingEvidenceTxId
        ? activePrev.filter((t) => t.txId !== ctx.pendingEvidenceTxId)
        : activePrev;
      const next = [...base, txToPush].slice(-MAX_REVIEW_TRANSACTIONS);
      savePersistedReviewTransactions(next);
      return next;
    });
  };

  const handleRevertLastReview = useCallback(
    (
      scopeDeckId?: string,
      activeScopeDeckIds?: Set<string>,
      activeMode?: 'RECALL' | 'CRAM',
      activeFilter?: StudyCardFilter,
      allowedCardIds?: Set<string>,
    ) => {
      const targetIdx = findLatestRevertibleTransactionIndex(reviewTxStack, {
        scopeDeckIds: activeScopeDeckIds,
        mode: activeMode,
        filter: activeFilter,
        allowedCardIds,
        sessionPassId: activeMode === 'CRAM' ? cramPassId : undefined,
      });
      if (targetIdx === -1) {
        notify('Nothing to revert');
        return;
      }
      const tx = reviewTxStack[targetIdx];
      const maxExistingRevertedAt = reviewTxStack.reduce(
        (acc, t) => (t.revertedAt != null && t.revertedAt > acc ? t.revertedAt : acc),
        0,
      );
      const now = Math.max(Date.now(), maxExistingRevertedAt + 1);

      const liveCards = collectionRef.current?.cards ?? [];
      const liveHistory = collectionRef.current?.reviewHistory ?? [];
      const previewRolled = applyReversibleReviewRollback(tx, liveCards, liveHistory, now);
      const mergedRestoredCard =
        previewRolled.cards.find((c) => c.id === tx.cardId) ?? { ...tx.previousCardSnapshot };

      commit((prev) => {
        const rolled = applyReversibleReviewRollback(tx, prev.cards, prev.reviewHistory, now);
        if (rolled.alreadyReverted) return prev;
        return {
          ...prev,
          cards: rolled.cards,
          reviewHistory: rolled.reviewHistory,
          decks: prev.decks.map((d) =>
            d.id === tx.deckId ? { ...d, lastStudiedAt: tx.previousDeckLastStudiedAt } : d,
          ),
        };
      });

      setReviewTxStack((prev) => {
        const next = prev.map((t) => (t.txId === tx.txId ? { ...t, revertedAt: now } : t));
        savePersistedReviewTransactions(next);
        return next;
      });

      setRevertRestoreToken({
        tokenId: createUuid(),
        direction: 'UNDO',
        advancesCard: false,
        scopeDeckId,
        mode: activeMode ?? tx.mode,
        filter: activeFilter ?? tx.filter,
        cardId: tx.cardId,
        cardIndex: tx.cardIndex,
        completedCount: tx.previousCompletedCount,
        selectedChoices: [...tx.previousSelectedChoices],
        judgment: tx.previousJudgment,
        restoredCard: { ...mergedRestoredCard },
      });
      notify('Reverted last action');
    },
    [commit, cramPassId, notify, reviewTxStack],
  );

  const handleRedoLastReview = useCallback(
    (
      scopeDeckId?: string,
      activeScopeDeckIds?: Set<string>,
      activeMode?: 'RECALL' | 'CRAM',
      activeFilter?: StudyCardFilter,
      allowedCardIds?: Set<string>,
    ) => {
      const targetIdx = findLatestRedoableTransactionIndex(reviewTxStack, {
        scopeDeckIds: activeScopeDeckIds,
        mode: activeMode,
        filter: activeFilter,
        allowedCardIds,
        sessionPassId: activeMode === 'CRAM' ? cramPassId : undefined,
      });
      if (targetIdx === -1) {
        notify('Nothing to redo');
        return;
      }
      const tx = reviewTxStack[targetIdx];
      const now = Date.now();
      const freshHistoryId = tx.createdHistoryEntryId ? createUuid() : undefined;
      const sourceEntry =
        tx.createdHistoryEntry ??
        (tx.createdHistoryEntryId
          ? (collectionRef.current?.reviewHistory.find((h) => h.id === tx.createdHistoryEntryId) ??
            null)
          : null);
      const nextRedoneHistoryEntry =
        freshHistoryId && sourceEntry
          ? (() => {
              const { revertedTxId: _ignored, ...clean } = sourceEntry as typeof sourceEntry & {
                revertedTxId?: string;
              };
              return { ...clean, id: freshHistoryId, deletedAt: null };
            })()
          : tx.createdHistoryEntry ?? null;

      const liveCards = collectionRef.current?.cards ?? [];
      const liveHistory = collectionRef.current?.reviewHistory ?? [];
      const previewRedone = applyReversibleReviewRedo(
        tx,
        liveCards,
        liveHistory,
        now,
        freshHistoryId,
      );
      const mergedRedoneCard =
        previewRedone.cards.find((c) => c.id === tx.cardId) ?? { ...tx.updatedCardSnapshot };

      commit((prev) => {
        const redone = applyReversibleReviewRedo(
          tx,
          prev.cards,
          prev.reviewHistory,
          now,
          freshHistoryId,
        );
        if (redone.alreadyActive) return prev;
        return {
          ...prev,
          cards: redone.cards,
          reviewHistory: redone.reviewHistory,
          decks: prev.decks.map((d) =>
            d.id === tx.deckId
              ? { ...d, lastStudiedAt: tx.newDeckLastStudiedAt ?? tx.recordedAt }
              : d,
          ),
        };
      });

      setReviewTxStack((prev) => {
        const next = prev.map((t) =>
          t.txId === tx.txId
            ? {
                ...t,
                revertedAt: null,
                createdHistoryEntryId:
                  freshHistoryId && nextRedoneHistoryEntry
                    ? freshHistoryId
                    : t.createdHistoryEntryId,
                createdHistoryEntry: nextRedoneHistoryEntry,
              }
            : t,
        );
        savePersistedReviewTransactions(next);
        return next;
      });

      setRevertRestoreToken({
        tokenId: createUuid(),
        direction: 'REDO',
        advancesCard: tx.advancesCard ?? tx.createdHistoryEntryId != null,
        scopeDeckId,
        mode: activeMode ?? tx.mode,
        filter: activeFilter ?? tx.filter,
        cardId: tx.cardId,
        cardIndex: tx.cardIndex,
        completedCount: tx.newCompletedCount ?? tx.previousCompletedCount,
        selectedChoices: [...tx.previousSelectedChoices],
        judgment: tx.newJudgment !== undefined ? tx.newJudgment : tx.previousJudgment,
        restoredCard: { ...mergedRedoneCard },
      });
      notify('Redid action');
    },
    [commit, cramPassId, notify, reviewTxStack],
  );

  // Compute active reviewer scope once so main toolbar Revert/Redo and keyboard shortcuts stay in sync.
  const activeReviewScope = (() => {
    if (!collection || route.name !== 'review') return null;
    const deck = collection.decks.find((d) => !d.deletedAt && d.id === route.deckId);
    if (!deck) return null;
    const scopeIds = new Set(collectDescendantDeckIds(deck.id, collection.decks));
    const scopedCards = collection.cards.filter((c) => !c.deletedAt && scopeIds.has(c.deckId));
    const allowedCardIds = new Set(
      scopedCards
        .filter((c) => {
          const eff = resolveEffectiveCardType(c);
          return route.filter === 'MCQ' ? eff === 'MULTIPLE_CHOICE' : eff !== 'MULTIPLE_CHOICE';
        })
        .map((c) => c.id),
    );
    const activePassId = route.mode === 'CRAM' ? cramPassId : undefined;
    const canRevert =
      findLatestRevertibleTransactionIndex(reviewTxStack, {
        scopeDeckIds: scopeIds,
        mode: route.mode,
        filter: route.filter,
        allowedCardIds,
        sessionPassId: activePassId,
      }) !== -1;
    const canRedo =
      findLatestRedoableTransactionIndex(reviewTxStack, {
        scopeDeckIds: scopeIds,
        mode: route.mode,
        filter: route.filter,
        allowedCardIds,
        sessionPassId: activePassId,
      }) !== -1;
    return {
      deck,
      scopeIds,
      scopedCards,
      allowedCardIds,
      mode: route.mode,
      filter: route.filter,
      canRevert,
      canRedo,
    };
  })();

  useEffect(() => {
    if (!activeReviewScope) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl &&
        (targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA' ||
          targetEl.isContentEditable)
      ) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (activeReviewScope.canRevert) {
          e.preventDefault();
          handleRevertLastReview(
            activeReviewScope.deck.id,
            activeReviewScope.scopeIds,
            activeReviewScope.mode,
            activeReviewScope.filter,
            activeReviewScope.allowedCardIds,
          );
        }
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        if (activeReviewScope.canRedo) {
          e.preventDefault();
          handleRedoLastReview(
            activeReviewScope.deck.id,
            activeReviewScope.scopeIds,
            activeReviewScope.mode,
            activeReviewScope.filter,
            activeReviewScope.allowedCardIds,
          );
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeReviewScope, handleRedoLastReview, handleRevertLastReview]);

  if (!collection) {
    return (
      <div className="min-h-screen flex items-center justify-center rush-backdrop text-sm">
        Loading RUSH...
      </div>
    );
  }

  const navItems: { id: Route['name']; label: string; icon: React.ReactNode }[] = [
    { id: 'home', label: 'Decks', icon: <Home className="w-4 h-4" /> },
    { id: 'statistics', label: 'Statistics', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'categories', label: 'Categories', icon: <FolderTree className="w-4 h-4" /> },
    { id: 'search', label: 'Search', icon: <Search className="w-4 h-4" /> },
    { id: 'export', label: 'Export', icon: <Download className="w-4 h-4" /> },
    { id: 'import', label: 'Import', icon: <Upload className="w-4 h-4" /> },
    { id: 'trash', label: 'Trash', icon: <Trash2 className="w-4 h-4" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
  ];

  const isNavActive = (id: Route['name']) => {
    if (id === 'home' && (route.name === 'home' || route.name === 'deck' || route.name === 'notes' || route.name === 'review')) {
      return true;
    }
    return route.name === id;
  };

  const renderHome = () => (
    <HomeView
      collection={collection}
      onOpenDeck={(id) => setRoute({ name: 'deck', deckId: id })}
      onOpenDeckNotes={(id) => setRoute({ name: 'notes', deckId: id })}
      onCreateDeck={() => setShowCreateDeck(true)}
      onExportDeck={(id) => setRoute({ name: 'export', preselectedDeckId: id })}
      onToggleFavoriteDeck={handleToggleFavoriteDeck}
      onTogglePinDeck={handleTogglePinDeck}
      onEditDeck={handleEditDeck}
      onCategorizeDeck={handleCategorizeDeck}
      onConfirmDeckHierarchy={handleConfirmDeckHierarchy}
      onResetDeckHierarchy={handleResetDeckHierarchy}
      onUncategorizeDeck={handleUncategorizeDeck}
      onSetDeckAsNormal={handleSetDeckAsNormal}
      onCreateCategoryForDeck={handleCreateCategoryForDeck}
      onDeleteCategory={handleDeleteCategory}
      onCreateCategoryQuick={handleCreateCategoryQuick}
      onMoveDecks={handleMoveDecks}
      onDeleteDecks={handleDeleteDecks}
      onNavigate={(dest) => setRoute({ name: dest } as Route)}
    />
  );

  const renderMain = () => {
    if (route.name === 'statistics') {
      return (
        <StatisticsView
          collection={collection}
          onOpenDeck={(id) => setRoute({ name: 'deck', deckId: id })}
          onCategorizeDeck={(deck) => setGlobalCategorizingDeckId(deck.id)}
          onTogglePinDeck={handleTogglePinDeck}
          onTogglePinCategory={handleTogglePinCategory}
          onCreateCategory={handleCreateCategoryQuick}
        />
      );
    }

    if (route.name === 'deck') {
      const deck = collection.decks.find((d) => !d.deletedAt && d.id === route.deckId);
      if (!deck) {
        return renderHome();
      }
      return (
        <DeckDetailView
          deck={deck}
          allDecks={collection.decks}
          allCards={collection.cards}
          allCardImages={collection.cardImages}
          allNotes={collection.deckNotes}
          categories={collection.categories}
          categorizationMetadata={collection.categorizationMetadata}
          onBack={() => setRoute({ name: 'home' })}
          onOpenDeck={(id) => setRoute({ name: 'deck', deckId: id })}
          onOpenDeckNotes={(id) => setRoute({ name: 'notes', deckId: id })}
          onExportDeck={(id) => setRoute({ name: 'export', preselectedDeckId: id })}
          onStartStudy={(mode, filter) => {
            setRevertRestoreToken(null);
            if (mode === 'CRAM') {
              setCramPassId(createUuid());
            }
            setRoute({ name: 'review', deckId: deck.id, mode, filter });
          }}
          onAddCard={(card) => {
            const now = Date.now();
            const stamped: CardEntity = {
              ...card,
              contentUpdatedAt: card.contentUpdatedAt ?? now,
              fsrsStateUpdatedAt: card.fsrsStateUpdatedAt ?? 0,
            };
            commit((prev) => ({ ...prev, cards: [...prev.cards, stamped] }));
            notify('Card added');
          }}
          onUpdateCard={(card) => {
            const now = Date.now();
            const stamped: CardEntity = {
              ...card,
              updatedAt: now,
              contentUpdatedAt: now,
            };
            commit((prev) => ({
              ...prev,
              cards: prev.cards.map((c) => (c.id === card.id ? stamped : c)),
            }));
            notify('Card updated');
          }}
          onDeleteCard={(cardId) => {
            const deletedAt = Date.now();
            commit((prev) => ({
              ...prev,
              cards: prev.cards.map((c) =>
                c.id === cardId ? { ...c, deletedAt, updatedAt: deletedAt } : c,
              ),
            }));
            notify('Moved flashcard to Trash', () => {
              const restoredAt = Math.max(Date.now(), deletedAt + 1);
              commit((prev) => ({
                ...prev,
                cards: prev.cards.map((c) =>
                  c.id === cardId && c.deletedAt === deletedAt
                    ? {
                        ...c,
                        deletedAt: null,
                        updatedAt: Math.max(c.updatedAt, restoredAt),
                        contentUpdatedAt: Math.max(c.contentUpdatedAt ?? 0, restoredAt),
                      }
                    : c,
                ),
              }));
              notify('Flashcard restored');
            });
          }}
          onToggleFavoriteDeck={handleToggleFavoriteDeck}
          onTogglePinDeck={handleTogglePinDeck}
          onCreateSubdeck={handleCreateSubdeck}
          onEditDeck={handleEditDeck}
          onCategorizeDeck={handleCategorizeDeck}
          onConfirmDeckHierarchy={handleConfirmDeckHierarchy}
          onResetDeckHierarchy={handleResetDeckHierarchy}
          onUncategorizeDeck={handleUncategorizeDeck}
          onSetDeckAsNormal={handleSetDeckAsNormal}
          onCreateCategoryForDeck={handleCreateCategoryForDeck}
          onDeleteCategory={handleDeleteCategory}
          onCreateCategoryQuick={handleCreateCategoryQuick}
          onMoveDecks={handleMoveDecks}
          onDeleteDecks={handleDeleteDecks}
        />
      );
    }

    if (route.name === 'notes') {
      const deck = collection.decks.find((d) => !d.deletedAt && d.id === route.deckId);
      if (!deck) return renderHome();
      return (
        <DeckNotesView
          deck={deck}
          notes={collection.deckNotes.filter((n) => !n.deletedAt && n.deckId === deck.id)}
          onBack={() => setRoute({ name: 'deck', deckId: deck.id })}
          onAddNote={(note: DeckNoteEntity) => {
            commit((prev) => ({ ...prev, deckNotes: [...prev.deckNotes, note] }));
          }}
          onUpdateNote={(note: DeckNoteEntity) => {
            commit((prev) => ({
              ...prev,
              deckNotes: prev.deckNotes.map((n) => (n.id === note.id ? note : n)),
            }));
          }}
          onDeleteNote={(noteId: string) => {
            const deletedAt = Date.now();
            commit((prev) => ({
              ...prev,
              deckNotes: prev.deckNotes.map((n) =>
                n.id === noteId ? { ...n, deletedAt, updatedAt: deletedAt } : n,
              ),
            }));
            notify('Note moved to Trash', () => {
              const restoredAt = Math.max(Date.now(), deletedAt + 1);
              commit((prev) => ({
                ...prev,
                deckNotes: prev.deckNotes.map((n) =>
                  n.id === noteId && n.deletedAt === deletedAt
                    ? { ...n, deletedAt: null, updatedAt: Math.max(n.updatedAt, restoredAt) }
                    : n,
                ),
              }));
              notify('Note restored');
            });
          }}
          onNotify={notify}
        />
      );
    }

    if (route.name === 'review') {
      if (!activeReviewScope) return renderHome();
      const { deck, scopeIds, scopedCards } = activeReviewScope;
      const activeScheduling = sanitizeRecallSchedulingSettings(collection.settings.schedulingSettings);
      const dailyCounts = computeTodayScheduledStudyCounts(collection.reviewHistory, scopeIds);
      return (
        <ReviewerView
          deck={deck}
          cards={scopedCards}
          cardImages={collection.cardImages}
          mode={route.mode}
          filter={route.filter}
          schedulingSettings={activeScheduling}
          fsrsWeights={resolveEffectiveFsrsWeights(collection.fsrsParameterSets).weights}
          alreadyNewToday={dailyCounts.newDoneToday}
          alreadyReviewsToday={dailyCounts.reviewsDoneToday}
          onRateCard={(cardId, rating, ctx) =>
            handleRateCard(
              cardId,
              rating,
              route.mode === 'CRAM' ? 'CRAM' : 'SCHEDULED',
              ctx,
              route.filter,
            )
          }
          onRecordMcqJudgment={handleRecordMcqJudgment}
          revertRestoreToken={revertRestoreToken}
          onTagCramDifficulty={(cardId, difficulty, ctx) =>
            handleTagCram(cardId, difficulty, ctx, route.filter)
          }
          onRestartCramPass={() => {
            setRevertRestoreToken(null);
            setCramPassId(createUuid());
          }}
          onExit={() => {
            setRevertRestoreToken(null);
            setRoute({ name: 'deck', deckId: deck.id });
          }}
        />
      );
    }

    if (route.name === 'categories') {
      const canRestoreCategories =
        categoryUndoStack.length > 0 || collection.categories.some((c) => c.deletedAt != null);
      return (
        <CategoriesView
          collection={collection}
          onAddCategory={(cat: CategoryEntity) => {
            commit((prev) => ({ ...prev, categories: [...prev.categories, cat] }));
            notify(`Added category "${cat.name}"`);
          }}
          onDeleteCategory={handleDeleteCategory}
          onDeleteCategoriesBatch={handleDeleteCategoriesBatch}
          canRestoreCategories={canRestoreCategories}
          onRestoreCategories={handleRestoreCategories}
          onTogglePinCategory={handleTogglePinCategory}
          onOpenDeck={(id) => setRoute({ name: 'deck', deckId: id })}
          onOpenDeckNotes={(id) => setRoute({ name: 'notes', deckId: id })}
          onToggleFavoriteDeck={handleToggleFavoriteDeck}
          onTogglePinDeck={handleTogglePinDeck}
        />
      );
    }

    if (route.name === 'search') {
      return (
        <SearchView
          collection={collection}
          onOpenDeck={(id) => setRoute({ name: 'deck', deckId: id })}
          onOpenDeckNotes={(id) => setRoute({ name: 'notes', deckId: id })}
        />
      );
    }

    if (route.name === 'export') {
      return (
        <ExportView
          collection={collection}
          preselectedDeckId={route.preselectedDeckId}
          onNotify={notify}
        />
      );
    }

    if (route.name === 'import') {
      return (
        <ImportView
          collection={collection}
          onApplyImport={async (next) => {
            const synced = syncDetectedCategoriesIntoCollection(next);
            // Persist durably first so quota/IDB failures reject before mutating React state
            // and allow ImportView to roll back newly written or overwritten attachments.
            await persistCollectionDurably(synced);
            applyThemeToDocument(getThemeByKey(synced.settings.themeKey));
            applyTextScaleToDocument(synced.settings.textScale);
            setCollection(synced);
          }}
          onNotify={notify}
        />
      );
    }

    if (route.name === 'trash') {
      const trashRecords = buildUnifiedTrashRecords(
        collection.decks,
        collection.cards,
        collection.categories,
        collection.deckNotes,
      );
      const retentionDays = normalizeTrashRetentionDays(collection.settings.trashRetentionDays);
      return (
        <TrashView
          collection={collection}
          records={trashRecords}
          retentionDays={retentionDays}
          onSetRetentionDays={(days: TrashRetentionDays) => {
            const normalized = normalizeTrashRetentionDays(days);
            const updated: RushCollection = {
              ...collection,
              settings: { ...collection.settings, trashRetentionDays: normalized },
            };
            const purged =
              normalized > 0 ? purgeExpiredTrashItems(updated, normalized) : null;
            if (purged && purged.removedAttachmentKeys.length > 0) {
              void Promise.allSettled(purged.removedAttachmentKeys.map((k) => deleteAttachment(k)));
            }
            const next = purged ? purged.collection : updated;
            commit(() => next);
            if (normalized === 0) {
              notify('Trash auto-cleanup turned off');
            } else {
              const removed = purged
                ? purged.deletedDecks +
                  purged.deletedCards +
                  purged.deletedCategories +
                  (purged.deletedNotes ?? 0)
                : 0;
              notify(
                removed > 0
                  ? `Auto-cleanup set to ${normalized}d (removed ${removed} expired item(s))`
                  : `Auto-cleanup set to ${normalized}d`,
              );
            }
          }}
          onRestoreDeck={(deckId) => {
            const base = collectionRef.current ?? collection;
            const res = restoreDeckFromTrash(base, deckId);
            const synced = syncDetectedCategoriesIntoCollection(res.collection);
            commit(() => synced);
            notify(
              `Restored ${res.decksRestored} ${res.decksRestored === 1 ? 'deck' : 'decks'} (${res.cardsRestored} ${res.cardsRestored === 1 ? 'card' : 'cards'})`,
            );
          }}
          onRestoreCard={(cardId, options) => {
            const base = collectionRef.current ?? collection;
            const res = restoreCardFromTrash(base, cardId, options);
            if (res.kind === 'PARENT_IN_TRASH') {
              return { kind: 'PARENT_IN_TRASH', parentDeckTitle: res.parentDeckTitle };
            }
            if (res.kind === 'PARENT_MISSING') {
              return { kind: 'PARENT_MISSING' };
            }
            if (res.kind === 'RESTORED_TO_ORIGINAL') {
              commit(() => res.collection);
              notify(`Restored flashcard to "${res.deckTitle}"`);
            } else if (res.kind === 'RESTORED_WITH_PARENT_DECK') {
              commit(() => syncDetectedCategoriesIntoCollection(res.collection));
              notify(`Restored "${res.deckTitle}" and flashcard`);
            } else if (res.kind === 'RESTORED_TO_RECOVERED_DECK') {
              commit(() => res.collection);
              notify(`Restored flashcard to "${res.deckTitle}"`);
            }
            return { kind: 'DONE' };
          }}
          onRestoreCategory={(categoryId) => {
            commit((prev) => ({
              ...prev,
              categories: prev.categories.map((c) =>
                c.id === categoryId ? { ...c, deletedAt: null, updatedAt: Date.now() } : c,
              ),
            }));
            notify('Category restored');
          }}
          onRestoreNote={(noteId) => {
            const base = collectionRef.current ?? collection;
            const res = restoreNoteFromTrash(base, noteId);
            if (res.restored) {
              commit(() => res.collection);
              notify(`Restored note to "${res.deckTitle}"`);
            }
          }}
          onRestoreSelection={(selection) => {
            const base = collectionRef.current ?? collection;
            const res = restoreTrashSelection(base, selection);
            const synced = syncDetectedCategoriesIntoCollection(res.collection);
            commit(() => synced);
            const total =
              res.restoredDecks +
              res.restoredCards +
              res.restoredCategories +
              (res.restoredNotes ?? 0);
            if (total > 0) {
              notify(`Restored ${total} ${total === 1 ? 'item' : 'items'}`);
            }
            return { orphanCardsPending: res.orphanCardsPending };
          }}
          onPermanentDeleteDeck={(deckId) => {
            const base = collectionRef.current ?? collection;
            const res = permanentlyDeleteTrashSelection(base, {
              deckIds: [deckId],
              cardIds: [],
              categoryIds: [],
            });
            if (res.removedAttachmentKeys.length > 0) {
              void Promise.allSettled(res.removedAttachmentKeys.map((k) => deleteAttachment(k)));
            }
            commit(() => res.collection);
            notify('Deck permanently deleted');
          }}
          onPermanentDeleteCard={(cardId) => {
            const base = collectionRef.current ?? collection;
            const res = permanentlyDeleteTrashSelection(base, {
              deckIds: [],
              cardIds: [cardId],
              categoryIds: [],
            });
            if (res.removedAttachmentKeys.length > 0) {
              void Promise.allSettled(res.removedAttachmentKeys.map((k) => deleteAttachment(k)));
            }
            commit(() => res.collection);
            notify('Flashcard permanently deleted');
          }}
          onPermanentDeleteCategory={(categoryId) => {
            const base = collectionRef.current ?? collection;
            const res = permanentlyDeleteTrashSelection(base, {
              deckIds: [],
              cardIds: [],
              categoryIds: [categoryId],
            });
            if (res.removedAttachmentKeys.length > 0) {
              void Promise.allSettled(res.removedAttachmentKeys.map((k) => deleteAttachment(k)));
            }
            commit(() => res.collection);
            notify('Category permanently deleted');
          }}
          onPermanentDeleteNote={(noteId) => {
            const base = collectionRef.current ?? collection;
            const res = permanentlyDeleteTrashSelection(base, {
              deckIds: [],
              cardIds: [],
              categoryIds: [],
              noteIds: [noteId],
            });
            if (res.removedAttachmentKeys.length > 0) {
              void Promise.allSettled(res.removedAttachmentKeys.map((k) => deleteAttachment(k)));
            }
            commit(() => res.collection);
            notify('Note permanently deleted');
          }}
          onPermanentDeleteSelection={(selection) => {
            const base = collectionRef.current ?? collection;
            const res = permanentlyDeleteTrashSelection(base, selection);
            if (res.removedAttachmentKeys.length > 0) {
              void Promise.allSettled(res.removedAttachmentKeys.map((k) => deleteAttachment(k)));
            }
            commit(() => res.collection);
            notify('Selected items permanently deleted');
          }}
          onEmptyTrash={() => {
            const base = collectionRef.current ?? collection;
            const res = emptyTrash(base);
            if (res.removedAttachmentKeys.length > 0) {
              void Promise.allSettled(res.removedAttachmentKeys.map((k) => deleteAttachment(k)));
            }
            commit(() => res.collection);
            notify('Trash emptied');
          }}
        />
      );
    }

    if (route.name === 'settings') {
      return (
        <SettingsView
          themeKey={collection.settings.themeKey}
          onSelectTheme={handleSelectTheme}
          textScale={clampTextScale(collection.settings.textScale)}
          onSetTextScale={handleSetTextScale}
          schedulingSettings={sanitizeRecallSchedulingSettings(collection.settings.schedulingSettings)}
          onUpdateSchedulingSettings={handleUpdateSchedulingSettings}
        />
      );
    }

    return renderHome();
  };

  const globalCategorizingDeck = globalCategorizingDeckId
    ? collection.decks.find((d) => !d.deletedAt && d.id === globalCategorizingDeckId) ?? null
    : null;

  const topBarTitle = (() => {
    switch (route.name) {
      case 'home':
        return 'RUSH';
      case 'statistics':
        return 'Stats';
      case 'categories':
        return 'Categories';
      case 'search':
        return 'Search';
      case 'import':
        return 'Import';
      case 'export':
        return 'Export';
      case 'trash':
        return 'Trash';
      case 'settings':
        return 'Settings';
      case 'deck':
        return collection.decks.find((d) => d.id === route.deckId)?.title ?? 'Deck';
      case 'notes':
        return 'Deck Notes';
      case 'all_decks':
        return 'Decks';
      case 'review':
        return 'Study';
      default:
        return 'RUSH';
    }
  })();

  const handleNavigateRoute = (target: Route) => {
    setDrawerOpen(false);
    if (target.name !== 'review') {
      setRevertRestoreToken(null);
    }
    setRoute(target);
  };

  return (
    <div className="min-h-screen flex rush-backdrop">
      {/* Desktop sidebar */}
      <aside
        className="hidden md:flex flex-col w-[clamp(228px,15.5rem,280px)] shrink-0 border-r p-4 gap-4 sticky top-0 h-[100dvh] overflow-hidden rush-sidebar"
      >
        <button
          type="button"
          onClick={() => handleNavigateRoute({ name: 'home' })}
          className="flex items-center gap-3 px-2 py-1 text-left shrink-0"
        >
          <RushBrandIcon themeKey={collection.settings.themeKey} size={36} />
          <span className="text-lg font-bold tracking-tight whitespace-nowrap">RUSH</span>
        </button>

        <nav
          data-testid="desktop-sidebar-nav"
          className="flex flex-col gap-1 flex-1 min-h-0 overflow-y-auto overscroll-contain pr-0.5"
          aria-label="Primary navigation"
        >
          {navItems.map((item) => {
            const active = isNavActive(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigateRoute({ name: item.id } as Route)}
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors shrink-0 text-left"
                style={{
                  backgroundColor: active ? 'var(--rush-primary-container)' : 'transparent',
                  color: active ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
                }}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="leading-snug rush-word-wrap">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="pt-3 border-t shrink-0" style={{ borderColor: 'var(--rush-border)' }}>
          <button
            type="button"
            data-testid="toggle-phone-preview"
            onClick={() => setPhonePreviewMode((prev) => !prev)}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold rush-gloss-btn hover:opacity-90 transition-opacity leading-snug text-center"
          >
            {phonePreviewMode ? (
              <>
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span>Full Desktop Width</span>
              </>
            ) : (
              <>
                <Smartphone className="w-3.5 h-3.5 shrink-0" />
                <span>Phone Preview (390px)</span>
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main content area (supports exact Android phone viewport width on desktop toggle) */}
      <div
        className={`flex-1 min-w-0 flex flex-col ${
          phonePreviewMode ? 'md:items-center md:py-5 md:px-4' : ''
        }`}
      >
        <div
          className={`flex-1 min-w-0 flex flex-col w-full ${
            phonePreviewMode
              ? 'rush-phone-frame relative md:flex-none md:h-[calc(100vh-2.5rem)] md:max-w-[402px] md:rounded-[28px] md:border md:overflow-hidden md:shadow-2xl rush-backdrop'
              : ''
          }`}
          style={phonePreviewMode ? { borderColor: 'var(--rush-border-top)' } : undefined}
        >
          {/* Main TopAppBar: always shown on mobile, Phone Preview, and reviewer routes so Revert & Redo live in one main toolbar */}
          <header
            data-testid="main-toolbar"
            className={`${
              phonePreviewMode || route.name === 'review' ? 'flex' : 'flex md:hidden'
            } sticky top-0 z-30 h-14 px-2.5 items-center justify-between gap-2 border-b rush-topbar shrink-0`}
          >
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <button
                type="button"
                data-testid="mobile-drawer-toggle"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open navigation menu"
                className={`${
                  phonePreviewMode ? 'flex' : 'flex md:hidden'
                } w-10 h-10 rounded-xl items-center justify-center hover:opacity-80 shrink-0`}
              >
                <Menu className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => handleNavigateRoute({ name: 'home' })}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left px-1"
              >
                {route.name === 'home' && (
                  <RushBrandIcon themeKey={collection.settings.themeKey} size={28} />
                )}
                <AdaptiveFitText
                  as="span"
                  text={topBarTitle}
                  maxFontSize={18}
                  minFontSize={12.5}
                  maxLines={1}
                  allowEllipsis={true}
                  className="font-bold tracking-tight"
                />
              </button>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {route.name === 'review' && activeReviewScope && (
                <>
                  <button
                    type="button"
                    data-testid="toolbar-revert-btn"
                    disabled={!activeReviewScope.canRevert}
                    onClick={() =>
                      handleRevertLastReview(
                        activeReviewScope.deck.id,
                        activeReviewScope.scopeIds,
                        activeReviewScope.mode,
                        activeReviewScope.filter,
                        activeReviewScope.allowedCardIds,
                      )
                    }
                    aria-label="Revert"
                    title={activeReviewScope.canRevert ? 'Revert last action (Ctrl+Z)' : 'Nothing to revert'}
                    className="w-10 h-10 rounded-xl flex items-center justify-center hover:opacity-80 disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <Undo2 className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    data-testid="toolbar-redo-btn"
                    disabled={!activeReviewScope.canRedo}
                    onClick={() =>
                      handleRedoLastReview(
                        activeReviewScope.deck.id,
                        activeReviewScope.scopeIds,
                        activeReviewScope.mode,
                        activeReviewScope.filter,
                        activeReviewScope.allowedCardIds,
                      )
                    }
                    aria-label="Redo"
                    title={activeReviewScope.canRedo ? 'Redo reverted action (Ctrl+Y)' : 'Nothing to redo'}
                    className="w-10 h-10 rounded-xl flex items-center justify-center hover:opacity-80 disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <Redo2 className="w-5 h-5" />
                  </button>
                </>
              )}
              {route.name === 'categories' && (
                <button
                  type="button"
                  data-testid="topbar-categories-restore-btn"
                  disabled={
                    categoryUndoStack.length === 0 &&
                    !collection.categories.some((c) => c.deletedAt != null)
                  }
                  onClick={handleRestoreCategories}
                  aria-label="Restore deleted categories"
                  title="Restore recently deleted categories"
                  className="w-10 h-10 rounded-xl flex items-center justify-center hover:opacity-80 disabled:opacity-35"
                >
                  <Undo2 className="w-5 h-5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => handleNavigateRoute({ name: 'search' })}
                aria-label="Search library"
                className="w-10 h-10 rounded-xl flex items-center justify-center hover:opacity-80"
              >
                <Search className="w-5 h-5" />
              </button>
            </div>
          </header>

          {storageError && (
            <div
              role="alert"
              data-testid="storage-persistence-warning"
              className="mx-4 mt-3 px-4 py-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs flex items-start justify-between gap-3"
            >
              <div className="space-y-0.5">
                <div className="font-semibold text-rose-400">
                  {storageError.isQuotaError ? 'Storage Quota Exceeded' : 'Storage Save Warning'}
                </div>
                <p style={{ color: 'var(--rush-on-surface)' }}>{storageError.message}</p>
              </div>
              <button
                type="button"
                aria-label="Dismiss storage warning"
                onClick={() => {
                  clearLastStoragePersistenceError();
                  setStorageError(null);
                }}
                className="p-1 rounded-lg hover:opacity-80 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <main
            className={
              phonePreviewMode
                ? 'flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain'
                : 'flex-1 min-w-0 overflow-x-hidden'
            }
          >
            {renderMain()}
          </main>

          {/* Home screen circular Quick Flashcard Creation FAB — stays fixed while scrolling */}
          {route.name === 'home' && !showQuickCardEditor && !showCreateDeck && (
            <button
              type="button"
              data-testid="home-quick-card-fab"
              onClick={handleOpenQuickCardEditor}
              aria-label="Quick create flashcard"
              title="Quick create flashcard"
              className={
                phonePreviewMode
                  ? 'rush-fab absolute right-4 bottom-5 z-40 w-14 h-14 rounded-full inline-flex items-center justify-center hover:scale-105 active:scale-95 transition-transform'
                  : 'rush-fab fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-40 w-14 h-14 rounded-full inline-flex items-center justify-center hover:scale-105 active:scale-95 transition-transform'
              }
            >
              <Plus className="w-6 h-6 stroke-[2.5]" />
            </button>
          )}

          {/* Android-style Slide-Out ModalNavigationDrawer */}
          {drawerOpen && (
            <div
              data-testid="mobile-drawer-overlay"
              className={`${
                phonePreviewMode ? 'absolute' : 'fixed'
              } inset-0 z-50 flex bg-black/60 backdrop-blur-[2px]`}
              onClick={() => setDrawerOpen(false)}
            >
              <aside
                aria-label="Navigation drawer"
                data-testid="mobile-drawer-sheet"
                className="w-[min(280px,84vw)] h-full max-h-[100dvh] border-r pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-4 flex flex-col gap-2 overflow-hidden rush-sidebar shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-2 px-1.5 py-2 shrink-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <RushBrandIcon themeKey={collection.settings.themeKey} size={38} />
                    <span className="text-xl font-bold tracking-tight truncate">RUSH</span>
                  </div>
                  <button
                    type="button"
                    data-testid="mobile-drawer-close"
                    onClick={() => setDrawerOpen(false)}
                    aria-label="Close navigation menu"
                    className="w-9 h-9 rounded-xl flex items-center justify-center hover:opacity-80 shrink-0"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="h-px my-1 shrink-0" style={{ backgroundColor: 'var(--rush-border)' }} />

                <nav
                  data-testid="mobile-drawer-nav"
                  aria-label="Mobile navigation"
                  className="flex flex-col gap-1 flex-1 min-h-0 overflow-y-auto overscroll-contain pr-0.5 pb-4"
                >
                  {navItems.map((item) => {
                    const active = isNavActive(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`mobile-nav-${item.id}`}
                        onClick={() => handleNavigateRoute({ name: item.id } as Route)}
                        className="flex items-center gap-3.5 px-3.5 py-3 rounded-[14px] text-sm font-medium transition-colors shrink-0 text-left"
                        style={{
                          backgroundColor: active ? 'var(--rush-primary-container)' : 'transparent',
                          color: active ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
                        }}
                      >
                        <span className="shrink-0">{item.icon}</span>
                        <span className="leading-snug rush-word-wrap">{item.label}</span>
                      </button>
                    );
                  })}
                </nav>
              </aside>
            </div>
          )}
        </div>
      </div>

      {/* Create Deck modal */}
      {showCreateDeck && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleCreateDeckSubmit} className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card">
            <h2 className="text-lg font-bold">Create Deck</h2>
            <div>
              <label htmlFor="deck-title-input" className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
                Title
              </label>
              <input
                id="deck-title-input"
                type="text"
                required
                value={newDeckTitle}
                onChange={(e) => setNewDeckTitle(e.target.value)}
                placeholder="e.g., Pharmacology"
                autoFocus
                className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
                style={{ borderColor: 'var(--rush-border)' }}
              />
            </div>
            <div>
              <label htmlFor="deck-desc-input" className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
                Description (optional)
              </label>
              <input
                id="deck-desc-input"
                type="text"
                value={newDeckDesc}
                onChange={(e) => setNewDeckDesc(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
                style={{ borderColor: 'var(--rush-border)' }}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="deck-program-select" className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
                  Program (optional)
                </label>
                <select
                  id="deck-program-select"
                  value={newDeckProgramId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setNewDeckProgramId(pid);
                    setNewDeckCourseId('');
                    setNewDeckCatId('');
                  }}
                  className="w-full px-3 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
                  style={{ borderColor: 'var(--rush-border)' }}
                >
                  <option value="">None</option>
                  {collection.categories
                    .filter((c) => !c.deletedAt && c.level === 'PROGRAM')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label htmlFor="deck-course-select" className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
                  Course (optional)
                </label>
                <select
                  id="deck-course-select"
                  value={newDeckCourseId}
                  onChange={(e) => {
                    setNewDeckCourseId(e.target.value);
                    setNewDeckCatId('');
                  }}
                  className="w-full px-3 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
                  style={{ borderColor: 'var(--rush-border)' }}
                >
                  <option value="">None</option>
                  {collection.categories
                    .filter(
                      (c) =>
                        !c.deletedAt &&
                        c.level === 'COURSE' &&
                        (!newDeckProgramId || !c.parentCategoryId || c.parentCategoryId === newDeckProgramId),
                    )
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="deck-cat-select" className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
                Topic / Other Category (optional)
              </label>
              <select
                id="deck-cat-select"
                value={newDeckCatId}
                onChange={(e) => setNewDeckCatId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
                style={{ borderColor: 'var(--rush-border)' }}
              >
                <option value="">None</option>
                {collection.categories
                  .filter(
                    (c) =>
                      !c.deletedAt &&
                      c.level !== 'PROGRAM' &&
                      c.level !== 'COURSE',
                  )
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.level && c.level !== 'GENERAL' ? `[${c.level}] ` : ''}{c.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateDeck(false)}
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
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {globalCategorizingDeck && (
        <CategorizeDeckModal
          deck={globalCategorizingDeck}
          allDecks={collection.decks}
          categories={collection.categories}
          categorizationRecord={
            collection.categorizationMetadata?.records[globalCategorizingDeck.id] ?? null
          }
          allCategorizationRecords={collection.categorizationMetadata?.records}
          onCreateCategory={handleCreateCategoryQuick}
          onApply={(assignment, manualHierarchy, parentMove) =>
            handleCategorizeDeck(globalCategorizingDeck.id, assignment, manualHierarchy, parentMove)
          }
          onConfirmAuto={() => handleConfirmDeckHierarchy(globalCategorizingDeck.id)}
          onResetAuto={() => handleResetDeckHierarchy(globalCategorizingDeck.id)}
          onUncategorize={() => handleUncategorizeDeck(globalCategorizingDeck.id)}
          onSetNormal={() => handleSetDeckAsNormal(globalCategorizingDeck.id)}
          onCreateCategoryForDeck={(name) =>
            handleCreateCategoryForDeck(globalCategorizingDeck.id, name)
          }
          onDeleteCategory={handleDeleteCategory}
          onClose={() => setGlobalCategorizingDeckId(null)}
        />
      )}

      {showQuickCardEditor && (
        <CardEditorModal
          deckId="__pending_quick_deck__"
          categoryId={null}
          initialCard={null}
          subtitle={`Auto deck: ${quickCardDraftPreview || buildUniqueQuickDeckTitle(collection.decks, new Date())}`}
          onClose={() => setShowQuickCardEditor(false)}
          onSave={handleSaveQuickCard}
        />
      )}

      {/* Subtle toast feedback with optional Undo action */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-6 right-4 z-[70] max-w-[calc(100vw-2rem)] px-4 py-2.5 rounded-xl text-xs font-medium shadow-lg rush-card flex items-center gap-3"
        >
          <span>{toast.message}</span>
          {toast.onUndo && (
            <button
              type="button"
              onClick={() => {
                const fn = toast.onUndo;
                setToast(null);
                fn?.();
              }}
              className="px-2.5 py-1 rounded-lg font-bold text-xs shrink-0 hover:opacity-90"
              style={{
                backgroundColor: 'var(--rush-primary)',
                color: 'var(--rush-on-primary)',
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
