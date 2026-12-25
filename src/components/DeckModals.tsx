import React, { useMemo, useState } from 'react';
import { Folder, FolderPlus, Layers, Plus, Tags, Trash2, X } from 'lucide-react';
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

export function CategorizeDeckModal({
  deck,
  categories,
  categorizationRecord,
  onCreateCategory,
  onApply,
  onConfirmAuto,
  onResetAuto,
  onClose,
}: {
  deck: DeckEntity;
  categories: readonly CategoryEntity[];
  categorizationRecord?: DeckCategorizationRecord | null;
  onCreateCategory: (name: string, level: CategoryLevel, parentId: string | null) => CategoryEntity;
  onApply: (
    assignment: {
      programCategoryId: string | null;
      courseCategoryId: string | null;
      topicCategoryId: string | null;
      categoryId: string | null;
    },
    manualHierarchy?: ManualCategorizationInput | null,
  ) => void;
  onConfirmAuto?: () => void;
  onResetAuto?: () => void;
  onClose: () => void;
}) {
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

  const [programId, setProgramId] = useState<string>(initial.programCategoryId ?? '');
  const [courseId, setCourseId] = useState<string>(initial.courseCategoryId ?? '');
  const [topicId, setTopicId] = useState<string>(initial.topicCategoryId ?? '');
  const [quickLevel, setQuickLevel] = useState<'PROGRAM' | 'COURSE' | 'TOPIC' | null>(null);
  const [quickName, setQuickName] = useState('');

  // 5-tier hierarchical level override controls
  const [assignedLevel, setAssignedLevel] = useState<HierarchyLevel>(
    categorizationRecord?.assignedLevel ?? 'UNCLASSIFIED',
  );
  const [manualHierarchyDirty, setManualHierarchyDirty] = useState(
    Boolean(categorizationRecord?.isManualOverride),
  );
  const [subtopicLabel, setSubtopicLabel] = useState(categorizationRecord?.subtopic?.label ?? '');
  const [areaLabel, setAreaLabel] = useState(
    categorizationRecord?.specificLearningArea?.label ?? '',
  );

  const programs = useMemo(
    () => activeCategories.filter((c) => normalizeCategoryLevel(c.level) === 'PROGRAM'),
    [activeCategories],
  );
  const courses = useMemo(
    () =>
      activeCategories.filter(
        (c) =>
          normalizeCategoryLevel(c.level) === 'COURSE' &&
          (!programId || !c.parentCategoryId || c.parentCategoryId === programId),
      ),
    [activeCategories, programId],
  );
  const topics = useMemo(
    () =>
      activeCategories.filter(
        (c) =>
          normalizeCategoryLevel(c.level) === 'TOPIC' &&
          (!courseId || !c.parentCategoryId || c.parentCategoryId === courseId),
      ),
    [activeCategories, courseId],
  );

  const handleProgramChange = (nextProgramId: string) => {
    setProgramId(nextProgramId);
    if (courseId) {
      const currentCourse = categoriesById.get(courseId);
      if (
        currentCourse?.parentCategoryId &&
        nextProgramId &&
        currentCourse.parentCategoryId !== nextProgramId
      ) {
        setCourseId('');
        setTopicId('');
      }
    }
  };

  const handleCourseChange = (nextCourseId: string) => {
    setCourseId(nextCourseId);
    if (nextCourseId) {
      const course = categoriesById.get(nextCourseId);
      if (course?.parentCategoryId && !programId) {
        setProgramId(course.parentCategoryId);
      }
    }
    if (topicId) {
      const currentTopic = categoriesById.get(topicId);
      if (
        currentTopic?.parentCategoryId &&
        nextCourseId &&
        currentTopic.parentCategoryId !== nextCourseId
      ) {
        setTopicId('');
      }
    }
  };

  const handleTopicChange = (nextTopicId: string) => {
    setTopicId(nextTopicId);
    if (nextTopicId) {
      const topic = categoriesById.get(nextTopicId);
      if (topic?.parentCategoryId && !courseId) {
        setCourseId(topic.parentCategoryId);
        const parentCourse = categoriesById.get(topic.parentCategoryId);
        if (parentCourse?.parentCategoryId && !programId) {
          setProgramId(parentCourse.parentCategoryId);
        }
      }
    }
  };

  const handleQuickCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickLevel || !quickName.trim()) return;
    const parentId =
      quickLevel === 'PROGRAM'
        ? null
        : quickLevel === 'COURSE'
          ? programId || null
          : courseId || programId || null;
    const created = onCreateCategory(quickName.trim(), quickLevel, parentId);
    if (quickLevel === 'PROGRAM') {
      setProgramId(created.id);
    } else if (quickLevel === 'COURSE') {
      setCourseId(created.id);
    } else {
      setTopicId(created.id);
    }
    setQuickName('');
    setQuickLevel(null);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveCategoryId = topicId || courseId || programId || null;
    const manualInput: ManualCategorizationInput | null =
      manualHierarchyDirty && assignedLevel !== 'UNCLASSIFIED'
        ? {
            assignedLevel,
            programLabel: programId
              ? categoriesById.get(programId)?.name ?? null
              : categorizationRecord?.program?.label ?? null,
            courseLabel: courseId
              ? categoriesById.get(courseId)?.name ?? null
              : categorizationRecord?.course?.label ?? null,
            majorTopicLabel: topicId
              ? categoriesById.get(topicId)?.name ?? null
              : categorizationRecord?.majorTopic?.label ?? null,
            subtopicLabel: subtopicLabel.trim() || null,
            specificLearningAreaLabel: areaLabel.trim() || null,
          }
        : null;

    onApply(
      {
        programCategoryId: programId || null,
        courseCategoryId: courseId || null,
        topicCategoryId: topicId || null,
        categoryId: effectiveCategoryId,
      },
      manualInput,
    );
    onClose();
  };

  const detectedPath = formatHierarchyPath(categorizationRecord);

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl p-6 space-y-4 rush-card max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Tags className="w-5 h-5 shrink-0" style={{ color: 'var(--rush-primary)' }} />
            <div className="min-w-0">
              <h2 className="text-lg font-bold">Categorize Deck</h2>
              <p className="text-xs truncate" style={{ color: 'var(--rush-on-muted)' }}>
                {deck.title}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Automatic 5-tier Hierarchy Status Banner */}
        {categorizationRecord && (
          <div
            className="rounded-xl p-3.5 space-y-2 border"
            style={{
              backgroundColor: 'var(--rush-surface-2)',
              borderColor: 'var(--rush-border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold">
                {categorizationRecord.source === 'MANUAL'
                  ? 'Manual Override'
                  : categorizationRecord.source === 'CONFIRMED'
                    ? 'Confirmed Hierarchy'
                    : `Auto-detected (${Math.round(categorizationRecord.confidence * 100)}%)`}
                {' · '}
                <span style={{ color: 'var(--rush-primary)' }}>
                  {HIERARCHY_LEVEL_LABELS[categorizationRecord.assignedLevel]}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {categorizationRecord.source === 'AUTO' && onConfirmAuto && (
                  <button
                    type="button"
                    data-testid="confirm-auto-hierarchy-btn"
                    onClick={() => {
                      onConfirmAuto();
                      onClose();
                    }}
                    className="text-[11px] font-semibold hover:underline"
                    style={{ color: 'var(--rush-primary)' }}
                  >
                    Confirm
                  </button>
                )}
                {(categorizationRecord.isManualOverride || categorizationRecord.source === 'CONFIRMED') &&
                  onResetAuto && (
                    <button
                      type="button"
                      data-testid="reset-auto-hierarchy-btn"
                      onClick={() => {
                        onResetAuto();
                        onClose();
                      }}
                      className="text-[11px] font-medium hover:underline"
                      style={{ color: 'var(--rush-on-muted)' }}
                    >
                      Reset to Auto
                    </button>
                  )}
              </div>
            </div>
            {detectedPath && (
              <div className="text-xs font-medium" style={{ color: 'var(--rush-on-surface)' }}>
                {detectedPath}
              </div>
            )}
            {categorizationRecord.reason && (
              <div className="text-[11px]" style={{ color: 'var(--rush-on-muted)' }}>
                {categorizationRecord.reason}
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-3.5">
          {/* Manual 5-Tier Hierarchy Level Selector */}
          <div className="space-y-1">
            <label
              htmlFor="cat-hierarchy-level-select"
              className="text-xs font-semibold block"
              style={{ color: 'var(--rush-on-muted)' }}
            >
              Hierarchy Role (saved inside .rush metadata)
            </label>
            <select
              id="cat-hierarchy-level-select"
              data-testid="hierarchy-level-select"
              value={assignedLevel}
              onChange={(e) => {
                setAssignedLevel(e.target.value as HierarchyLevel);
                setManualHierarchyDirty(true);
              }}
              className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
              style={{ borderColor: 'var(--rush-border)' }}
            >
              {HIERARCHY_LEVEL_ORDER.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {HIERARCHY_LEVEL_LABELS[lvl]}
                </option>
              ))}
            </select>
          </div>

          {/* Program selector */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label htmlFor="cat-program-select" className="text-xs font-semibold" style={{ color: 'var(--rush-on-muted)' }}>
                Program
              </label>
              <button
                type="button"
                onClick={() => setQuickLevel('PROGRAM')}
                className="text-[11px] font-semibold inline-flex items-center gap-1 hover:opacity-80"
                style={{ color: 'var(--rush-primary)' }}
              >
                <Plus className="w-3 h-3" />
                <span>New Program</span>
              </button>
            </div>
            <select
              id="cat-program-select"
              value={programId}
              onChange={(e) => handleProgramChange(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
              style={{ borderColor: 'var(--rush-border)' }}
            >
              <option value="">None</option>
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {/* Course selector */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label htmlFor="cat-course-select" className="text-xs font-semibold" style={{ color: 'var(--rush-on-muted)' }}>
                Course
              </label>
              <button
                type="button"
                onClick={() => setQuickLevel('COURSE')}
                className="text-[11px] font-semibold inline-flex items-center gap-1 hover:opacity-80"
                style={{ color: 'var(--rush-primary)' }}
              >
                <Plus className="w-3 h-3" />
                <span>New Course</span>
              </button>
            </div>
            <select
              id="cat-course-select"
              value={courseId}
              onChange={(e) => handleCourseChange(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
              style={{ borderColor: 'var(--rush-border)' }}
            >
              <option value="">None</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Major Topic selector */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label htmlFor="cat-topic-select" className="text-xs font-semibold" style={{ color: 'var(--rush-on-muted)' }}>
                Major Topic (optional)
              </label>
              <button
                type="button"
                onClick={() => setQuickLevel('TOPIC')}
                className="text-[11px] font-semibold inline-flex items-center gap-1 hover:opacity-80"
                style={{ color: 'var(--rush-primary)' }}
              >
                <Plus className="w-3 h-3" />
                <span>New Topic</span>
              </button>
            </div>
            <select
              id="cat-topic-select"
              value={topicId}
              onChange={(e) => handleTopicChange(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border bg-transparent text-sm outline-none"
              style={{ borderColor: 'var(--rush-border)' }}
            >
              <option value="">None</option>
              {topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          {/* Optional Subtopic & Specific Learning Area overrides */}
          {(assignedLevel === 'SUBTOPIC' || assignedLevel === 'SPECIFIC_LEARNING_AREA') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="cat-subtopic-input"
                  className="text-xs font-semibold block"
                  style={{ color: 'var(--rush-on-muted)' }}
                >
                  Subtopic (optional)
                </label>
                <input
                  id="cat-subtopic-input"
                  type="text"
                  value={subtopicLabel}
                  onChange={(e) => {
                    setSubtopicLabel(e.target.value);
                    setManualHierarchyDirty(true);
                  }}
                  placeholder="e.g., Asthma, Hypertension"
                  className="w-full px-3 py-2 rounded-xl border bg-transparent text-sm outline-none"
                  style={{ borderColor: 'var(--rush-border)' }}
                />
              </div>
              {assignedLevel === 'SPECIFIC_LEARNING_AREA' && (
                <div className="space-y-1">
                  <label
                    htmlFor="cat-area-input"
                    className="text-xs font-semibold block"
                    style={{ color: 'var(--rush-on-muted)' }}
                  >
                    Learning Area (optional)
                  </label>
                  <input
                    id="cat-area-input"
                    type="text"
                    value={areaLabel}
                    onChange={(e) => {
                      setAreaLabel(e.target.value);
                      setManualHierarchyDirty(true);
                    }}
                    placeholder="e.g., Medications, Nursing Management"
                    className="w-full px-3 py-2 rounded-xl border bg-transparent text-sm outline-none"
                    style={{ borderColor: 'var(--rush-border)' }}
                  />
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setProgramId('');
                setCourseId('');
                setTopicId('');
              }}
              className="text-xs font-medium hover:opacity-80"
              style={{ color: 'var(--rush-on-muted)' }}
            >
              Clear Categories
            </button>
            <div className="flex items-center gap-2">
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
                Apply
              </button>
            </div>
          </div>
        </form>

        {/* Inline quick category creator */}
        {quickLevel && (
          <form
            onSubmit={handleQuickCreate}
            className="rounded-xl p-3.5 rush-subsurface space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold flex items-center gap-1.5">
                <FolderPlus className="w-3.5 h-3.5" style={{ color: 'var(--rush-primary)' }} />
                <span>
                  Create {quickLevel === 'PROGRAM' ? 'Program' : quickLevel === 'COURSE' ? 'Course' : 'Topic'}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setQuickLevel(null);
                  setQuickName('');
                }}
                className="text-xs opacity-70 hover:opacity-100"
              >
                Dismiss
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={quickName}
                onChange={(e) => setQuickName(e.target.value)}
                placeholder={`New ${quickLevel.toLowerCase()} name...`}
                autoFocus
                className="flex-1 px-3 py-1.5 rounded-lg border bg-transparent text-sm outline-none"
                style={{ borderColor: 'var(--rush-border)' }}
              />
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
              >
                Add
              </button>
            </div>
          </form>
        )}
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
