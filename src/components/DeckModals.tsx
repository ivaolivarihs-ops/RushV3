import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Folder,
  FolderPlus,
  Layers,
  Plus,
  Sparkles,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import {
  HIERARCHY_LEVEL_LABELS,
  normalizeCategoryLevel,
  type CategoryEntity,
  type CategoryLevel,
  type DeckCategorizationRecord,
  type DeckEntity,
  type HierarchyLevel,
} from '../types/rush';
import {
  buildDeckBreadcrumbs,
  resolveDeckCategorizationIds,
  wouldCreateDeckCycle,
} from '../utils/deckOrganizer';
import {
  formatHierarchyPath,
  inferCategoryLevelForParent,
  inferCategoryTargetForDeck,
  inferHierarchyLevelForCategoryParent,
  inferStructuralLevel,
  isExcludedFromCategorization,
  type ManualCategorizationInput,
} from '../utils/hierarchyCategorizer';

export function EditDeckModal({
  deck,
  onClose,
  onSave,
}: {
  deck: DeckEntity;
  onClose: () => void;
  onSave: (title: string, description: string) => void;
}) {
  const [title, setTitle] = useState(deck.title);
  const [description, setDescription] = useState(deck.description);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onSave(title.trim(), description.trim());
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold">
            {deck.parentDeckId ? 'Rename / Edit Subdeck' : 'Rename / Edit Deck'}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label htmlFor="edit-deck-title" className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
            Title
          </label>
          <input
            id="edit-deck-title"
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
            className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
            style={{ borderColor: 'var(--rush-border)' }}
          />
        </div>

        <div>
          <label htmlFor="edit-deck-desc" className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
            Description (optional)
          </label>
          <textarea
            id="edit-deck-desc"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
            style={{ borderColor: 'var(--rush-border)' }}
          />
        </div>

        <div className="flex justify-end gap-2">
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
            Save
          </button>
        </div>
      </form>
    </div>
  );
}

