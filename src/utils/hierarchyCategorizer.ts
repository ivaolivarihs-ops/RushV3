import {
  HIERARCHY_LEVEL_LABELS,
  HIERARCHY_METADATA_SCHEMA_VERSION,
  normalizeCategoryLevel,
  normalizeHierarchyLevel,
  type CategoryEntity,
  type DeckCategorizationRecord,
  type DeckEntity,
  type HierarchicalCategorizationMetadata,
  type HierarchyLevel,
  type HierarchyNodeRef,
  type RushCollection,
} from '../types/rush';
import { resolveDeckCategorizationIds } from './deckOrganizer';

type ConcreteHierarchyLevel = Exclude<HierarchyLevel, 'UNCLASSIFIED'>;

export function isExcludedFromCategorization(
  record: DeckCategorizationRecord | null | undefined,
): boolean {
  return Boolean(
    record &&
      (record.source === 'UNCATEGORIZED' ||
        record.source === 'NORMAL' ||
        record.assignedLevel === 'UNCLASSIFIED'),
  );
}

function hasValidUserCategoryId(
  deck: DeckEntity,
  categoriesById: ReadonlyMap<string, CategoryEntity>,
): boolean {
  const ids = [
    deck.programCategoryId,
    deck.courseCategoryId,
    deck.topicCategoryId,
    deck.categoryId,
  ];
  return ids.some((id) => {
    if (!id || id.startsWith('auto-cat:')) return false;
    const cat = categoriesById.get(id);
    return Boolean(cat && !cat.deletedAt && cat.name.trim());
  });
}

