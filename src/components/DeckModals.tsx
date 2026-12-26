import React, { useMemo, useState } from 'react';
import { Folder, FolderPlus, Layers, Tags, Trash2, X } from 'lucide-react';
import {
  HIERARCHY_LEVEL_LABELS,
  HIERARCHY_LEVEL_ORDER,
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
  inferHierarchyLevelForCategoryParent,
  inferStructuralLevel,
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
  onApply,
  onResetAuto,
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
  onClose: () => void;
}) {
  const activeDecks = useMemo(
    () => allDecks.filter((d) => !d.deletedAt),
    [allDecks],
  );
  const activeCategories = useMemo(
    () => categories.filter((c) => !c.deletedAt),
    [categories],
  );
  const categoriesById = useMemo(
    () => new Map(activeCategories.map((c) => [c.id, c])),
    [activeCategories],
  );
  const initial = useMemo(
    () => resolveDeckCategorizationIds(deck, categoriesById),
    [deck, categoriesById],
  );

  // Valid parent deck candidates (strictly excludes self and descendants to prevent circular graphs)
  const validParentDecks = useMemo(
    () =>
      activeDecks
        .filter(
          (candidate) =>
            candidate.id !== deck.id && !wouldCreateDeckCycle(deck.id, candidate.id, activeDecks),
        )
        .sort((a, b) => a.title.localeCompare(b.title)),
    [activeDecks, deck.id],
  );

  const [selectedParentDeckId, setSelectedParentDeckId] = useState<string>(deck.parentDeckId ?? '');

  // Compute automatic structural level for the currently selected parent deck
  const autoStructuralLevel = useMemo<Exclude<HierarchyLevel, 'UNCLASSIFIED'>>(() => {
    if (!selectedParentDeckId) return 'PROGRAM';
    const parentRec = allCategorizationRecords?.[selectedParentDeckId];
    if (parentRec && parentRec.assignedLevel !== 'UNCLASSIFIED') {
      return inferStructuralLevel(parentRec.assignedLevel);
    }
    // Fallback depth count from activeDecks if records map wasn't supplied
    const byId = new Map(activeDecks.map((d) => [d.id, d]));
    let depth = 1;
    let cur = byId.get(selectedParentDeckId)?.parentDeckId ?? null;
    const seen = new Set<string>([deck.id, selectedParentDeckId]);
    while (cur && byId.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      depth += 1;
      cur = byId.get(cur)?.parentDeckId ?? null;
    }
    if (depth === 1) return 'COURSE';
    if (depth === 2) return 'MAJOR_TOPIC';
    if (depth === 3) return 'SUBTOPIC';
    return 'SPECIFIC_LEARNING_AREA';
  }, [selectedParentDeckId, allCategorizationRecords, activeDecks, deck.id]);

  // Unified category-level selector: 'AUTO' (follows parent deck) or explicit manual level override
  const [levelChoice, setLevelChoice] = useState<'AUTO' | Exclude<HierarchyLevel, 'UNCLASSIFIED'>>(
    categorizationRecord?.isManualOverride &&
      categorizationRecord.assignedLevel !== 'UNCLASSIFIED'
      ? categorizationRecord.assignedLevel
      : 'AUTO',
  );

  const effectiveLevel = levelChoice === 'AUTO' ? autoStructuralLevel : levelChoice;
  const parentChanged = (selectedParentDeckId || null) !== (deck.parentDeckId ?? null);

  // Single optional category tag selector (filtered to active categories, no duplicate Role vs Category split)
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(
    initial.topicCategoryId ?? initial.courseCategoryId ?? initial.programCategoryId ?? initial.categoryId ?? '',
  );

  const handleParentDeckChange = (nextParentId: string) => {
    setSelectedParentDeckId(nextParentId);
    // Moving under a new parent resets the level picker to Automatic so the deck + descendants cascade cleanly
    if ((nextParentId || null) !== (deck.parentDeckId ?? null)) {
      setLevelChoice('AUTO');
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const chosenCat = selectedCategoryId ? categoriesById.get(selectedCategoryId) ?? null : null;
    let programCategoryId: string | null = null;
    let courseCategoryId: string | null = null;
    let topicCategoryId: string | null = null;

    if (chosenCat) {
      const resolved = resolveDeckCategorizationIds(
        {
          categoryId: chosenCat.id,
          programCategoryId: normalizeCategoryLevel(chosenCat.level) === 'PROGRAM' ? chosenCat.id : null,
          courseCategoryId: normalizeCategoryLevel(chosenCat.level) === 'COURSE' ? chosenCat.id : null,
          topicCategoryId: normalizeCategoryLevel(chosenCat.level) === 'TOPIC' ? chosenCat.id : null,
        },
        categoriesById,
      );
      programCategoryId = resolved.programCategoryId;
      courseCategoryId = resolved.courseCategoryId;
      topicCategoryId = resolved.topicCategoryId;
    }

    const manualInput: ManualCategorizationInput | null =
      levelChoice !== 'AUTO'
        ? {
            assignedLevel: levelChoice,
          }
        : null;

    onApply(
      {
        programCategoryId,
        courseCategoryId,
        topicCategoryId,
        categoryId: chosenCat?.id ?? null,
      },
      manualInput,
      {
        newParentDeckId: selectedParentDeckId || null,
        updateParentDeck: parentChanged,
      },
    );
    onClose();
  };

  const currentPath = formatHierarchyPath(categorizationRecord);
  const isCurrentlyManual = Boolean(
    categorizationRecord?.isManualOverride || categorizationRecord?.source === 'MANUAL',
  );
  const selectedParentTitle = selectedParentDeckId
    ? activeDecks.find((d) => d.id === selectedParentDeckId)?.title ?? 'Selected Parent'
    : 'Top Level';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="deck-category-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl p-6 space-y-4 rush-card max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Tags className="w-5 h-5 shrink-0" style={{ color: 'var(--rush-primary)' }} />
            <div className="min-w-0">
              <h2 id="deck-category-modal-title" className="text-lg font-bold">
                Deck Category
              </h2>
              <p className="text-xs truncate" style={{ color: 'var(--rush-on-muted)' }}>
                {deck.title}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Current Position in Hierarchy + Auto/Manual Badge */}
        <div
          className="rounded-xl p-3.5 space-y-1.5 border"
          style={{
            backgroundColor: 'var(--rush-surface-2)',
            borderColor: 'var(--rush-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                data-testid="deck-category-source-badge"
                className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide shrink-0"
                style={{
                  backgroundColor: isCurrentlyManual
                    ? 'color-mix(in srgb, #f59e0b 18%, transparent)'
                    : 'var(--rush-primary-container)',
                  color: isCurrentlyManual ? '#f59e0b' : 'var(--rush-on-primary-container)',
                }}
              >
                {isCurrentlyManual ? 'Manual Override' : 'Automatic'}
              </span>
              <span className="text-xs font-bold truncate" style={{ color: 'var(--rush-primary)' }}>
                {HIERARCHY_LEVEL_LABELS[effectiveLevel]}
              </span>
            </div>
            {isCurrentlyManual && onResetAuto && (
              <button
                type="button"
                data-testid="reset-auto-hierarchy-btn"
                onClick={() => {
                  onResetAuto();
                  onClose();
                }}
                className="text-[11px] font-semibold hover:underline shrink-0"
                style={{ color: 'var(--rush-primary)' }}
              >
                Reset to Auto
              </button>
            )}
          </div>
          <div className="text-xs font-medium truncate" style={{ color: 'var(--rush-on-surface)' }}>
            {currentPath || deck.title}
          </div>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          {/* 1. Parent Deck (Move Deck in Hierarchy — cycle-safe) */}
          {activeDecks.length > 0 && (
            <div className="space-y-1">
              <label
                htmlFor="cat-parent-deck-select"
                className="text-xs font-semibold block"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                Parent Deck (Position in Hierarchy)
              </label>
              <select
                id="cat-parent-deck-select"
                data-testid="deck-parent-select"
                value={selectedParentDeckId}
                onChange={(e) => handleParentDeckChange(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
                style={{ borderColor: 'var(--rush-border)' }}
              >
                <option value="">Top Level (Program)</option>
                {validParentDecks.map((candidate) => {
                  const path = buildDeckBreadcrumbs(candidate.id, activeDecks)
                    .map((b) => b.title)
                    .join(' › ');
                  return (
                    <option key={candidate.id} value={candidate.id}>
                      {path}
                    </option>
                  );
                })}
              </select>
              <p className="text-[11px]" style={{ color: 'var(--rush-on-muted)' }}>
                {parentChanged
                  ? `Moving under ${selectedParentTitle} will automatically set this deck to ${HIERARCHY_LEVEL_LABELS[autoStructuralLevel]} and update its subdecks.`
                  : 'Changing parent automatically recalculates this deck and its subdecks.'}
              </p>
            </div>
          )}

          {/* 2. Unified Category Level (Auto or Manual Override) */}
          <div className="space-y-1">
            <label
              htmlFor="cat-hierarchy-level-select"
              className="text-xs font-semibold block"
              style={{ color: 'var(--rush-on-muted)' }}
            >
              Category Level
            </label>
            <select
              id="cat-hierarchy-level-select"
              data-testid="hierarchy-level-select"
              value={levelChoice}
              onChange={(e) =>
                setLevelChoice(
                  e.target.value as 'AUTO' | Exclude<HierarchyLevel, 'UNCLASSIFIED'>,
                )
              }
              className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
              style={{ borderColor: 'var(--rush-border)' }}
            >
              <option value="AUTO">
                Automatic ({HIERARCHY_LEVEL_LABELS[autoStructuralLevel]})
              </option>
              {HIERARCHY_LEVEL_ORDER.map((lvl) => (
                <option key={lvl} value={lvl}>
                  Manual: {HIERARCHY_LEVEL_LABELS[lvl]}
                </option>
              ))}
            </select>
            <p className="text-[11px]" style={{ color: 'var(--rush-on-muted)' }}>
              Manual overrides stay locked across restarts and backups. Subdecks automatically cascade beneath this level.
            </p>
          </div>

          {/* 3. Optional Category Assignment (Unified single dropdown — no separate Program/Course/Topic boxes) */}
          {activeCategories.length > 0 && (
            <div className="space-y-1">
              <label
                htmlFor="cat-unified-category-select"
                className="text-xs font-semibold block"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                Category Group (optional)
              </label>
              <select
                id="cat-unified-category-select"
                value={selectedCategoryId}
                onChange={(e) => setSelectedCategoryId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
                style={{ borderColor: 'var(--rush-border)' }}
              >
                <option value="">Automatic from Deck Hierarchy</option>
                {activeCategories.map((c) => {
                  const lvl = normalizeCategoryLevel(c.level);
                  const badge = lvl === 'PROGRAM' ? 'Program' : lvl === 'COURSE' ? 'Course' : 'Topic';
                  return (
                    <option key={c.id} value={c.id}>
                      {c.name} ({badge})
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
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
              data-testid="apply-categorization-btn"
              className="px-4 py-2 rounded-xl text-sm font-semibold"
              style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
            >
              Save Changes
            </button>
          </div>
        </form>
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