export function CreateSubdeckModal({
  parentDeck,
  onClose,
  onCreate,
}: {
  parentDeck: DeckEntity;
  onClose: () => void;
  onCreate: (title: string, description: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onCreate(title.trim(), description.trim());
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold">New Subdeck</h2>
            <p className="text-xs truncate" style={{ color: 'var(--rush-on-muted)' }}>
              Inside {parentDeck.title}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label htmlFor="subdeck-title" className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
            Subdeck Title
          </label>
          <input
            id="subdeck-title"
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Week 1: Autonomic Nervous System"
            autoFocus
            className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
            style={{ borderColor: 'var(--rush-border)' }}
          />
        </div>

        <div>
          <label htmlFor="subdeck-desc" className="block text-xs font-medium mb-1" style={{ color: 'var(--rush-on-muted)' }}>
            Description (optional)
          </label>
          <input
            id="subdeck-desc"
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
            style={{ borderColor: 'var(--rush-border)' }}
          />
        </div>

        <div className="flex justify-end gap-2">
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
            Create Subdeck
          </button>
        </div>
      </form>
    </div>
  );
}

export function CreateCategoryModal({
  categories,
  initialParentId = '',
  onCreate,
  onClose,
}: {
  categories: readonly CategoryEntity[];
  initialParentId?: string;
  onCreate: (name: string, level: CategoryLevel, parentId: string | null) => CategoryEntity;
  onClose: () => void;
}) {
  const activeCategories = useMemo(
    () =>
      categories
        .filter((c) => !c.deletedAt)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [categories],
  );
  const categoriesById = useMemo(
    () => new Map(activeCategories.map((c) => [c.id, c])),
    [activeCategories],
  );

  const [name, setName] = useState('');
  const [parentId, setParentId] = useState(initialParentId);
  const [error, setError] = useState<string | null>(null);

  const selectedParent = parentId ? categoriesById.get(parentId) ?? null : null;
  const resolvedCategoryLevel: CategoryLevel = inferCategoryLevelForParent(selectedParent);
  const resolvedHierarchyLevel = inferHierarchyLevelForCategoryParent(selectedParent, categoriesById);

  const buildCategoryPath = (cat: CategoryEntity): string => {
    const parts: string[] = [cat.name.trim()];
    let cur = cat.parentCategoryId;
    const seen = new Set<string>([cat.id]);
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const p = categoriesById.get(cur);
      if (!p) break;
      parts.unshift(p.name.trim());
      cur = p.parentCategoryId;
    }
    return parts.join(' › ');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) {
      setError('Enter a category name.');
      return;
    }
    const targetParentId = parentId || null;
    const duplicate = activeCategories.some(
      (c) =>
        (c.parentCategoryId ?? null) === targetParentId &&
        c.name.trim().toLowerCase() === clean.toLowerCase(),
    );
    if (duplicate) {
      setError('A category with this name already exists under the selected parent.');
      return;
    }
    onCreate(clean, resolvedCategoryLevel, targetParentId);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-category-modal-title"
    >
      <form
        onSubmit={handleSubmit}
        data-testid="create-category-modal"
        className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FolderPlus className="w-5 h-5 shrink-0" style={{ color: 'var(--rush-primary)' }} />
            <h2 id="create-category-modal-title" className="text-lg font-bold">
              Create Category
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close create category dialog"
            className="p-1.5 rounded-lg hover:opacity-75"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-1">
          <label
            htmlFor="create-category-name-input"
            className="block text-xs font-semibold"
            style={{ color: 'var(--rush-on-muted)' }}
          >
            Category Name
          </label>
          <input
            id="create-category-name-input"
            data-testid="create-category-name-input"
            type="text"
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
            placeholder={
              resolvedHierarchyLevel === 'PROGRAM'
                ? 'e.g., BS Nursing'
                : resolvedHierarchyLevel === 'COURSE'
                  ? 'e.g., Medical-Surgical Nursing'
                  : 'e.g., Respiratory System'
            }
            autoFocus
            className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
            style={{ borderColor: 'var(--rush-border)' }}
          />
        </div>

        <div className="space-y-1">
          <label
            htmlFor="create-category-parent-select"
            className="block text-xs font-semibold"
            style={{ color: 'var(--rush-on-muted)' }}
          >
            Parent Category (optional)
          </label>
          <select
            id="create-category-parent-select"
            data-testid="create-category-parent-select"
            value={parentId}
            onChange={(e) => {
              setParentId(e.target.value);
              if (error) setError(null);
            }}
            className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
            style={{ borderColor: 'var(--rush-border)' }}
          >
            <option value="">None (Top-level Program)</option>
            {activeCategories.map((cat) => {
              const lvl = normalizeCategoryLevel(cat.level);
              const lvlLabel =
                lvl === 'PROGRAM' ? 'Program' : lvl === 'COURSE' ? 'Course' : 'Topic';
              return (
                <option key={cat.id} value={cat.id}>
                  {buildCategoryPath(cat)} ({lvlLabel})
                </option>
              );
            })}
          </select>
        </div>

        <div
          data-testid="create-category-level-preview"
          className="rounded-xl px-3.5 py-2.5 border text-xs flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--rush-surface-2)',
            borderColor: 'var(--rush-border)',
          }}
        >
          <span style={{ color: 'var(--rush-on-muted)' }}>Automatic Hierarchy Level</span>
          <span className="font-bold" style={{ color: 'var(--rush-primary)' }}>
            {HIERARCHY_LEVEL_LABELS[resolvedHierarchyLevel]}
          </span>
        </div>

        {error && (
          <p className="text-xs font-medium text-rose-500" role="alert">
            {error}
          </p>
        )}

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
            data-testid="create-category-submit-btn"
            className="px-4 py-2 rounded-xl text-sm font-semibold"
            style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
          >
            Create Category
          </button>
        </div>
      </form>
    </div>
  );
}