function slugifyId(prefix: string, label: string): string {
  const clean = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${prefix}:${clean || 'unnamed'}`;
}

export function nextLevelDown(level: ConcreteHierarchyLevel): ConcreteHierarchyLevel {
  switch (level) {
    case 'PROGRAM':
      return 'COURSE';
    case 'COURSE':
      return 'MAJOR_TOPIC';
    case 'MAJOR_TOPIC':
      return 'SUBTOPIC';
    case 'SUBTOPIC':
      return 'SPECIFIC_LEARNING_AREA';
    case 'SPECIFIC_LEARNING_AREA':
      return 'SPECIFIC_LEARNING_AREA';
  }
}

export function inferStructuralLevel(
  parentLevel: ConcreteHierarchyLevel | null | undefined,
): ConcreteHierarchyLevel {
  return parentLevel ? nextLevelDown(parentLevel) : 'PROGRAM';
}

export function inferCategoryLevelForParent(
  parentCategory: Pick<CategoryEntity, 'level'> | null | undefined,
): 'PROGRAM' | 'COURSE' | 'TOPIC' {
  if (!parentCategory) return 'PROGRAM';
  const parentLevel = normalizeCategoryLevel(parentCategory.level);
  if (parentLevel === 'PROGRAM') return 'COURSE';
  return 'TOPIC';
}

export function inferHierarchyLevelForCategoryParent(
  parentCategory: Pick<CategoryEntity, 'id' | 'parentCategoryId' | 'level'> | null | undefined,
  categoriesById?: ReadonlyMap<string, CategoryEntity>,
): ConcreteHierarchyLevel {
  if (!parentCategory) return 'PROGRAM';
  let depth = 1;
  let cursorId = parentCategory.parentCategoryId ?? null;
  const visited = new Set<string>([parentCategory.id]);
  while (cursorId && categoriesById && !visited.has(cursorId)) {
    visited.add(cursorId);
    depth += 1;
    cursorId = categoriesById.get(cursorId)?.parentCategoryId ?? null;
  }
  const normalized = normalizeCategoryLevel(parentCategory.level);
  if (depth === 1 && normalized === 'COURSE') depth = 2;
  else if (depth === 1 && normalized === 'TOPIC') depth = 3;
  if (depth <= 1) return 'COURSE';
  if (depth === 2) return 'MAJOR_TOPIC';
  if (depth === 3) return 'SUBTOPIC';
  return 'SPECIFIC_LEARNING_AREA';
}

function levelRank(level: HierarchyLevel): number {
  switch (level) {
    case 'PROGRAM':
      return 1;
    case 'COURSE':
      return 2;
    case 'MAJOR_TOPIC':
      return 3;
    case 'SUBTOPIC':
      return 4;
    case 'SPECIFIC_LEARNING_AREA':
      return 5;
    case 'UNCLASSIFIED':
      return 99;
  }
}

function buildAutoDeckRecord(params: {
  deck: DeckEntity;
  assignedLevel: ConcreteHierarchyLevel;
  confidence: number;
  reason: string;
  deckById: ReadonlyMap<string, DeckEntity>;
  assignedByDeckId: ReadonlyMap<string, ConcreteHierarchyLevel>;
  categoriesById: ReadonlyMap<string, CategoryEntity>;
  nowMs: number;
}): DeckCategorizationRecord {
  const { deck, assignedLevel, confidence, reason, deckById, assignedByDeckId, categoriesById, nowMs } =
    params;

  const slots: Record<ConcreteHierarchyLevel, HierarchyNodeRef | null> = {
    PROGRAM: null,
    COURSE: null,
    MAJOR_TOPIC: null,
    SUBTOPIC: null,
    SPECIFIC_LEARNING_AREA: null,
  };

  const selfRank = levelRank(assignedLevel);

  // 1. Seed slots from explicit non-auto user CategoryEntity assignments so decks assigned to
  // a user Program/Course/Major Topic category anchor cleanly to that category instead of
  // promoting the deck title into a duplicate top-level Program.
  const resolvedCats = resolveDeckCategorizationIds(deck, categoriesById);
  const explicitUserProg =
    resolvedCats.programCategoryId && !resolvedCats.programCategoryId.startsWith('auto-cat:')
      ? categoriesById.get(resolvedCats.programCategoryId)
      : undefined;
  const explicitUserCourse =
    resolvedCats.courseCategoryId && !resolvedCats.courseCategoryId.startsWith('auto-cat:')
      ? categoriesById.get(resolvedCats.courseCategoryId)
      : undefined;
  const explicitUserTopic =
    resolvedCats.topicCategoryId && !resolvedCats.topicCategoryId.startsWith('auto-cat:')
      ? categoriesById.get(resolvedCats.topicCategoryId)
      : undefined;

  if (resolvedCats.programCategoryId) {
    const cat = categoriesById.get(resolvedCats.programCategoryId);
    if (cat?.name.trim() && (levelRank('PROGRAM') < selfRank || Boolean(explicitUserProg))) {
      slots.PROGRAM = { id: `cat:${cat.id}`, label: cat.name.trim(), level: 'PROGRAM' };
    }
  }
  if (resolvedCats.courseCategoryId) {
    const cat = categoriesById.get(resolvedCats.courseCategoryId);
    if (cat?.name.trim() && (levelRank('COURSE') < selfRank || Boolean(explicitUserCourse))) {
      slots.COURSE = { id: `cat:${cat.id}`, label: cat.name.trim(), level: 'COURSE' };
    }
  }
  if (resolvedCats.topicCategoryId) {
    const cat = categoriesById.get(resolvedCats.topicCategoryId);
    if (cat?.name.trim() && (levelRank('MAJOR_TOPIC') < selfRank || Boolean(explicitUserTopic))) {
      slots.MAJOR_TOPIC = { id: `cat:${cat.id}`, label: cat.name.trim(), level: 'MAJOR_TOPIC' };
    }
  }

  // 2. Walk deck ancestors from root down to self, overlaying actual parent-child deck hierarchy
  // without clobbering explicit user-assigned category slots.
  const chain: DeckEntity[] = [];
  const visited = new Set<string>();
  let cur: DeckEntity | undefined = deck;
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentDeckId ? deckById.get(cur.parentDeckId) : undefined;
  }

  for (const node of chain) {
    const lvl = node.id === deck.id ? assignedLevel : assignedByDeckId.get(node.id);
    if (!lvl) continue;
    if (
      (lvl === 'PROGRAM' && explicitUserProg && slots.PROGRAM) ||
      (lvl === 'COURSE' && explicitUserCourse && slots.COURSE) ||
      (lvl === 'MAJOR_TOPIC' && explicitUserTopic && slots.MAJOR_TOPIC)
    ) {
      continue;
    }
    const cleanTitle = node.title.trim() || 'Untitled Deck';
    slots[lvl] = {
      id: `deck:${node.id}`,
      label: cleanTitle,
      level: lvl,
    };
  }

  // Ensure levels deeper than the deck's own assignedLevel are never populated
  if (selfRank < levelRank('COURSE')) slots.COURSE = null;
  if (selfRank < levelRank('MAJOR_TOPIC')) slots.MAJOR_TOPIC = null;
  if (selfRank < levelRank('SUBTOPIC')) slots.SUBTOPIC = null;
  if (selfRank < levelRank('SPECIFIC_LEARNING_AREA')) slots.SPECIFIC_LEARNING_AREA = null;

  return {
    deckId: deck.id,
    assignedLevel,
    parentDeckId: deck.parentDeckId ?? null,
    source: 'AUTO',
    isManualOverride: false,
    confidence,
    reason,
    program: slots.PROGRAM,
    course: slots.COURSE,
    majorTopic: slots.MAJOR_TOPIC,
    subtopic: slots.SUBTOPIC,
    specificLearningArea: slots.SPECIFIC_LEARNING_AREA,
    categoryIds: {
      categoryId: resolvedCats.categoryId,
      programCategoryId: resolvedCats.programCategoryId,
      courseCategoryId: resolvedCats.courseCategoryId,
      topicCategoryId: resolvedCats.topicCategoryId,
    },
    updatedAt: nowMs,
  };
}

/**
 * Automatically derives the 5-tier academic hierarchy strictly from parent-child deck relationships:
 *   Top-level deck (depth 0) -> PROGRAM
 *   Immediate subdeck (depth 1) -> COURSE
 *   Subdeck of Course (depth 2) -> MAJOR_TOPIC
 *   Subdeck of Major Topic (depth 3) -> SUBTOPIC
 *   Deeper subdecks (depth 4+) -> SPECIFIC_LEARNING_AREA
 *
 * Preserves manual overrides whenever a deck's parent has not changed, migrates legacy v1 metadata,
 * and recalculates moved decks + non-manual descendants deterministically.
 */
export function reconcileCategorizationMetadata(
  collection: Pick<RushCollection, 'decks' | 'cards' | 'categories' | 'categorizationMetadata'>,
  options?: {
    nowMs?: number;
    forceAutoRedetect?: boolean;
  },
): HierarchicalCategorizationMetadata {
  const nowMs = options?.nowMs ?? Date.now();
  const forceAutoRedetect = options?.forceAutoRedetect ?? false;

  const activeDecks = collection.decks.filter((d) => !d.deletedAt);
  const deckById = new Map(activeDecks.map((d) => [d.id, d]));
  const categoriesById = new Map(
    collection.categories.filter((c) => !c.deletedAt).map((c) => [c.id, c]),
  );
  const storedMeta = collection.categorizationMetadata;
  const isLegacySchema = (storedMeta?.schemaVersion ?? 0) < HIERARCHY_METADATA_SCHEMA_VERSION;
  const existingRecords = storedMeta?.records ?? {};

  const depthByDeck = new Map<string, number>();
  const getDepth = (id: string): number => {
    const cached = depthByDeck.get(id);
    if (cached !== undefined) return cached;
    let depth = 0;
    let cur = deckById.get(id)?.parentDeckId ?? null;
    const seen = new Set<string>([id]);
    while (cur && deckById.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      depth++;
      cur = deckById.get(cur)?.parentDeckId ?? null;
    }
    depthByDeck.set(id, depth);
    return depth;
  };

  // Pass 1: Top-down structural assignment — roots are PROGRAM unless anchored to an explicit
  // user Course/Topic category or carrying a valid current-schema non-PROGRAM classification;
  // children strictly cascade +1 tier down.
  const topDownDecks = [...activeDecks].sort((a, b) => getDepth(a.id) - getDepth(b.id));
  const finalAssignedLevel = new Map<string, ConcreteHierarchyLevel>();
  const excludedSourceByDeck = new Map<string, 'UNCATEGORIZED' | 'NORMAL'>();
  const finalConfidence = new Map<string, number>();
  const finalReason = new Map<string, string>();
  const manualPreservedIds = new Set<string>();
  const existingAutoPreservedIds = new Set<string>();

  for (const deck of topDownDecks) {
    const existing = existingRecords[deck.id];
    const parentDeck = deck.parentDeckId ? deckById.get(deck.parentDeckId) : undefined;
    const parentLevel = parentDeck ? finalAssignedLevel.get(parentDeck.id) : undefined;
    const parentIsExcluded = Boolean(parentDeck && excludedSourceByDeck.has(parentDeck.id));
    const parentChanged = Boolean(
      existing && (existing.parentDeckId ?? null) !== (deck.parentDeckId ?? null),
    );
    const isManualLocked = Boolean(
      existing &&
        (existing.isManualOverride || existing.source === 'MANUAL') &&
        existing.assignedLevel !== 'UNCLASSIFIED' &&
        !parentChanged,
    );

    const isExcluded = isExcludedFromCategorization(existing);
    const isExplicitNormal = existing?.source === 'NORMAL';
    const parentWasExcluded = Boolean(
      parentDeck && isExcludedFromCategorization(existingRecords[parentDeck.id]),
    );
    const parentBecameCategorized = Boolean(
      parentDeck && parentWasExcluded && !parentIsExcluded && parentLevel,
    );
    const hasValidCat = hasValidUserCategoryId(deck, categoriesById);
    const keepExcluded =
      (isExcluded &&
        (!parentChanged || !parentLevel) &&
        !(parentBecameCategorized && !isExplicitNormal)) ||
      (Boolean(parentDeck) && parentIsExcluded && !hasValidCat && !isManualLocked);

    if (keepExcluded) {
      const keptSource: 'UNCATEGORIZED' | 'NORMAL' =
        existing?.source === 'NORMAL' ? 'NORMAL' : 'UNCATEGORIZED';
      excludedSourceByDeck.set(deck.id, keptSource);
      finalConfidence.set(deck.id, 1.0);
      finalReason.set(
        deck.id,
        keptSource === 'NORMAL' ? 'Normal deck (no categorical role)' : 'No category assigned',
      );
      continue;
    }

    if (isManualLocked && existing && existing.assignedLevel !== 'UNCLASSIFIED') {
      finalAssignedLevel.set(deck.id, existing.assignedLevel);
      finalConfidence.set(deck.id, existing.confidence);
      finalReason.set(deck.id, existing.reason);
      manualPreservedIds.add(deck.id);
      continue;
    }

    // Check explicit non-auto user category assignment on root decks so assigning a deck
    // directly to a Major Topic or Course category never promotes it into a top-level Program.
    const resolvedCats = resolveDeckCategorizationIds(deck, categoriesById);
    const hasExplicitTopicCat = Boolean(
      resolvedCats.topicCategoryId &&
        !resolvedCats.topicCategoryId.startsWith('auto-cat:') &&
        categoriesById.has(resolvedCats.topicCategoryId),
    );
    const hasExplicitCourseCat = Boolean(
      resolvedCats.courseCategoryId &&
        !resolvedCats.courseCategoryId.startsWith('auto-cat:') &&
        categoriesById.has(resolvedCats.courseCategoryId),
    );

    if (!parentDeck && (hasExplicitTopicCat || hasExplicitCourseCat)) {
      const catLevel: ConcreteHierarchyLevel = hasExplicitTopicCat ? 'MAJOR_TOPIC' : 'COURSE';
      finalAssignedLevel.set(deck.id, catLevel);
      finalConfidence.set(deck.id, 1.0);
      finalReason.set(
        deck.id,
        `Categorized via explicit ${HIERARCHY_LEVEL_LABELS[catLevel]} category`,
      );
      continue;
    }

    // Preserve valid current-schema non-PROGRAM records (e.g., imported/partial Major Topic records)
    // so they are never erroneously promoted into top-level Programs.
    if (
      !parentDeck &&
      !isLegacySchema &&
      !forceAutoRedetect &&
      !parentChanged &&
      existing &&
      existing.assignedLevel !== 'PROGRAM' &&
      existing.assignedLevel !== 'UNCLASSIFIED' &&
      Boolean(
        existing.course ||
          existing.majorTopic ||
          existing.subtopic ||
          existing.specificLearningArea,
      )
    ) {
      finalAssignedLevel.set(deck.id, existing.assignedLevel);
      finalConfidence.set(deck.id, existing.confidence);
      finalReason.set(deck.id, existing.reason);
      existingAutoPreservedIds.add(deck.id);
      continue;
    }

    const expectedLevel = inferStructuralLevel(parentLevel);
    finalAssignedLevel.set(deck.id, expectedLevel);
    finalConfidence.set(deck.id, 1.0);
    finalReason.set(
      deck.id,
      parentDeck && parentLevel
        ? `Automatically assigned as ${HIERARCHY_LEVEL_LABELS[expectedLevel]} under ${HIERARCHY_LEVEL_LABELS[parentLevel]} "${parentDeck.title}"`
        : 'Automatically assigned as top-level Program',
    );
  }

  // Pass 2: Assemble final records, preserving manual overrides & excluded decks cleanly.
  const records: Record<string, DeckCategorizationRecord> = {};
  for (const deck of topDownDecks) {
    const existing = existingRecords[deck.id];
    const resolvedCats = resolveDeckCategorizationIds(deck, categoriesById);
    const excludedSource = excludedSourceByDeck.get(deck.id);

    if (excludedSource) {
      records[deck.id] = {
        deckId: deck.id,
        assignedLevel: 'UNCLASSIFIED',
        parentDeckId: deck.parentDeckId ?? null,
        source: excludedSource,
        isManualOverride: false,
        confidence: 1.0,
        reason:
          excludedSource === 'NORMAL'
            ? 'Normal deck (no categorical role)'
            : 'No category assigned',
        program: null,
        course: null,
        majorTopic: null,
        subtopic: null,
        specificLearningArea: null,
        categoryIds: {
          categoryId: null,
          programCategoryId: null,
          courseCategoryId: null,
          topicCategoryId: null,
        },
        updatedAt: existing?.updatedAt ?? nowMs,
      };
      continue;
    }

    const expectedLevel = finalAssignedLevel.get(deck.id) ?? 'PROGRAM';

    if ((manualPreservedIds.has(deck.id) || existingAutoPreservedIds.has(deck.id)) && existing) {
      records[deck.id] = {
        ...existing,
        deckId: deck.id,
        assignedLevel: normalizeHierarchyLevel(existing.assignedLevel),
        parentDeckId: deck.parentDeckId ?? null,
        categoryIds: {
          categoryId: resolvedCats.categoryId,
          programCategoryId: resolvedCats.programCategoryId,
          courseCategoryId: resolvedCats.courseCategoryId,
          topicCategoryId: resolvedCats.topicCategoryId,
        },
      };
      continue;
    }

    const built = buildAutoDeckRecord({
      deck,
      assignedLevel: expectedLevel,
      confidence: finalConfidence.get(deck.id) ?? 1.0,
      reason: finalReason.get(deck.id) ?? 'Automatically assigned from deck hierarchy',
      deckById,
      assignedByDeckId: finalAssignedLevel,
      categoriesById,
      nowMs,
    });

    const refsUnchanged = Boolean(
      existing &&
        !isLegacySchema &&
        !forceAutoRedetect &&
        existing.assignedLevel === built.assignedLevel &&
        (existing.parentDeckId ?? null) === (deck.parentDeckId ?? null) &&
        existing.program?.id === built.program?.id &&
        existing.program?.label === built.program?.label &&
        existing.course?.id === built.course?.id &&
        existing.course?.label === built.course?.label &&
        existing.majorTopic?.id === built.majorTopic?.id &&
        existing.majorTopic?.label === built.majorTopic?.label &&
        existing.subtopic?.id === built.subtopic?.id &&
        existing.subtopic?.label === built.subtopic?.label &&
        existing.specificLearningArea?.id === built.specificLearningArea?.id &&
        existing.specificLearningArea?.label === built.specificLearningArea?.label,
    );

    if (refsUnchanged && existing) {
      records[deck.id] = {
        ...existing,
        deckId: deck.id,
        categoryIds: built.categoryIds,
      };
    } else {
      records[deck.id] = built;
    }
  }

  return {
    schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
    generatedAt: nowMs,
    records,
  };
}

export interface ManualCategorizationInput {
  assignedLevel: HierarchyLevel;
  programLabel?: string | null;
  courseLabel?: string | null;
  majorTopicLabel?: string | null;
  subtopicLabel?: string | null;
  specificLearningAreaLabel?: string | null;
}

function makeManualRef(
  label: string | null | undefined,
  level: ConcreteHierarchyLevel,
  existingRef: HierarchyNodeRef | null,
  prefix: string,
): HierarchyNodeRef | null {
  const clean = label?.trim() ?? '';
  if (!clean) return null;
  if (existingRef && existingRef.label.trim().toLowerCase() === clean.toLowerCase()) {
    return existingRef;
  }
  return {
    id: slugifyId(prefix, clean),
    label: clean,
    level,
  };
}

/**
 * Applies a user's manual hierarchy level & path reassignment for a deck,
 * marking it with `isManualOverride: true` so future auto-detection and `.rush` imports
 * strictly preserve the user's decision.
 */
export function setManualDeckCategorization(
  collection: RushCollection,
  deckId: string,
  input: ManualCategorizationInput,
  nowMs = Date.now(),
): HierarchicalCategorizationMetadata {
  const base = reconcileCategorizationMetadata(collection, { nowMs });
  const deck = collection.decks.find((d) => d.id === deckId && !d.deletedAt);
  if (!deck) return base;

  const existing = base.records[deckId];
  const assignedLevel = normalizeHierarchyLevel(input.assignedLevel);
  const categoriesById = new Map(
    collection.categories.filter((c) => !c.deletedAt).map((c) => [c.id, c]),
  );
  const resolvedCats = resolveDeckCategorizationIds(deck, categoriesById);

  const assignedRank = levelRank(assignedLevel);
  const nextRecord: DeckCategorizationRecord = {
    deckId,
    assignedLevel,
    parentDeckId: deck.parentDeckId ?? null,
    source: 'MANUAL',
    isManualOverride: true,
    confidence: 1,
    reason: 'Manually assigned by user',
    program:
      input.programLabel !== undefined
        ? makeManualRef(input.programLabel, 'PROGRAM', existing?.program ?? null, 'prog')
        : assignedRank >= levelRank('PROGRAM')
          ? (existing?.program ?? null)
          : null,
    course:
      input.courseLabel !== undefined
        ? makeManualRef(input.courseLabel, 'COURSE', existing?.course ?? null, 'course')
        : assignedRank >= levelRank('COURSE')
          ? (existing?.course ?? null)
          : null,
    majorTopic:
      input.majorTopicLabel !== undefined
        ? makeManualRef(input.majorTopicLabel, 'MAJOR_TOPIC', existing?.majorTopic ?? null, 'topic')
        : assignedRank >= levelRank('MAJOR_TOPIC')
          ? (existing?.majorTopic ?? null)
          : null,
    subtopic:
      input.subtopicLabel !== undefined
        ? makeManualRef(input.subtopicLabel, 'SUBTOPIC', existing?.subtopic ?? null, 'subtopic')
        : assignedRank >= levelRank('SUBTOPIC')
          ? (existing?.subtopic ?? null)
          : null,
    specificLearningArea:
      input.specificLearningAreaLabel !== undefined
        ? makeManualRef(
            input.specificLearningAreaLabel,
            'SPECIFIC_LEARNING_AREA',
            existing?.specificLearningArea ?? null,
            'area',
          )
        : assignedRank >= levelRank('SPECIFIC_LEARNING_AREA')
          ? (existing?.specificLearningArea ?? null)
          : null,
    categoryIds: resolvedCats,
    updatedAt: nowMs,
  };

  // Ensure the deck itself appears in its own assigned slot (unless custom label was explicitly given)
  if (assignedLevel === 'PROGRAM' && input.programLabel === undefined) {
    nextRecord.program = { id: `deck:${deck.id}`, label: deck.title.trim(), level: 'PROGRAM' };
  } else if (assignedLevel === 'COURSE' && input.courseLabel === undefined) {
    nextRecord.course = { id: `deck:${deck.id}`, label: deck.title.trim(), level: 'COURSE' };
  } else if (assignedLevel === 'MAJOR_TOPIC' && input.majorTopicLabel === undefined) {
    nextRecord.majorTopic = { id: `deck:${deck.id}`, label: deck.title.trim(), level: 'MAJOR_TOPIC' };
  } else if (assignedLevel === 'SUBTOPIC' && input.subtopicLabel === undefined) {
    nextRecord.subtopic = { id: `deck:${deck.id}`, label: deck.title.trim(), level: 'SUBTOPIC' };
  } else if (assignedLevel === 'SPECIFIC_LEARNING_AREA' && input.specificLearningAreaLabel === undefined) {
    nextRecord.specificLearningArea = {
      id: `deck:${deck.id}`,
      label: deck.title.trim(),
      level: 'SPECIFIC_LEARNING_AREA',
    };
  }

  // Collect all descendant decks so non-manual descendants immediately re-cascade from this deck's new level
  const activeDecks = collection.decks.filter((d) => !d.deletedAt);
  const childrenMap = new Map<string, string[]>();
  for (const d of activeDecks) {
    if (d.parentDeckId) {
      const list = childrenMap.get(d.parentDeckId);
      if (list) list.push(d.id);
      else childrenMap.set(d.parentDeckId, [d.id]);
    }
  }
  const descendantIds = new Set<string>();
  const stack = [...(childrenMap.get(deckId) ?? [])];
  while (stack.length > 0) {
    const curId = stack.pop()!;
    if (!descendantIds.add(curId)) continue;
    for (const childId of childrenMap.get(curId) ?? []) {
      stack.push(childId);
    }
  }

  const nextRecords: Record<string, DeckCategorizationRecord> = {
    ...base.records,
    [deckId]: nextRecord,
  };
  for (const descId of descendantIds) {
    const descRec = nextRecords[descId];
    if (descRec && !descRec.isManualOverride && descRec.source !== 'MANUAL') {
      delete nextRecords[descId];
    }
  }

  const nextCollection: RushCollection = {
    ...collection,
    categorizationMetadata: {
      schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
      generatedAt: nowMs,
      records: nextRecords,
    },
  };

  // Re-evaluate descendants so subdecks automatically cascade Course -> Major Topic -> Subtopic -> Specific Learning Area
  return reconcileCategorizationMetadata(nextCollection, { nowMs, forceAutoRedetect: true });
}

export function confirmDeckCategorization(
  collection: RushCollection,
  deckId: string,
  nowMs = Date.now(),
): HierarchicalCategorizationMetadata {
  const base = reconcileCategorizationMetadata(collection, { nowMs });
  const existing = base.records[deckId];
  if (!existing) return base;
  return {
    schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
    generatedAt: nowMs,
    records: {
      ...base.records,
      [deckId]: {
        ...existing,
        source: 'CONFIRMED',
        isManualOverride: false,
        confidence: 1,
        updatedAt: nowMs,
      },
    },
  };
}

export function resetDeckCategorizationToAuto(
  collection: RushCollection,
  deckId: string,
  nowMs = Date.now(),
): HierarchicalCategorizationMetadata {
  const existing = collection.categorizationMetadata?.records ?? {};
  const nextRecords = { ...existing };
  delete nextRecords[deckId];

  // Cascade reset to non-manual descendants so the entire subtree follows the structural parent hierarchy
  const childrenMap = new Map<string, string[]>();
  for (const d of collection.decks) {
    if (d.deletedAt || !d.parentDeckId) continue;
    const list = childrenMap.get(d.parentDeckId);
    if (list) list.push(d.id);
    else childrenMap.set(d.parentDeckId, [d.id]);
  }
  const visited = new Set<string>([deckId]);
  const stack = [...(childrenMap.get(deckId) ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (!visited.add(cur)) continue;
    const rec = nextRecords[cur];
    if (rec && !rec.isManualOverride && rec.source !== 'MANUAL') {
      delete nextRecords[cur];
    }
    for (const childId of childrenMap.get(cur) ?? []) {
      stack.push(childId);
    }
  }

  return reconcileCategorizationMetadata(
    {
      ...collection,
      categorizationMetadata: {
        schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
        generatedAt: nowMs,
        records: nextRecords,
      },
    },
    { nowMs, forceAutoRedetect: true },
  );
}

function setExcludedDeckState(
  collection: RushCollection,
  deckId: string,
  source: 'UNCATEGORIZED' | 'NORMAL',
  nowMs: number,
): HierarchicalCategorizationMetadata {
  const deck = collection.decks.find((d) => d.id === deckId);
  const existing = collection.categorizationMetadata?.records ?? {};
  if (!deck) {
    return reconcileCategorizationMetadata(collection, { nowMs });
  }
  const excludedRecord: DeckCategorizationRecord = {
    deckId,
    assignedLevel: 'UNCLASSIFIED',
    parentDeckId: deck.parentDeckId ?? null,
    source,
    isManualOverride: false,
    confidence: 1.0,
    reason: source === 'NORMAL' ? 'Normal deck (no categorical role)' : 'No category assigned',
    program: null,
    course: null,
    majorTopic: null,
    subtopic: null,
    specificLearningArea: null,
    categoryIds: {
      categoryId: null,
      programCategoryId: null,
      courseCategoryId: null,
      topicCategoryId: null,
    },
    updatedAt: nowMs,
  };
  return reconcileCategorizationMetadata(
    {
      ...collection,
      categorizationMetadata: {
        schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
        generatedAt: nowMs,
        records: {
          ...existing,
          [deckId]: excludedRecord,
        },
      },
    },
    { nowMs },
  );
}

export function uncategorizeDeck(
  collection: RushCollection,
  deckId: string,
  nowMs = Date.now(),
): HierarchicalCategorizationMetadata {
  return setExcludedDeckState(collection, deckId, 'UNCATEGORIZED', nowMs);
}

export function setDeckAsNormal(
  collection: RushCollection,
  deckId: string,
  nowMs = Date.now(),
): HierarchicalCategorizationMetadata {
  return setExcludedDeckState(collection, deckId, 'NORMAL', nowMs);
}

export function markDecksUncategorized(
  existing: HierarchicalCategorizationMetadata | undefined,
  deckIds: readonly string[],
  decks: readonly DeckEntity[],
  nowMs = Date.now(),
): HierarchicalCategorizationMetadata {
  const nextRecords: Record<string, DeckCategorizationRecord> = {
    ...(existing?.records ?? {}),
  };
  const decksById = new Map(decks.map((d) => [d.id, d]));
  for (const deckId of deckIds) {
    const deck = decksById.get(deckId);
    if (!deck) continue;
    nextRecords[deckId] = {
      deckId,
      assignedLevel: 'UNCLASSIFIED',
      parentDeckId: deck.parentDeckId ?? null,
      source: 'UNCATEGORIZED',
      isManualOverride: false,
      confidence: 1.0,
      reason: 'No category assigned',
      program: null,
      course: null,
      majorTopic: null,
      subtopic: null,
      specificLearningArea: null,
      categoryIds: {
        categoryId: null,
        programCategoryId: null,
        courseCategoryId: null,
        topicCategoryId: null,
      },
      updatedAt: nowMs,
    };
  }
  return {
    schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
    generatedAt: nowMs,
    records: nextRecords,
  };
}

export interface CategoryDeletionResult {
  nextCollection: RushCollection;
  deletedCategory: CategoryEntity | null;
  affectedDeckCount: number;
  reparentedChildCount: number;
}

/**
 * Safely deletes any category (manual, auto-detected, or imported) without deleting decks,
 * flashcards, review history, or child categories. Direct child categories are promoted to
 * the deleted category's parent (or top-level) to eliminate orphaned references, and decks
 * left with no remaining category are marked UNCATEGORIZED so auto-sync never resurrects it.
 */
export function deleteCategorySafely(
  collection: RushCollection,
  categoryId: string,
  nowMs = Date.now(),
): CategoryDeletionResult {
  const target = collection.categories.find((c) => c.id === categoryId && !c.deletedAt) ?? null;
  if (!target) {
    return {
      nextCollection: collection,
      deletedCategory: null,
      affectedDeckCount: 0,
      reparentedChildCount: 0,
    };
  }

  const activeCategoriesById = new Map(
    collection.categories.filter((c) => !c.deletedAt).map((c) => [c.id, c]),
  );
  const promotedParentId =
    target.parentCategoryId &&
    target.parentCategoryId !== categoryId &&
    activeCategoriesById.has(target.parentCategoryId)
      ? target.parentCategoryId
      : null;

  let reparentedChildCount = 0;
  const nextCategories = collection.categories.map((cat) => {
    if (cat.id === categoryId) {
      return { ...cat, deletedAt: nowMs, updatedAt: nowMs };
    }
    if (!cat.deletedAt && cat.parentCategoryId === categoryId) {
      reparentedChildCount++;
      return { ...cat, parentCategoryId: promotedParentId, updatedAt: nowMs };
    }
    return cat;
  });

  const remainingMap = new Map(
    nextCategories.filter((c) => !c.deletedAt).map((c) => [c.id, c]),
  );

  let affectedDeckCount = 0;
  const clearedDeckIds: string[] = [];
  const nextDecks = collection.decks.map((d) => {
    if (d.deletedAt) return d;
    const isAffected =
      d.categoryId === categoryId ||
      d.programCategoryId === categoryId ||
      d.courseCategoryId === categoryId ||
      d.topicCategoryId === categoryId;
    if (!isAffected) return d;
    affectedDeckCount++;
    const cleared = {
      categoryId: d.categoryId === categoryId ? null : d.categoryId,
      programCategoryId: d.programCategoryId === categoryId ? null : (d.programCategoryId ?? null),
      courseCategoryId: d.courseCategoryId === categoryId ? null : (d.courseCategoryId ?? null),
      topicCategoryId: d.topicCategoryId === categoryId ? null : (d.topicCategoryId ?? null),
    };
    const resolved = resolveDeckCategorizationIds(cleared, remainingMap);
    if (
      !resolved.categoryId &&
      !resolved.programCategoryId &&
      !resolved.courseCategoryId &&
      !resolved.topicCategoryId
    ) {
      clearedDeckIds.push(d.id);
    }
    return {
      ...d,
      categoryId: resolved.categoryId,
      programCategoryId: resolved.programCategoryId,
      courseCategoryId: resolved.courseCategoryId,
      topicCategoryId: resolved.topicCategoryId,
      updatedAt: nowMs,
    };
  });

  const nextCards = collection.cards.map((c) =>
    c.categoryId === categoryId ? { ...c, categoryId: null, updatedAt: nowMs } : c,
  );

  const baseMeta =
    clearedDeckIds.length > 0
      ? markDecksUncategorized(collection.categorizationMetadata, clearedDeckIds, nextDecks, nowMs)
      : collection.categorizationMetadata;

  const nextMetadata = reconcileCategorizationMetadata(
    {
      decks: nextDecks,
      cards: nextCards,
      categories: nextCategories,
      categorizationMetadata: baseMeta,
    },
    { nowMs },
  );

  return {
    nextCollection: {
      ...collection,
      categories: nextCategories,
      decks: nextDecks,
      cards: nextCards,
      categorizationMetadata: nextMetadata,
    },
    deletedCategory: target,
    affectedDeckCount,
    reparentedChildCount,
  };
}

export interface CategoryBatchDeletionSnapshot {
  deletedAt: number;
  deletedCategories: CategoryEntity[];
  reparentedChildrenBefore: Array<{ categoryId: string; previousParentId: string | null }>;
  affectedDecksBefore: Array<{
    deckId: string;
    categoryId: string | null;
    programCategoryId: string | null;
    courseCategoryId: string | null;
    topicCategoryId: string | null;
  }>;
  affectedCardsBefore: Array<{ cardId: string; categoryId: string | null }>;
  previousCategorizationRecords: Record<string, DeckCategorizationRecord | undefined>;
}

export interface CategoryBatchDeletionResult {
  nextCollection: RushCollection;
  deletedCategories: CategoryEntity[];
  affectedDeckCount: number;
  reparentedChildCount: number;
  snapshot: CategoryBatchDeletionSnapshot | null;
}

/**
 * Atomically deletes one or many categories (supporting multi-select and Select All) while
 * keeping all decks, flashcards, and review history completely safe. Surviving child categories
 * are promoted to their nearest surviving ancestor, and a full lossless undo snapshot is returned
 * so the Restore arrow can bring back original IDs, parent-child links, deck associations, and
 * categorization metadata in one click.
 */
export function deleteCategoriesBatchSafely(
  collection: RushCollection,
  categoryIds: readonly string[],
  nowMs = Date.now(),
): CategoryBatchDeletionResult {
  const requestedSet = new Set(categoryIds);
  const deletedCategories = collection.categories.filter(
    (c) => !c.deletedAt && requestedSet.has(c.id),
  );
  if (deletedCategories.length === 0) {
    return {
      nextCollection: collection,
      deletedCategories: [],
      affectedDeckCount: 0,
      reparentedChildCount: 0,
      snapshot: null,
    };
  }

  const deletedIdSet = new Set(deletedCategories.map((c) => c.id));
  const activeCategoriesById = new Map(
    collection.categories.filter((c) => !c.deletedAt).map((c) => [c.id, c]),
  );

  // Walk up parent chains until we find a surviving (non-deleted) ancestor or top-level (null)
  const findNearestSurvivingAncestor = (startParentId: string | null | undefined): string | null => {
    let cur = startParentId ?? null;
    const visited = new Set<string>();
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      if (!deletedIdSet.has(cur) && activeCategoriesById.has(cur)) {
        return cur;
      }
      cur = activeCategoriesById.get(cur)?.parentCategoryId ?? null;
    }
    return null;
  };

  const reparentedChildrenBefore: Array<{ categoryId: string; previousParentId: string | null }> = [];
  const nextCategories = collection.categories.map((cat) => {
    if (deletedIdSet.has(cat.id)) {
      return { ...cat, deletedAt: nowMs, updatedAt: nowMs };
    }
    if (!cat.deletedAt && cat.parentCategoryId && deletedIdSet.has(cat.parentCategoryId)) {
      const promotedParentId = findNearestSurvivingAncestor(cat.parentCategoryId);
      reparentedChildrenBefore.push({
        categoryId: cat.id,
        previousParentId: cat.parentCategoryId,
      });
      return { ...cat, parentCategoryId: promotedParentId, updatedAt: nowMs };
    }
    return cat;
  });

  const remainingMap = new Map(
    nextCategories.filter((c) => !c.deletedAt).map((c) => [c.id, c]),
  );

  const affectedDecksBefore: CategoryBatchDeletionSnapshot['affectedDecksBefore'] = [];
  const previousCategorizationRecords: Record<string, DeckCategorizationRecord | undefined> = {};
  const existingRecords = collection.categorizationMetadata?.records ?? {};
  const clearedDeckIds: string[] = [];

  const nextDecks = collection.decks.map((d) => {
    if (d.deletedAt) return d;
    const isAffected =
      (d.categoryId != null && deletedIdSet.has(d.categoryId)) ||
      (d.programCategoryId != null && deletedIdSet.has(d.programCategoryId)) ||
      (d.courseCategoryId != null && deletedIdSet.has(d.courseCategoryId)) ||
      (d.topicCategoryId != null && deletedIdSet.has(d.topicCategoryId));
    if (!isAffected) return d;

    affectedDecksBefore.push({
      deckId: d.id,
      categoryId: d.categoryId ?? null,
      programCategoryId: d.programCategoryId ?? null,
      courseCategoryId: d.courseCategoryId ?? null,
      topicCategoryId: d.topicCategoryId ?? null,
    });
    previousCategorizationRecords[d.id] = existingRecords[d.id];

    const cleared = {
      categoryId: d.categoryId && deletedIdSet.has(d.categoryId) ? null : d.categoryId,
      programCategoryId:
        d.programCategoryId && deletedIdSet.has(d.programCategoryId)
          ? null
          : (d.programCategoryId ?? null),
      courseCategoryId:
        d.courseCategoryId && deletedIdSet.has(d.courseCategoryId)
          ? null
          : (d.courseCategoryId ?? null),
      topicCategoryId:
        d.topicCategoryId && deletedIdSet.has(d.topicCategoryId)
          ? null
          : (d.topicCategoryId ?? null),
    };
    const resolved = resolveDeckCategorizationIds(cleared, remainingMap);
    if (
      !resolved.categoryId &&
      !resolved.programCategoryId &&
      !resolved.courseCategoryId &&
      !resolved.topicCategoryId
    ) {
      clearedDeckIds.push(d.id);
    }
    return {
      ...d,
      categoryId: resolved.categoryId,
      programCategoryId: resolved.programCategoryId,
      courseCategoryId: resolved.courseCategoryId,
      topicCategoryId: resolved.topicCategoryId,
      updatedAt: nowMs,
    };
  });

  const affectedCardsBefore: Array<{ cardId: string; categoryId: string | null }> = [];
  const nextCards = collection.cards.map((c) => {
    if (c.categoryId && deletedIdSet.has(c.categoryId)) {
      affectedCardsBefore.push({ cardId: c.id, categoryId: c.categoryId });
      return { ...c, categoryId: null, updatedAt: nowMs };
    }
    return c;
  });

  const baseMeta =
    clearedDeckIds.length > 0
      ? markDecksUncategorized(collection.categorizationMetadata, clearedDeckIds, nextDecks, nowMs)
      : collection.categorizationMetadata;

  const nextMetadata = reconcileCategorizationMetadata(
    {
      decks: nextDecks,
      cards: nextCards,
      categories: nextCategories,
      categorizationMetadata: baseMeta,
    },
    { nowMs },
  );

  return {
    nextCollection: {
      ...collection,
      categories: nextCategories,
      decks: nextDecks,
      cards: nextCards,
      categorizationMetadata: nextMetadata,
    },
    deletedCategories,
    affectedDeckCount: affectedDecksBefore.length,
    reparentedChildCount: reparentedChildrenBefore.length,
    snapshot: {
      deletedAt: nowMs,
      deletedCategories,
      reparentedChildrenBefore,
      affectedDecksBefore,
      affectedCardsBefore,
      previousCategorizationRecords,
    },
  };
}

/**
 * Restores a single or batch category deletion snapshot with 100% fidelity: original IDs,
 * parent-child hierarchy, deck/card category assignments, and categorization metadata.
 */
export function restoreCategoriesBatchSnapshot(
  collection: RushCollection,
  snapshot: CategoryBatchDeletionSnapshot,
  nowMs = Date.now(),
): { nextCollection: RushCollection; restoredCount: number } {
  const restoredById = new Map(snapshot.deletedCategories.map((c) => [c.id, c]));
  const reparentById = new Map(
    snapshot.reparentedChildrenBefore.map((r) => [r.categoryId, r.previousParentId]),
  );
  const deckBeforeById = new Map(snapshot.affectedDecksBefore.map((d) => [d.deckId, d]));
  const cardBeforeById = new Map(snapshot.affectedCardsBefore.map((c) => [c.cardId, c.categoryId]));

  let restoredCount = 0;
  const existingCatIds = new Set(collection.categories.map((c) => c.id));
  const nextCategories = collection.categories.map((cat) => {
    const original = restoredById.get(cat.id);
    if (original) {
      if (cat.deletedAt != null) restoredCount++;
      return {
        ...original,
        deletedAt: null,
        updatedAt: nowMs,
      };
    }
    if (reparentById.has(cat.id) && !cat.deletedAt) {
      return {
        ...cat,
        parentCategoryId: reparentById.get(cat.id) ?? null,
        updatedAt: nowMs,
      };
    }
    return cat;
  });

  // If a deleted category was somehow purged from the array, re-insert it with its original ID
  for (const original of snapshot.deletedCategories) {
    if (!existingCatIds.has(original.id)) {
      nextCategories.push({ ...original, deletedAt: null, updatedAt: nowMs });
      restoredCount++;
    }
  }

  const nextDecks = collection.decks.map((d) => {
    const prev = deckBeforeById.get(d.id);
    if (!prev || d.deletedAt) return d;
    return {
      ...d,
      categoryId: prev.categoryId,
      programCategoryId: prev.programCategoryId,
      courseCategoryId: prev.courseCategoryId,
      topicCategoryId: prev.topicCategoryId,
      updatedAt: nowMs,
    };
  });

  const nextCards = collection.cards.map((c) => {
    if (!cardBeforeById.has(c.id) || c.deletedAt) return c;
    return {
      ...c,
      categoryId: cardBeforeById.get(c.id) ?? null,
      updatedAt: nowMs,
    };
  });

  const nextRecords: Record<string, DeckCategorizationRecord> = {
    ...(collection.categorizationMetadata?.records ?? {}),
  };
  for (const [deckId, prevRec] of Object.entries(snapshot.previousCategorizationRecords)) {
    if (prevRec) {
      nextRecords[deckId] = { ...prevRec, updatedAt: nowMs };
    } else {
      delete nextRecords[deckId];
    }
  }

  const reconciledMeta = reconcileCategorizationMetadata(
    {
      decks: nextDecks,
      cards: nextCards,
      categories: nextCategories,
      categorizationMetadata: {
        schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
        generatedAt: nowMs,
        records: nextRecords,
      },
    },
    { nowMs },
  );

  return {
    nextCollection: {
      ...collection,
      categories: nextCategories,
      decks: nextDecks,
      cards: nextCards,
      categorizationMetadata: reconciledMeta,
    },
    restoredCount,
  };
}

/**
 * Fallback restore when the user clicks the Restore arrow after a page reload: restores the most
 * recently soft-deleted category batch from Trash (sharing the latest `deletedAt` timestamp).
 */
export function restoreLatestDeletedCategoriesBatch(
  collection: RushCollection,
  nowMs = Date.now(),
): { nextCollection: RushCollection; restoredCategories: CategoryEntity[] } {
  const deleted = collection.categories.filter((c) => c.deletedAt != null);
  if (deleted.length === 0) {
    return { nextCollection: collection, restoredCategories: [] };
  }
  const latestDeletedAt = deleted.reduce((max, c) => Math.max(max, c.deletedAt ?? 0), 0);
  const toRestore = deleted.filter((c) => c.deletedAt === latestDeletedAt);
  const toRestoreIds = new Set(toRestore.map((c) => c.id));

  const nextCategories = collection.categories.map((c) =>
    toRestoreIds.has(c.id) ? { ...c, deletedAt: null, updatedAt: nowMs } : c,
  );
  const nextMetadata = reconcileCategorizationMetadata(
    {
      decks: collection.decks,
      cards: collection.cards,
      categories: nextCategories,
      categorizationMetadata: collection.categorizationMetadata,
    },
    { nowMs },
  );

  return {
    nextCollection: {
      ...collection,
      categories: nextCategories,
      categorizationMetadata: nextMetadata,
    },
    restoredCategories: toRestore,
  };
}

export function inferCategoryTargetForDeck(
  deckId: string,
  decks: readonly DeckEntity[],
  categories: readonly CategoryEntity[],
  existingMetadata?: HierarchicalCategorizationMetadata,
): { level: 'PROGRAM' | 'COURSE' | 'TOPIC'; parentCategoryId: string | null } {
  const activeDecksById = new Map(decks.filter((d) => !d.deletedAt).map((d) => [d.id, d]));
  const activeCatsById = new Map(categories.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
  const deck = activeDecksById.get(deckId);
  if (!deck || !deck.parentDeckId) {
    return { level: 'PROGRAM', parentCategoryId: null };
  }
  const parentDeck = activeDecksById.get(deck.parentDeckId);
  if (!parentDeck) {
    return { level: 'PROGRAM', parentCategoryId: null };
  }
  const parentRec = existingMetadata?.records[parentDeck.id];
  const parentLvl =
    parentRec && !isExcludedFromCategorization(parentRec) ? parentRec.assignedLevel : null;
  const parentValidProg =
    parentDeck.programCategoryId && activeCatsById.has(parentDeck.programCategoryId)
      ? parentDeck.programCategoryId
      : null;
  const parentValidCourse =
    parentDeck.courseCategoryId && activeCatsById.has(parentDeck.courseCategoryId)
      ? parentDeck.courseCategoryId
      : null;
  const parentValidTopic =
    parentDeck.topicCategoryId && activeCatsById.has(parentDeck.topicCategoryId)
      ? parentDeck.topicCategoryId
      : null;

  if (parentLvl === 'PROGRAM') {
    return { level: 'COURSE', parentCategoryId: parentValidProg };
  }
  if (parentLvl === 'COURSE') {
    return { level: 'TOPIC', parentCategoryId: parentValidCourse ?? parentValidProg };
  }
  if (
    parentLvl === 'MAJOR_TOPIC' ||
    parentLvl === 'SUBTOPIC' ||
    parentLvl === 'SPECIFIC_LEARNING_AREA'
  ) {
    return {
      level: 'TOPIC',
      parentCategoryId: parentValidTopic ?? parentValidCourse ?? parentValidProg,
    };
  }
  if (parentValidCourse) return { level: 'TOPIC', parentCategoryId: parentValidCourse };
  if (parentValidProg) return { level: 'COURSE', parentCategoryId: parentValidProg };
  return { level: 'PROGRAM', parentCategoryId: null };
}

/**
 * Formats the non-null tiers of a deck's 5-level hierarchy path cleanly (skipping absent levels).
 */
export function formatHierarchyPath(record: DeckCategorizationRecord | null | undefined): string {
  if (!record) return '';
  const parts = [
    record.program?.label,
    record.course?.label,
    record.majorTopic?.label,
    record.subtopic?.label,
    record.specificLearningArea?.label,
  ].filter((v): v is string => Boolean(v && v.trim().length > 0));
  return Array.from(new Set(parts)).join(' › ');
}

/**
 * Remaps a DeckCategorizationRecord when importing a `.rush` archive into another collection
 * (preserving stable IDs, manual overrides, and parent-child associations).
 */
export function remapCategorizationRecordForImport(
  record: DeckCategorizationRecord,
  deckIdMap: ReadonlyMap<string, string>,
  categoryIdMap: ReadonlyMap<string, string>,
): DeckCategorizationRecord | null {
  const targetDeckId = deckIdMap.get(record.deckId);
  if (!targetDeckId) return null;

  const remapRef = (ref: HierarchyNodeRef | null | undefined): HierarchyNodeRef | null => {
    if (!ref || !ref.label?.trim()) return null;
    if (ref.id.startsWith('deck:')) {
      const oldId = ref.id.slice(5);
      const mapped = deckIdMap.get(oldId) ?? oldId;
      return { ...ref, id: `deck:${mapped}` };
    }
    if (ref.id.startsWith('cat:')) {
      const oldId = ref.id.slice(4);
      const mapped = categoryIdMap.get(oldId) ?? oldId;
      return { ...ref, id: `cat:${mapped}` };
    }
    return { ...ref };
  };

  const mappedParent = record.parentDeckId
    ? (deckIdMap.get(record.parentDeckId) ?? record.parentDeckId)
    : null;

  return {
    ...record,
    deckId: targetDeckId,
    assignedLevel: normalizeHierarchyLevel(record.assignedLevel),
    parentDeckId: mappedParent,
    program: remapRef(record.program),
    course: remapRef(record.course),
    majorTopic: remapRef(record.majorTopic),
    subtopic: remapRef(record.subtopic),
    specificLearningArea: remapRef(record.specificLearningArea),
    categoryIds: {
      categoryId: record.categoryIds?.categoryId
        ? (categoryIdMap.get(record.categoryIds.categoryId) ?? record.categoryIds.categoryId)
        : null,
      programCategoryId: record.categoryIds?.programCategoryId
        ? (categoryIdMap.get(record.categoryIds.programCategoryId) ??
          record.categoryIds.programCategoryId)
        : null,
      courseCategoryId: record.categoryIds?.courseCategoryId
        ? (categoryIdMap.get(record.categoryIds.courseCategoryId) ??
          record.categoryIds.courseCategoryId)
        : null,
      topicCategoryId: record.categoryIds?.topicCategoryId
        ? (categoryIdMap.get(record.categoryIds.topicCategoryId) ??
          record.categoryIds.topicCategoryId)
        : null,
    },
  };
}

function deterministicAutoCategoryId(level: 'PROGRAM' | 'COURSE' | 'TOPIC', parentId: string | null, label: string): string {
  const base = `${level.toLowerCase()}:${parentId ?? 'root'}:${label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'unnamed'}`;
  return `auto-cat:${base}`;
}

/**
 * Synchronizes automatically detected Programs, Courses, and Major Topics directly into the
 * persistent `categories` database and links missing category IDs onto decks without creating
 * duplicates or overwriting manual overrides.
 */
export function syncDetectedCategoriesIntoCollection(
  collection: RushCollection,
  options?: { nowMs?: number; forceAutoRedetect?: boolean },
): RushCollection {
  const nowMs = options?.nowMs ?? Date.now();
  const metadata = reconcileCategorizationMetadata(collection, options);

  const activeCategories = collection.categories.filter((c) => !c.deletedAt);
  const byId = new Map<string, CategoryEntity>();
  const byLevelName = new Map<string, CategoryEntity>();
  const byParentLevelName = new Map<string, CategoryEntity>();

  const registerCategory = (cat: CategoryEntity) => {
    const lvl = normalizeCategoryLevel(cat.level);
    const lower = cat.name.trim().toLowerCase();
    byId.set(cat.id, cat);
    const parentKey = `${cat.parentCategoryId ?? ''}|${lvl}|${lower}`;
    if (!byParentLevelName.has(parentKey)) {
      byParentLevelName.set(parentKey, cat);
    }
    const levelKey = `${lvl}|${lower}`;
    if (!byLevelName.has(levelKey)) {
      byLevelName.set(levelKey, cat);
    }
  };

  for (const cat of activeCategories) {
    registerCategory(cat);
  }

  const existingAllIds = new Set(collection.categories.map((c) => c.id));
  const addedCategories: CategoryEntity[] = [];
  let sortCursor = collection.categories.length;

  const findOrCreateCategory = (
    rawLabel: string | null | undefined,
    refId: string | null | undefined,
    level: 'PROGRAM' | 'COURSE' | 'TOPIC',
    parentCategoryId: string | null,
  ): CategoryEntity | null => {
    const clean = rawLabel?.trim() ?? '';
    if (!clean) return null;

    if (refId?.startsWith('cat:')) {
      const direct = byId.get(refId.slice(4));
      if (direct) return direct;
    }

    const lower = clean.toLowerCase();
    const exactMatch = byParentLevelName.get(`${parentCategoryId ?? ''}|${level}|${lower}`);
    if (exactMatch) return exactMatch;

    const sameLevelMatch = byLevelName.get(`${level}|${lower}`);
    if (sameLevelMatch) {
      if (
        level === 'PROGRAM' ||
        parentCategoryId === null ||
        sameLevelMatch.parentCategoryId === null ||
        sameLevelMatch.parentCategoryId === parentCategoryId
      ) {
        return sameLevelMatch;
      }
    }

    let id = deterministicAutoCategoryId(level, parentCategoryId, clean);
    let suffix = 1;
    while (existingAllIds.has(id)) {
      id = `${deterministicAutoCategoryId(level, parentCategoryId, clean)}-${suffix++}`;
    }
    existingAllIds.add(id);

    const created: CategoryEntity = {
      id,
      name: clean,
      parentCategoryId: level === 'PROGRAM' ? null : parentCategoryId,
      level,
      description: '',
      colorHex: level === 'PROGRAM' ? '#7C4DFF' : level === 'COURSE' ? '#A53860' : '#0F766E',
      sortOrder: sortCursor++,
      isPinned: false,
      createdAt: nowMs,
      updatedAt: nowMs,
      deletedAt: null,
    };
    addedCategories.push(created);
    registerCategory(created);
    return created;
  };

  let decksChanged = false;
  const updatedRecords: Record<string, DeckCategorizationRecord> = { ...metadata.records };
  const updatedDecks = collection.decks.map((deck) => {
    if (deck.deletedAt) return deck;
    const rec = metadata.records[deck.id];
    if (!rec) return deck;
    if (isExcludedFromCategorization(rec)) {
      const isUserCat = (id: string | null | undefined) =>
        Boolean(id && byId.has(id) && !id.startsWith('auto-cat:'));
      const clearedProg = isUserCat(deck.programCategoryId) ? deck.programCategoryId ?? null : null;
      const clearedCourse = isUserCat(deck.courseCategoryId) ? deck.courseCategoryId ?? null : null;
      const clearedTopic = isUserCat(deck.topicCategoryId) ? deck.topicCategoryId ?? null : null;
      const clearedLegacy = isUserCat(deck.categoryId) ? deck.categoryId ?? null : null;
      if (
        clearedProg !== (deck.programCategoryId ?? null) ||
        clearedCourse !== (deck.courseCategoryId ?? null) ||
        clearedTopic !== (deck.topicCategoryId ?? null) ||
        clearedLegacy !== (deck.categoryId ?? null)
      ) {
        decksChanged = true;
        return {
          ...deck,
          programCategoryId: clearedProg,
          courseCategoryId: clearedCourse,
          topicCategoryId: clearedTopic,
          categoryId: clearedLegacy,
          updatedAt: Math.max(deck.updatedAt, nowMs),
        };
      }
      return deck;
    }

    const currentResolved = resolveDeckCategorizationIds(deck, byId);
    const isManualDeck = rec.isManualOverride || rec.source === 'MANUAL';
    const isUserCat = (id: string | null | undefined) =>
      Boolean(id && byId.has(id) && !id.startsWith('auto-cat:'));
    const hasExplicitUserCategory = Boolean(
      isUserCat(currentResolved.programCategoryId) ||
        isUserCat(currentResolved.courseCategoryId) ||
        isUserCat(currentResolved.topicCategoryId) ||
        isUserCat(deck.categoryId),
    );

    let nextProgramId =
      currentResolved.programCategoryId && byId.has(currentResolved.programCategoryId)
        ? currentResolved.programCategoryId
        : null;
    let nextCourseId =
      currentResolved.courseCategoryId && byId.has(currentResolved.courseCategoryId)
        ? currentResolved.courseCategoryId
        : null;
    let nextTopicId =
      currentResolved.topicCategoryId && byId.has(currentResolved.topicCategoryId)
        ? currentResolved.topicCategoryId
        : null;

    if (!isManualDeck && !hasExplicitUserCategory) {
      nextProgramId = rec.program?.label
        ? (findOrCreateCategory(rec.program.label, rec.program.id, 'PROGRAM', null)?.id ?? null)
        : null;
      nextCourseId = rec.course?.label
        ? (findOrCreateCategory(rec.course.label, rec.course.id, 'COURSE', nextProgramId)?.id ?? null)
        : null;
      nextTopicId = rec.majorTopic?.label
        ? (findOrCreateCategory(
            rec.majorTopic.label,
            rec.majorTopic.id,
            'TOPIC',
            nextCourseId ?? nextProgramId,
          )?.id ?? null)
        : null;
    }

    const existingCatValid = deck.categoryId && byId.has(deck.categoryId) ? deck.categoryId : null;
    const nextCategoryId =
      isManualDeck || hasExplicitUserCategory
        ? (existingCatValid ?? nextTopicId ?? nextCourseId ?? nextProgramId ?? null)
        : (nextTopicId ?? nextCourseId ?? nextProgramId ?? null);

    if (
      nextProgramId !== (deck.programCategoryId ?? null) ||
      nextCourseId !== (deck.courseCategoryId ?? null) ||
      nextTopicId !== (deck.topicCategoryId ?? null) ||
      nextCategoryId !== (deck.categoryId ?? null)
    ) {
      decksChanged = true;
      updatedRecords[deck.id] = {
        ...rec,
        categoryIds: {
          categoryId: nextCategoryId,
          programCategoryId: nextProgramId,
          courseCategoryId: nextCourseId,
          topicCategoryId: nextTopicId,
        },
      };
      return {
        ...deck,
        programCategoryId: nextProgramId,
        courseCategoryId: nextCourseId,
        topicCategoryId: nextTopicId,
        categoryId: nextCategoryId,
        updatedAt: Math.max(deck.updatedAt, nowMs),
      };
    }
    return deck;
  });

  const nextCategories =
    addedCategories.length > 0
      ? [...collection.categories, ...addedCategories]
      : collection.categories;

  return {
    ...collection,
    categories: nextCategories,
    decks: decksChanged ? updatedDecks : collection.decks,
    categorizationMetadata: {
      ...metadata,
      generatedAt: decksChanged || addedCategories.length > 0 ? nowMs : metadata.generatedAt,
      records: updatedRecords,
    },
  };
}