export function CategorizeDeckModal({
  deck,
  allDecks = [],
  categories,
  categorizationRecord,
  allCategorizationRecords,
  onCreateCategory,
  onApply,
  onResetAuto,
  onUncategorize,
  onSetNormal,
  onCreateCategoryForDeck,
  onDeleteCategory,
  onClose,
}: {
  deck: DeckEntity;
  allDecks?: readonly DeckEntity[];
  categories: readonly CategoryEntity[];
  categorizationRecord?: DeckCategorizationRecord | null;
  allCategorizationRecords?: Readonly<Record<string, DeckCategorizationRecord>>;
  onCreateCategory?: (name: string, level: CategoryLevel, parentId: string | null) => CategoryEntity;
  onApply: (
    assignment: {
      programCategoryId: string | null;
      courseCategoryId: string | null;
      topicCategoryId: string | null;
      categoryId: string | null;
    },
    manualHierarchy?: ManualCategorizationInput | null,
    parentMove?: { newParentDeckId: string | null; updateParentDeck: boolean },
  ) => void;
  onConfirmAuto?: () => void;
  onResetAuto?: () => void;
  onUncategorize?: () => void;
  onSetNormal?: () => void;
  onCreateCategoryForDeck?: (name: string) => void;
  onDeleteCategory?: (categoryId: string) => void;
  onClose: () => void;
}) {
  const [showCreatePrompt, setShowCreatePrompt] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [showDeletePicker, setShowDeletePicker] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CategoryEntity | null>(null);

  const activeDecks = useMemo(() => allDecks.filter((d) => !d.deletedAt), [allDecks]);
  const activeCategories = useMemo(() => categories.filter((c) => !c.deletedAt), [categories]);
  const activeCategoriesById = useMemo(
    () => new Map(activeCategories.map((c) => [c.id, c])),
    [activeCategories],
  );
  const linkedCategories = useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    const seeds = [
      deck.topicCategoryId,
      deck.courseCategoryId,
      deck.programCategoryId,
      deck.categoryId,
    ];
    for (const seed of seeds) {
      let cur = seed ?? null;
      const visited = new Set<string>();
      while (cur && !visited.has(cur)) {
        visited.add(cur);
        const cat = activeCategoriesById.get(cur);
        if (!cat) break;
        if (!seen.has(cat.id)) {
          seen.add(cat.id);
          ids.push(cat.id);
        }
        cur = cat.parentCategoryId ?? null;
      }
    }
    return ids.map((id) => activeCategoriesById.get(id)!).filter(Boolean);
  }, [deck, activeCategoriesById]);

  const isExcluded = isExcludedFromCategorization(categorizationRecord);
  const isNormalDeck = categorizationRecord?.source === 'NORMAL';
  const isCategorized = Boolean(
    categorizationRecord &&
      categorizationRecord.assignedLevel !== 'UNCLASSIFIED' &&
      !isExcluded,
  );

  const autoLevel = useMemo<Exclude<HierarchyLevel, 'UNCLASSIFIED'>>(() => {
    if (!deck.parentDeckId) return 'PROGRAM';
    const parentRec = allCategorizationRecords?.[deck.parentDeckId];
    if (parentRec && !isExcludedFromCategorization(parentRec) && parentRec.assignedLevel !== 'UNCLASSIFIED') {
      return inferStructuralLevel(parentRec.assignedLevel);
    }
    return 'PROGRAM';
  }, [deck.parentDeckId, allCategorizationRecords]);

  const inferredTarget = useMemo(
    () =>
      inferCategoryTargetForDeck(
        deck.id,
        activeDecks,
        activeCategories,
        allCategorizationRecords
          ? { schemaVersion: 2, generatedAt: 0, records: { ...allCategorizationRecords } }
          : undefined,
      ),
    [deck.id, activeDecks, activeCategories, allCategorizationRecords],
  );

  const currentPath = isCategorized ? formatHierarchyPath(categorizationRecord) : '';

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCategoryName.trim();
    if (!clean) return;
    if (onCreateCategoryForDeck) {
      onCreateCategoryForDeck(clean);
    } else if (onCreateCategory) {
      const created = onCreateCategory(clean, inferredTarget.level, inferredTarget.parentCategoryId);
      const catsById = new Map([...activeCategories, created].map((c) => [c.id, c]));
      const resolved = resolveDeckCategorizationIds(
        {
          categoryId: created.id,
          programCategoryId: normalizeCategoryLevel(created.level) === 'PROGRAM' ? created.id : null,
          courseCategoryId: normalizeCategoryLevel(created.level) === 'COURSE' ? created.id : null,
          topicCategoryId: normalizeCategoryLevel(created.level) === 'TOPIC' ? created.id : null,
        },
        catsById,
      );
      onApply(resolved, null);
    }
    onClose();
  };

  if (showCreatePrompt) {
    const targetLabel =
      inferredTarget.level === 'PROGRAM'
        ? 'Program'
        : inferredTarget.level === 'COURSE'
          ? 'Course'
          : 'Topic';
    return (
      <div
        className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-category-direct-title"
      >
        <form
          onSubmit={handleCreateSubmit}
          className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 id="create-category-direct-title" className="text-lg font-bold">
              Create New Category
            </h2>
            <button
              type="button"
              onClick={() => {
                setShowCreatePrompt(false);
                setNewCategoryName('');
              }}
              aria-label="Close"
              className="p-1.5 rounded-lg hover:opacity-75"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="direct-category-name-input"
              className="text-xs font-semibold block"
              style={{ color: 'var(--rush-on-muted)' }}
            >
              Category name
            </label>
            <input
              id="direct-category-name-input"
              data-testid="direct-category-name-input"
              type="text"
              autoFocus
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="e.g., Pharmacology"
              className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
              style={{ borderColor: 'var(--rush-border)' }}
            />
            <p className="text-[0.6875rem]" style={{ color: 'var(--rush-on-muted)' }}>
              Automatically saved as {targetLabel} for &ldquo;{deck.title}&rdquo;.
            </p>
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setShowCreatePrompt(false);
                setNewCategoryName('');
              }}
              className="px-4 py-2 rounded-xl text-sm font-medium"
              style={{ backgroundColor: 'var(--rush-surface-2)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="direct-category-save-btn"
              disabled={!newCategoryName.trim()}
              className="px-4 py-2 rounded-xl text-sm font-semibold disabled:opacity-40"
              style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
            >
              Save
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (deleteTarget) {
    const affectedDeckCount = activeDecks.filter(
      (d) =>
        d.categoryId === deleteTarget.id ||
        d.programCategoryId === deleteTarget.id ||
        d.courseCategoryId === deleteTarget.id ||
        d.topicCategoryId === deleteTarget.id,
    ).length;
    const childCount = activeCategories.filter((c) => c.parentCategoryId === deleteTarget.id).length;
    const parentLabel = deleteTarget.parentCategoryId
      ? activeCategoriesById.get(deleteTarget.parentCategoryId)?.name ?? 'top-level'
      : 'top-level';
    return (
      <div
        className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-category-direct-title"
        data-testid="delete-category-confirm-modal"
      >
        <div className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card">
          <div className="flex items-center gap-2.5 text-rose-500">
            <Trash2 className="w-5 h-5 shrink-0" />
            <h2
              id="delete-category-direct-title"
              className="text-lg font-bold"
              style={{ color: 'var(--rush-on-surface)' }}
            >
              Delete Category?
            </h2>
          </div>
          <div className="space-y-2 text-sm">
            <p className="font-semibold">Delete &ldquo;{deleteTarget.name}&rdquo;?</p>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
              {affectedDeckCount} associated deck{affectedDeckCount === 1 ? '' : 's'} will be kept
              with all flashcards and review history intact.
            </p>
            {childCount > 0 && (
              <p className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
                {childCount} child categor{childCount === 1 ? 'y' : 'ies'} will NOT be deleted — they
                will be moved up to {parentLabel}.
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
              data-testid="delete-category-confirm-btn"
              onClick={() => {
                const targetId = deleteTarget.id;
                setDeleteTarget(null);
                onDeleteCategory?.(targetId);
                onClose();
              }}
              className="px-4 py-2 rounded-xl text-sm font-semibold bg-rose-600 text-white hover:bg-rose-700"
            >
              Delete
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (showDeletePicker) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="select-category-delete-title"
      >
        <div className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card">
          <div className="flex items-center justify-between gap-2">
            <h2 id="select-category-delete-title" className="text-lg font-bold">
              Select Category to Delete
            </h2>
            <button
              type="button"
              onClick={() => setShowDeletePicker(false)}
              aria-label="Close"
              className="p-1.5 rounded-lg hover:opacity-75"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="space-y-2">
            {linkedCategories.map((cat) => {
              const lvl = normalizeCategoryLevel(cat.level);
              const lvlLabel =
                lvl === 'PROGRAM'
                  ? 'Program'
                  : lvl === 'COURSE'
                    ? 'Course'
                    : lvl === 'TOPIC'
                      ? 'Topic'
                      : 'General';
              const count = activeDecks.filter(
                (d) =>
                  d.categoryId === cat.id ||
                  d.programCategoryId === cat.id ||
                  d.courseCategoryId === cat.id ||
                  d.topicCategoryId === cat.id,
              ).length;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setShowDeletePicker(false);
                    setDeleteTarget(cat);
                  }}
                  className="w-full rounded-xl px-3.5 py-3 border text-left flex items-center gap-3 hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--rush-surface-2)',
                    borderColor: 'var(--rush-border)',
                  }}
                >
                  <Trash2 className="w-4 h-4 shrink-0 text-rose-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold truncate">{cat.name}</div>
                    <div className="text-[0.6875rem]" style={{ color: 'var(--rush-on-muted)' }}>
                      {lvlLabel} · {count} deck{count === 1 ? '' : 's'}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-on-muted)' }} />
                </button>
              );
            })}
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowDeletePicker(false)}
              className="px-4 py-2 rounded-xl text-sm font-medium"
              style={{ backgroundColor: 'var(--rush-surface-2)' }}
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="deck-category-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Tags className="w-5 h-5 shrink-0" style={{ color: 'var(--rush-primary)' }} />
            <div className="min-w-0">
              <h2 id="deck-category-modal-title" className="text-lg font-bold">
                Category
              </h2>
              <p className="text-xs truncate" style={{ color: 'var(--rush-on-muted)' }}>
                {deck.title}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg hover:opacity-75"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isCategorized && currentPath && (
          <div
            className="rounded-xl px-3.5 py-2.5 text-xs font-medium border truncate"
            style={{
              backgroundColor: 'var(--rush-surface-2)',
              borderColor: 'var(--rush-border)',
              color: 'var(--rush-on-surface)',
            }}
          >
            {currentPath}
          </div>
        )}

        <div className="space-y-2.5">
          <button
            type="button"
            data-testid="category-action-create"
            onClick={() => setShowCreatePrompt(true)}
            className="w-full rounded-xl px-3.5 py-3 border text-left flex items-center gap-3 transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--rush-surface-2)',
              borderColor: 'var(--rush-border)',
            }}
          >
            <Plus className="w-5 h-5 shrink-0" style={{ color: 'var(--rush-primary)' }} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Create New Category</div>
              <div className="text-[0.6875rem]" style={{ color: 'var(--rush-on-muted)' }}>
                Create a category and assign it to this deck
              </div>
            </div>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-on-muted)' }} />
          </button>

          <button
            type="button"
            data-testid="category-action-uncategorize"
            onClick={() => {
              if (onUncategorize) {
                onUncategorize();
              } else {
                onApply(
                  {
                    programCategoryId: null,
                    courseCategoryId: null,
                    topicCategoryId: null,
                    categoryId: null,
                  },
                  null,
                );
              }
              onClose();
            }}
            className="w-full rounded-xl px-3.5 py-3 border text-left flex items-center gap-3 transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--rush-surface-2)',
              borderColor:
                isExcluded && !isNormalDeck ? '#ef4444' : 'var(--rush-border)',
            }}
          >
            <X className="w-5 h-5 shrink-0 text-rose-400" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Uncategorize</div>
              <div className="text-[0.6875rem]" style={{ color: 'var(--rush-on-muted)' }}>
                Remove category assignment from this deck
              </div>
            </div>
            {isExcluded && !isNormalDeck ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-rose-400" />
            ) : (
              <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-on-muted)' }} />
            )}
          </button>

          <button
            type="button"
            data-testid="category-action-automatic"
            onClick={() => {
              if (onResetAuto) {
                onResetAuto();
              } else {
                onApply(
                  {
                    programCategoryId: deck.programCategoryId ?? null,
                    courseCategoryId: deck.courseCategoryId ?? null,
                    topicCategoryId: deck.topicCategoryId ?? null,
                    categoryId: deck.categoryId ?? null,
                  },
                  null,
                );
              }
              onClose();
            }}
            className="w-full rounded-xl px-3.5 py-3 border text-left flex items-center gap-3 transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--rush-surface-2)',
              borderColor:
                isCategorized && categorizationRecord?.source !== 'MANUAL'
                  ? 'var(--rush-primary)'
                  : 'var(--rush-border)',
            }}
          >
            <Sparkles className="w-5 h-5 shrink-0" style={{ color: 'var(--rush-primary)' }} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Automatic</div>
              <div className="text-[0.6875rem]" style={{ color: 'var(--rush-on-muted)' }}>
                Use deck hierarchy ({HIERARCHY_LEVEL_LABELS[autoLevel]})
              </div>
            </div>
            {isCategorized && categorizationRecord?.source !== 'MANUAL' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-primary)' }} />
            ) : (
              <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-on-muted)' }} />
            )}
          </button>

          <button
            type="button"
            data-testid="category-action-normal"
            onClick={() => {
              if (onSetNormal) {
                onSetNormal();
              } else {
                onApply(
                  {
                    programCategoryId: null,
                    courseCategoryId: null,
                    topicCategoryId: null,
                    categoryId: null,
                  },
                  null,
                );
              }
              onClose();
            }}
            className="w-full rounded-xl px-3.5 py-3 border text-left flex items-center gap-3 transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--rush-surface-2)',
              borderColor: isNormalDeck ? 'var(--rush-primary)' : 'var(--rush-border)',
            }}
          >
            <Layers className="w-5 h-5 shrink-0" style={{ color: 'var(--rush-on-muted)' }} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Normal Deck</div>
              <div className="text-[0.6875rem]" style={{ color: 'var(--rush-on-muted)' }}>
                Keep as an ordinary deck without a category role
              </div>
            </div>
            {isNormalDeck ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-primary)' }} />
            ) : (
              <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-on-muted)' }} />
            )}
          </button>

          {onDeleteCategory && (
            <button
              type="button"
              data-testid="category-action-delete"
              disabled={linkedCategories.length === 0}
              onClick={() => {
                if (linkedCategories.length === 1) {
                  setDeleteTarget(linkedCategories[0]);
                } else if (linkedCategories.length > 1) {
                  setShowDeletePicker(true);
                }
              }}
              className="w-full rounded-xl px-3.5 py-3 border text-left flex items-center gap-3 transition-opacity hover:opacity-90 disabled:opacity-45"
              style={{
                backgroundColor: 'var(--rush-surface-2)',
                borderColor: 'var(--rush-border)',
              }}
            >
              <Trash2 className="w-5 h-5 shrink-0 text-rose-500" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">Delete Category</div>
                <div className="text-[0.6875rem]" style={{ color: 'var(--rush-on-muted)' }}>
                  {linkedCategories.length === 1
                    ? `Delete "${linkedCategories[0].name}" (keeps decks & cards)`
                    : linkedCategories.length > 1
                      ? 'Choose a linked category to delete (keeps decks & cards)'
                      : 'No category assigned to this deck'}
                </div>
              </div>
              {linkedCategories.length > 0 && (
                <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-on-muted)' }} />
              )}
            </button>
          )}
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm font-medium"
            style={{ backgroundColor: 'var(--rush-surface-2)' }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export function MoveDecksModal({
  movingDeckIds,
  allDecks,
  onMove,
  onClose,
}: {
  movingDeckIds: readonly string[];
  allDecks: readonly DeckEntity[];
  onMove: (targetParentId: string | null) => void;
  onClose: () => void;
}) {
  const activeDecks = useMemo(
    () => allDecks.filter((d) => !d.deletedAt),
    [allDecks],
  );
  const movingSet = useMemo(() => new Set(movingDeckIds), [movingDeckIds]);
  const [selectedParentId, setSelectedParentId] = useState<string>('');

  const validTargets = useMemo(
    () =>
      activeDecks.filter(
        (candidate) =>
          !movingSet.has(candidate.id) &&
          !movingDeckIds.some((mid) => wouldCreateDeckCycle(mid, candidate.id, activeDecks)),
      ),
    [activeDecks, movingDeckIds, movingSet],
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onMove(selectedParentId || null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5" style={{ color: 'var(--rush-primary)' }} />
            <h2 className="text-lg font-bold">
              Move {movingDeckIds.length === 1 ? 'Deck' : `${movingDeckIds.length} Decks`}
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
          Choose a destination parent deck, or choose Top-level to place {movingDeckIds.length === 1 ? 'this deck' : 'these decks'} in Your Decks.
        </p>

        <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
          <button
            type="button"
            onClick={() => setSelectedParentId('')}
            className="w-full px-3.5 py-2.5 rounded-xl border text-left text-sm font-medium flex items-center gap-2.5"
            style={{
              backgroundColor: selectedParentId === '' ? 'var(--rush-primary-container)' : 'transparent',
              color: selectedParentId === '' ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
              borderColor: selectedParentId === '' ? 'var(--rush-primary)' : 'var(--rush-border)',
            }}
          >
            <Folder className="w-4 h-4 shrink-0" />
            <span>Top-level (Home)</span>
          </button>

          {validTargets.map((target) => {
            const path = buildDeckBreadcrumbs(target.id, activeDecks)
              .map((b) => b.title)
              .join(' › ');
            const active = selectedParentId === target.id;
            return (
              <button
                key={target.id}
                type="button"
                onClick={() => setSelectedParentId(target.id)}
                className="w-full px-3.5 py-2.5 rounded-xl border text-left text-sm font-medium flex items-center gap-2.5"
                style={{
                  backgroundColor: active ? 'var(--rush-primary-container)' : 'transparent',
                  color: active ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
                  borderColor: active ? 'var(--rush-primary)' : 'var(--rush-border)',
                }}
              >
                <Folder className="w-4 h-4 shrink-0" />
                <span className="truncate">{path}</span>
              </button>
            );
          })}
        </div>

        <div className="flex justify-end gap-2">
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
            Move Here
          </button>
        </div>
      </form>
    </div>
  );
}

export function DeleteDecksConfirmModal({
  count,
  label,
  onConfirm,
  onClose,
}: {
  count: number;
  label: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl p-6 space-y-4 rush-card">
        <div className="flex items-center gap-2.5 text-red-500">
          <Trash2 className="w-5 h-5 shrink-0" />
          <h2 className="text-lg font-bold" style={{ color: 'var(--rush-on-surface)' }}>
            Delete {count === 1 ? 'Deck' : `${count} Decks`}?
          </h2>
        </div>

        <p className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
          {label} Any subdecks, cards, and notes inside will also be removed.
        </p>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm font-medium"
            style={{ backgroundColor: 'var(--rush-surface-2)' }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className="px-4 py-2 rounded-xl text-sm font-semibold bg-red-600 text-white hover:bg-red-700"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
