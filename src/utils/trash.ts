import type {
  CardEntity,
  CategoryEntity,
  DeckCategorizationRecord,
  DeckEntity,
  RushCollection,
} from '../types/rush';
import { decodeNoteDocument, extractAttachmentFileNames } from './noteCodec';
import { createUuid } from './sha256';

export type TrashItemType = 'DECK' | 'FLASHCARD' | 'CATEGORY';

export interface TrashTimestampParts {
  date: string;
  time: string;
  combined: string;
}

export interface TrashDeckRecord {
  type: 'DECK';
  selectionKey: string;
  deck: DeckEntity;
  totalCards: number;
  subdeckCount: number;
  deletedAt: number;
}

export interface TrashCardRecord {
  type: 'FLASHCARD';
  selectionKey: string;
  card: CardEntity;
  deckTitle: string;
  parentDeckExists: boolean;
  parentDeckIsDeleted: boolean;
  deletedAt: number;
}

export interface TrashCategoryRecord {
  type: 'CATEGORY';
  selectionKey: string;
  category: CategoryEntity;
  deletedAt: number;
}

export type TrashRecord = TrashDeckRecord | TrashCardRecord | TrashCategoryRecord;

export type RestoreCardOutcome =
  | { kind: 'RESTORED_TO_ORIGINAL'; deckTitle: string; collection: RushCollection }
  | { kind: 'RESTORED_WITH_PARENT_DECK'; deckTitle: string; decksRestored: number; cardsRestored: number; collection: RushCollection }
  | { kind: 'RESTORED_TO_RECOVERED_DECK'; deckTitle: string; collection: RushCollection }
  | { kind: 'PARENT_IN_TRASH'; parentDeckId: string; parentDeckTitle: string }
  | { kind: 'PARENT_MISSING' }
  | { kind: 'ALREADY_ACTIVE' }
  | { kind: 'NOT_FOUND' };

export interface BulkRestoreOutcome {
  collection: RushCollection;
  restoredDecks: number;
  restoredCards: number;
  restoredCategories: number;
  orphanCardsPending: number;
}

export interface PermanentDeleteOutcome {
  collection: RushCollection;
  deletedDecks: number;
  deletedCards: number;
  deletedCategories: number;
  removedAttachmentKeys: string[];
}

const RECOVERED_DECK_TITLE = 'Recovered Cards';

/** Formats epoch ms in local timezone as M/D/YY (no leading zeros on month/day). */
export function formatTrashDate(epochMillis: number): string {
  const d = new Date(epochMillis);
  const year = String(d.getFullYear() % 100).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()}/${year}`;
}

/** Formats epoch ms in local timezone as 24-hour military time HH:mm. */
export function formatTrashTime(epochMillis: number): string {
  const d = new Date(epochMillis);
  const hour = String(d.getHours()).padStart(2, '0');
  const minute = String(d.getMinutes()).padStart(2, '0');
  return `${hour}:${minute}`;
}

/** Formats epoch ms strictly as M/D/YY HH:mm (e.g. 12/27/26 09:45, 12/27/26 21:08). */
export function formatTrashTimestamp(epochMillis: number): string {
  return `${formatTrashDate(epochMillis)} ${formatTrashTime(epochMillis)}`;
}

export function formatTrashTimestampParts(epochMillis: number): TrashTimestampParts {
  const date = formatTrashDate(epochMillis);
  const time = formatTrashTime(epochMillis);
  return { date, time, combined: `${date} ${time}` };
}

/** Collects rootDeckId and all descendant deck IDs sharing batchDeletedAt (cycle-safe). */
export function collectSameBatchDeletedDeckIds(
  rootDeckId: string,
  batchDeletedAt: number,
  allDecksIncludingDeleted: readonly DeckEntity[],
): string[] {
  const deckById = new Map(allDecksIncludingDeleted.map((d) => [d.id, d]));
  const root = deckById.get(rootDeckId);
  if (!root || root.deletedAt !== batchDeletedAt) return [];

  const childrenByParent = new Map<string | null, DeckEntity[]>();
  for (const deck of allDecksIncludingDeleted) {
    const key = deck.parentDeckId ?? null;
    const list = childrenByParent.get(key) ?? [];
    list.push(deck);
    childrenByParent.set(key, list);
  }

  const result: string[] = [];
  const visited = new Set<string>([rootDeckId]);
  const queue: string[] = [rootDeckId];
  while (queue.length > 0) {
    const curId = queue.shift()!;
    result.push(curId);
    for (const child of childrenByParent.get(curId) ?? []) {
      if (child.deletedAt === batchDeletedAt && !visited.has(child.id)) {
        visited.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return result;
}

/**
 * Builds unified Trash records distinguishing complete deck deletions from individually deleted flashcards,
 * sorted most recently deleted first (deletedAt DESC).
 */
export function buildUnifiedTrashRecords(
  allDecksIncludingDeleted: readonly DeckEntity[],
  allCardsIncludingDeleted: readonly CardEntity[],
  allCategoriesIncludingDeleted: readonly CategoryEntity[],
): TrashRecord[] {
  const deckById = new Map(allDecksIncludingDeleted.map((d) => [d.id, d]));
  const childrenByParent = new Map<string | null, DeckEntity[]>();
  for (const deck of allDecksIncludingDeleted) {
    const key = deck.parentDeckId ?? null;
    const list = childrenByParent.get(key) ?? [];
    list.push(deck);
    childrenByParent.set(key, list);
  }

  const deletedCardsByDeck = new Map<string, CardEntity[]>();
  for (const card of allCardsIncludingDeleted) {
    if (card.deletedAt == null) continue;
    const list = deletedCardsByDeck.get(card.deckId) ?? [];
    list.push(card);
    deletedCardsByDeck.set(card.deckId, list);
  }

  const records: TrashRecord[] = [];

  for (const deck of allDecksIncludingDeleted) {
    if (deck.deletedAt == null) continue;
    const batchAt = deck.deletedAt;
    const parent = deck.parentDeckId ? deckById.get(deck.parentDeckId) : undefined;
    // Skip child decks deleted together with their parent in the same batch
    if (parent && parent.deletedAt === batchAt) continue;

    const visited = new Set<string>([deck.id]);
    const queue: string[] = [deck.id];
    let totalCards = 0;
    let subdeckCount = 0;

    while (queue.length > 0) {
      const curId = queue.shift()!;
      for (const card of deletedCardsByDeck.get(curId) ?? []) {
        if (card.deletedAt === batchAt) totalCards++;
      }
      for (const child of childrenByParent.get(curId) ?? []) {
        if (child.deletedAt === batchAt && !visited.has(child.id)) {
          visited.add(child.id);
          subdeckCount++;
          queue.push(child.id);
        }
      }
    }

    records.push({
      type: 'DECK',
      selectionKey: `deck:${deck.id}`,
      deck,
      totalCards,
      subdeckCount,
      deletedAt: batchAt,
    });
  }

  for (const card of allCardsIncludingDeleted) {
    if (card.deletedAt == null) continue;
    const parentDeck = deckById.get(card.deckId);
    // Exclude cards deleted as part of their parent deck's deletion batch
    if (parentDeck && parentDeck.deletedAt != null && parentDeck.deletedAt === card.deletedAt) {
      continue;
    }
    records.push({
      type: 'FLASHCARD',
      selectionKey: `card:${card.id}`,
      card,
      deckTitle: parentDeck?.title?.trim() ? parentDeck.title : 'Deleted Deck',
      parentDeckExists: Boolean(parentDeck),
      parentDeckIsDeleted: parentDeck?.deletedAt != null,
      deletedAt: card.deletedAt,
    });
  }

  for (const category of allCategoriesIncludingDeleted) {
    if (category.deletedAt == null) continue;
    records.push({
      type: 'CATEGORY',
      selectionKey: `cat:${category.id}`,
      category,
      deletedAt: category.deletedAt,
    });
  }

  const labelOf = (rec: TrashRecord): string => {
    if (rec.type === 'DECK') return rec.deck.title.toLowerCase();
    if (rec.type === 'FLASHCARD') return rec.card.front.toLowerCase();
    return rec.category.name.toLowerCase();
  };

  records.sort((a, b) => {
    if (b.deletedAt !== a.deletedAt) return b.deletedAt - a.deletedAt;
    return labelOf(a).localeCompare(labelOf(b));
  });

  return records;
}

function restoreDeckBatch(
  collection: RushCollection,
  rootDeckId: string,
  nowMs: number,
  pendingDeckIds: ReadonlySet<string> = new Set(),
): { collection: RushCollection; restoredDeckIds: Set<string>; restoredCards: number } {
  const deckById = new Map(collection.decks.map((d) => [d.id, d]));
  const root = deckById.get(rootDeckId);
  if (!root || root.deletedAt == null) {
    return { collection, restoredDeckIds: new Set(), restoredCards: 0 };
  }

  const batchAt = root.deletedAt;
  const batchIds = collectSameBatchDeletedDeckIds(rootDeckId, batchAt, collection.decks);
  const batchSet = new Set(batchIds);

  // Detach root only if its parent is still deleted or missing (and not also being restored in this bulk op)
  const parent = root.parentDeckId ? deckById.get(root.parentDeckId) : undefined;
  const keepParent =
    parent != null && (parent.deletedAt == null || pendingDeckIds.has(parent.id));

  let restoredCards = 0;
  const nextCollection: RushCollection = {
    ...collection,
    decks: collection.decks.map((d) => {
      if (!batchSet.has(d.id)) return d;
      const shouldClearParent = d.id === root.id && !keepParent;
      return {
        ...d,
        parentDeckId: shouldClearParent ? null : d.parentDeckId,
        deletedAt: null,
        updatedAt: nowMs,
      };
    }),
    cards: collection.cards.map((c) => {
      if (batchSet.has(c.deckId) && c.deletedAt === batchAt) {
        restoredCards++;
        return { ...c, deletedAt: null, updatedAt: nowMs };
      }
      return c;
    }),
    deckNotes: collection.deckNotes.map((n) => {
      if (batchSet.has(n.deckId) && n.deletedAt === batchAt) {
        return { ...n, deletedAt: null, updatedAt: nowMs };
      }
      return n;
    }),
  };

  return { collection: nextCollection, restoredDeckIds: batchSet, restoredCards };
}

function getOrCreateRecoveredDeck(
  collection: RushCollection,
  nowMs: number,
): { collection: RushCollection; deck: DeckEntity } {
  const existing = collection.decks.find(
    (d) => d.deletedAt == null && d.title.trim().toLowerCase() === RECOVERED_DECK_TITLE.toLowerCase(),
  );
  if (existing) {
    return { collection, deck: existing };
  }
  const created: DeckEntity = {
    id: createUuid(),
    title: RECOVERED_DECK_TITLE,
    description: 'Flashcards restored from Trash after their original deck was removed.',
    categoryId: null,
    parentDeckId: null,
    isMainDeck: false,
    coverIcon: 'folder',
    sourceType: 'LOCAL',
    sourceUrl: null,
    isPinned: false,
    isFavorite: false,
    isArchived: false,
    sortOrder: collection.decks.length,
    createdAt: nowMs,
    updatedAt: nowMs,
    lastStudiedAt: null,
    deletedAt: null,
  };
  return {
    collection: { ...collection, decks: [...collection.decks, created] },
    deck: created,
  };
}

export function restoreDeckFromTrash(
  collection: RushCollection,
  deckId: string,
  nowMs = Date.now(),
): { collection: RushCollection; decksRestored: number; cardsRestored: number } {
  const res = restoreDeckBatch(collection, deckId, nowMs);
  return {
    collection: res.collection,
    decksRestored: res.restoredDeckIds.size,
    cardsRestored: res.restoredCards,
  };
}

export function restoreCardFromTrash(
  collection: RushCollection,
  cardId: string,
  options: {
    restoreParentDeckIfTrashed?: boolean;
    useRecoveredDeckIfParentMissing?: boolean;
    nowMs?: number;
  } = {},
): RestoreCardOutcome {
  const nowMs = options.nowMs ?? Date.now();
  const card = collection.cards.find((c) => c.id === cardId);
  if (!card) return { kind: 'NOT_FOUND' };
  if (card.deletedAt == null) return { kind: 'ALREADY_ACTIVE' };

  const parent = collection.decks.find((d) => d.id === card.deckId);
  if (!parent) {
    if (!options.useRecoveredDeckIfParentMissing) {
      return { kind: 'PARENT_MISSING' };
    }
    const { collection: withDeck, deck: target } = getOrCreateRecoveredDeck(collection, nowMs);
    const next: RushCollection = {
      ...withDeck,
      cards: withDeck.cards.map((c) =>
        c.id === cardId ? { ...c, deckId: target.id, deletedAt: null, updatedAt: nowMs } : c,
      ),
    };
    return { kind: 'RESTORED_TO_RECOVERED_DECK', deckTitle: target.title, collection: next };
  }

  if (parent.deletedAt != null) {
    if (options.restoreParentDeckIfTrashed) {
      const deckRes = restoreDeckBatch(collection, parent.id, nowMs);
      const alreadyRestoredCard =
        deckRes.collection.cards.find((c) => c.id === cardId)?.deletedAt == null;
      const next: RushCollection = alreadyRestoredCard
        ? deckRes.collection
        : {
            ...deckRes.collection,
            cards: deckRes.collection.cards.map((c) =>
              c.id === cardId ? { ...c, deletedAt: null, updatedAt: nowMs } : c,
            ),
          };
      return {
        kind: 'RESTORED_WITH_PARENT_DECK',
        deckTitle: parent.title,
        decksRestored: deckRes.restoredDeckIds.size,
        cardsRestored: deckRes.restoredCards + (alreadyRestoredCard ? 0 : 1),
        collection: next,
      };
    }
    if (options.useRecoveredDeckIfParentMissing) {
      const { collection: withDeck, deck: target } = getOrCreateRecoveredDeck(collection, nowMs);
      const next: RushCollection = {
        ...withDeck,
        cards: withDeck.cards.map((c) =>
          c.id === cardId ? { ...c, deckId: target.id, deletedAt: null, updatedAt: nowMs } : c,
        ),
      };
      return { kind: 'RESTORED_TO_RECOVERED_DECK', deckTitle: target.title, collection: next };
    }
    return {
      kind: 'PARENT_IN_TRASH',
      parentDeckId: parent.id,
      parentDeckTitle: parent.title,
    };
  }

  const next: RushCollection = {
    ...collection,
    cards: collection.cards.map((c) =>
      c.id === cardId ? { ...c, deletedAt: null, updatedAt: nowMs } : c,
    ),
  };
  return { kind: 'RESTORED_TO_ORIGINAL', deckTitle: parent.title, collection: next };
}

export function restoreTrashSelection(
  collection: RushCollection,
  selection: {
    deckIds: readonly string[];
    cardIds: readonly string[];
    categoryIds: readonly string[];
    moveOrphanCardsToRecoveredDeck?: boolean;
    nowMs?: number;
  },
): BulkRestoreOutcome {
  const nowMs = selection.nowMs ?? Date.now();
  const catSet = new Set(selection.categoryIds);
  let working: RushCollection = {
    ...collection,
    categories: collection.categories.map((c) =>
      catSet.has(c.id) && c.deletedAt != null ? { ...c, deletedAt: null, updatedAt: nowMs } : c,
    ),
  };
  const restoredCategories = collection.categories.filter(
    (c) => catSet.has(c.id) && c.deletedAt != null,
  ).length;

  // Build full set of deck IDs across selected batches so parent links stay intact
  const pendingDeckIds = new Set<string>();
  for (const deckId of selection.deckIds) {
    const deck = working.decks.find((d) => d.id === deckId);
    if (deck && deck.deletedAt != null) {
      for (const id of collectSameBatchDeletedDeckIds(deck.id, deck.deletedAt, working.decks)) {
        pendingDeckIds.add(id);
      }
    }
  }

  let restoredDecks = 0;
  let restoredCards = 0;
  const alreadyRestoredDecks = new Set<string>();

  for (const deckId of selection.deckIds) {
    if (alreadyRestoredDecks.has(deckId)) continue;
    const res = restoreDeckBatch(working, deckId, nowMs, pendingDeckIds);
    working = res.collection;
    res.restoredDeckIds.forEach((id) => alreadyRestoredDecks.add(id));
    restoredDecks += res.restoredDeckIds.size;
    restoredCards += res.restoredCards;
  }

  let orphanCardsPending = 0;
  const deckById = new Map(working.decks.map((d) => [d.id, d]));

  for (const cardId of selection.cardIds) {
    const card = working.cards.find((c) => c.id === cardId);
    if (!card || card.deletedAt == null) continue;
    const parent = deckById.get(card.deckId);
    if (parent && parent.deletedAt == null) {
      working = {
        ...working,
        cards: working.cards.map((c) =>
          c.id === cardId ? { ...c, deletedAt: null, updatedAt: nowMs } : c,
        ),
      };
      restoredCards++;
    } else if (selection.moveOrphanCardsToRecoveredDeck) {
      const { collection: withDeck, deck: target } = getOrCreateRecoveredDeck(working, nowMs);
      working = {
        ...withDeck,
        cards: withDeck.cards.map((c) =>
          c.id === cardId ? { ...c, deckId: target.id, deletedAt: null, updatedAt: nowMs } : c,
        ),
      };
      deckById.set(target.id, target);
      restoredCards++;
    } else {
      orphanCardsPending++;
    }
  }

  return {
    collection: working,
    restoredDecks,
    restoredCards,
    restoredCategories,
    orphanCardsPending,
  };
}

export function permanentlyDeleteTrashSelection(
  collection: RushCollection,
  selection: {
    deckIds: readonly string[];
    cardIds: readonly string[];
    categoryIds: readonly string[];
    deleteSoftDeletedNotes?: boolean;
    nowMs?: number;
  },
): PermanentDeleteOutcome {
  const nowMs = selection.nowMs ?? Date.now();
  const deckDeleteSet = new Set<string>();
  const batchByDeckId = new Map<string, number>();

  for (const deckId of selection.deckIds) {
    const deck = collection.decks.find((d) => d.id === deckId);
    if (!deck || deck.deletedAt == null) continue;
    const batchAt = deck.deletedAt;
    for (const id of collectSameBatchDeletedDeckIds(deck.id, batchAt, collection.decks)) {
      deckDeleteSet.add(id);
      batchByDeckId.set(id, batchAt);
    }
  }

  const cardDeleteSet = new Set<string>(selection.cardIds);
  const categoryDeleteSet = new Set<string>(selection.categoryIds);

  const survivingDecks = collection.decks
    .filter((d) => !deckDeleteSet.has(d.id))
    .map((d) =>
      d.parentDeckId && deckDeleteSet.has(d.parentDeckId)
        ? { ...d, parentDeckId: null, updatedAt: nowMs }
        : d,
    );

  // Cascade delete all cards belonging to permanently deleted decks (matching Room ON DELETE CASCADE)
  const deletedCardIds = new Set<string>();
  const survivingCards = collection.cards.filter((c) => {
    const shouldDelete =
      deckDeleteSet.has(c.deckId) || (cardDeleteSet.has(c.id) && c.deletedAt != null);
    if (shouldDelete) {
      deletedCardIds.add(c.id);
      return false;
    }
    return true;
  });

  const survivingCategories = collection.categories.filter(
    (cat) => !(categoryDeleteSet.has(cat.id) && cat.deletedAt != null),
  );

  const deletedCategoryIds = new Set(
    collection.categories
      .filter((cat) => categoryDeleteSet.has(cat.id) && cat.deletedAt != null)
      .map((cat) => cat.id),
  );

  // Partition card images & deck notes so we can identify truly orphaned IndexedDB attachments
  const survivingCardImages = collection.cardImages.filter((img) => !deletedCardIds.has(img.cardId));
  const removedCardImages = collection.cardImages.filter((img) => deletedCardIds.has(img.cardId));

  const survivingDeckNotes = collection.deckNotes.filter((n) => {
    if (deckDeleteSet.has(n.deckId)) return false;
    if (selection.deleteSoftDeletedNotes && n.deletedAt != null) return false;
    return true;
  });
  const removedDeckNotes = collection.deckNotes.filter(
    (n) => deckDeleteSet.has(n.deckId) || (Boolean(selection.deleteSoftDeletedNotes) && n.deletedAt != null),
  );

  // Cascade-prune Cram sessions & question states belonging to deleted decks or deleted cards
  const deletedCramSessionIds = new Set<string>();
  const survivingCramSessions = (collection.cramSessions ?? []).filter((s) => {
    if (deckDeleteSet.has(s.deckId)) {
      deletedCramSessionIds.add(s.id);
      return false;
    }
    return true;
  });
  const survivingCramQuestionStates = (collection.cramQuestionStates ?? []).filter(
    (q) => !deletedCramSessionIds.has(q.sessionId) && !deletedCardIds.has(q.cardId),
  );

  // Prune categorizationMetadata records for permanently deleted decks
  let nextCategorizationMetadata = collection.categorizationMetadata;
  if (nextCategorizationMetadata && deckDeleteSet.size > 0) {
    const nextRecords: Record<string, DeckCategorizationRecord> = {};
    for (const [deckId, rec] of Object.entries(nextCategorizationMetadata.records)) {
      if (!deckDeleteSet.has(deckId)) {
        nextRecords[deckId] = rec;
      }
    }
    nextCategorizationMetadata = {
      ...nextCategorizationMetadata,
      records: nextRecords,
    };
  }

  // Compute attachment storage keys no longer referenced by any surviving image or note
  const survivingAttachmentKeys = new Set<string>();
  for (const img of survivingCardImages) {
    if (img.fileName) survivingAttachmentKeys.add(img.fileName);
  }
  for (const note of survivingDeckNotes) {
    for (const key of extractAttachmentFileNames(decodeNoteDocument(note.contentJson))) {
      if (key) survivingAttachmentKeys.add(key);
    }
  }
  const removedAttachmentKeySet = new Set<string>();
  for (const img of removedCardImages) {
    if (img.fileName && !survivingAttachmentKeys.has(img.fileName)) {
      removedAttachmentKeySet.add(img.fileName);
    }
  }
  for (const note of removedDeckNotes) {
    for (const key of extractAttachmentFileNames(decodeNoteDocument(note.contentJson))) {
      if (key && !survivingAttachmentKeys.has(key)) {
        removedAttachmentKeySet.add(key);
      }
    }
  }

  return {
    collection: {
      ...collection,
      decks: survivingDecks.map((d) => ({
        ...d,
        categoryId: d.categoryId && deletedCategoryIds.has(d.categoryId) ? null : d.categoryId,
        programCategoryId:
          d.programCategoryId && deletedCategoryIds.has(d.programCategoryId)
            ? null
            : d.programCategoryId,
        courseCategoryId:
          d.courseCategoryId && deletedCategoryIds.has(d.courseCategoryId)
            ? null
            : d.courseCategoryId,
        topicCategoryId:
          d.topicCategoryId && deletedCategoryIds.has(d.topicCategoryId)
            ? null
            : d.topicCategoryId,
      })),
      cards: survivingCards.map((c) => ({
        ...c,
        categoryId: c.categoryId && deletedCategoryIds.has(c.categoryId) ? null : c.categoryId,
      })),
      cardImages: survivingCardImages,
      deckNotes: survivingDeckNotes,
      reviewHistory: collection.reviewHistory.filter(
        (r) => !deletedCardIds.has(r.cardId) && !deckDeleteSet.has(r.deckId),
      ),
      categories: survivingCategories,
      ...(collection.cramSessions !== undefined ? { cramSessions: survivingCramSessions } : {}),
      ...(collection.cramQuestionStates !== undefined
        ? { cramQuestionStates: survivingCramQuestionStates }
        : {}),
      ...(nextCategorizationMetadata !== undefined
        ? { categorizationMetadata: nextCategorizationMetadata }
        : {}),
    },
    deletedDecks: deckDeleteSet.size,
    deletedCards: deletedCardIds.size,
    deletedCategories: deletedCategoryIds.size,
    removedAttachmentKeys: Array.from(removedAttachmentKeySet),
  };
}

export function emptyTrash(collection: RushCollection, nowMs = Date.now()): PermanentDeleteOutcome {
  return permanentlyDeleteTrashSelection(collection, {
    deckIds: collection.decks.filter((d) => d.deletedAt != null).map((d) => d.id),
    cardIds: collection.cards.filter((c) => c.deletedAt != null).map((c) => c.id),
    categoryIds: collection.categories.filter((c) => c.deletedAt != null).map((c) => c.id),
    deleteSoftDeletedNotes: true,
    nowMs,
  });
}

export type TrashFilterMode = 'ALL' | 'DECKS' | 'FLASHCARDS' | 'CATEGORIES';
export type TrashSortOrder = 'NEWEST_FIRST' | 'OLDEST_FIRST' | 'NAME_ASC' | 'CARD_COUNT_DESC';
export type TrashRetentionDays = 0 | 30 | 60 | 90;

export const TRASH_RETENTION_OPTIONS: readonly TrashRetentionDays[] = [0, 30, 60, 90];
export const MS_PER_DAY = 86_400_000;

export function normalizeTrashRetentionDays(raw: unknown): TrashRetentionDays {
  if (raw === 30 || raw === 60 || raw === 90) return raw;
  return 0;
}

export function findExpiredTrashRecords(
  records: readonly TrashRecord[],
  retentionDays: number,
  nowMs = Date.now(),
): TrashRecord[] {
  if (retentionDays <= 0) return [];
  const cutoff = nowMs - retentionDays * MS_PER_DAY;
  return records.filter((r) => r.deletedAt <= cutoff);
}

export function purgeExpiredTrashItems(
  collection: RushCollection,
  retentionDays: number,
  nowMs = Date.now(),
): PermanentDeleteOutcome {
  const normalized = normalizeTrashRetentionDays(retentionDays);
  if (normalized <= 0) {
    return {
      collection,
      deletedDecks: 0,
      deletedCards: 0,
      deletedCategories: 0,
      removedAttachmentKeys: [],
    };
  }
  const records = buildUnifiedTrashRecords(
    collection.decks,
    collection.cards,
    collection.categories,
  );
  const expired = findExpiredTrashRecords(records, normalized, nowMs);
  if (expired.length === 0) {
    return {
      collection,
      deletedDecks: 0,
      deletedCards: 0,
      deletedCategories: 0,
      removedAttachmentKeys: [],
    };
  }
  return permanentlyDeleteTrashSelection(collection, {
    deckIds: expired.filter((r): r is TrashDeckRecord => r.type === 'DECK').map((r) => r.deck.id),
    cardIds: expired
      .filter((r): r is TrashCardRecord => r.type === 'FLASHCARD')
      .map((r) => r.card.id),
    categoryIds: expired
      .filter((r): r is TrashCategoryRecord => r.type === 'CATEGORY')
      .map((r) => r.category.id),
    nowMs,
  });
}

export function filterAndSortTrashRecords(
  records: readonly TrashRecord[],
  options: {
    filterMode?: TrashFilterMode;
    sortOrder?: TrashSortOrder;
    searchQuery?: string;
  } = {},
): TrashRecord[] {
  const filterMode = options.filterMode ?? 'ALL';
  const sortOrder = options.sortOrder ?? 'NEWEST_FIRST';
  const needle = (options.searchQuery ?? '').trim().toLowerCase();

  const filtered = records.filter((rec) => {
    if (filterMode === 'DECKS' && rec.type !== 'DECK') return false;
    if (filterMode === 'FLASHCARDS' && rec.type !== 'FLASHCARD') return false;
    if (filterMode === 'CATEGORIES' && rec.type !== 'CATEGORY') return false;
    if (!needle) return true;
    if (rec.type === 'DECK') {
      return (
        rec.deck.title.toLowerCase().includes(needle) ||
        rec.deck.description.toLowerCase().includes(needle)
      );
    }
    if (rec.type === 'FLASHCARD') {
      return (
        rec.deckTitle.toLowerCase().includes(needle) ||
        rec.card.front.toLowerCase().includes(needle) ||
        rec.card.back.toLowerCase().includes(needle) ||
        rec.card.notes.toLowerCase().includes(needle)
      );
    }
    return (
      rec.category.name.toLowerCase().includes(needle) ||
      rec.category.description.toLowerCase().includes(needle)
    );
  });

  const nameOf = (rec: TrashRecord): string => {
    if (rec.type === 'DECK') return rec.deck.title.toLowerCase();
    if (rec.type === 'FLASHCARD') return `${rec.deckTitle.toLowerCase()} ${rec.card.front.toLowerCase()}`;
    return rec.category.name.toLowerCase();
  };
  const cardCountOf = (rec: TrashRecord): number => {
    if (rec.type === 'DECK') return rec.totalCards;
    if (rec.type === 'FLASHCARD') return 1;
    return 0;
  };

  return [...filtered].sort((a, b) => {
    if (sortOrder === 'OLDEST_FIRST') {
      return a.deletedAt - b.deletedAt || nameOf(a).localeCompare(nameOf(b));
    }
    if (sortOrder === 'NAME_ASC') {
      return nameOf(a).localeCompare(nameOf(b)) || b.deletedAt - a.deletedAt;
    }
    if (sortOrder === 'CARD_COUNT_DESC') {
      return (
        cardCountOf(b) - cardCountOf(a) ||
        b.deletedAt - a.deletedAt ||
        nameOf(a).localeCompare(nameOf(b))
      );
    }
    return b.deletedAt - a.deletedAt || nameOf(a).localeCompare(nameOf(b));
  });
}

export interface TrashDeckPreview {
  deck: DeckEntity;
  deletedAt: number;
  subdeckTitles: string[];
  totalCardCount: number;
  sampleCards: CardEntity[];
  noteCount: number;
  noteTitles: string[];
  imageCount: number;
  reviewHistoryCount: number;
}

export interface TrashCardPreview {
  card: CardEntity;
  deckTitle: string;
  parentDeckExists: boolean;
  parentDeckIsDeleted: boolean;
  deletedAt: number;
  imageCount: number;
  reviewHistoryCount: number;
}

export interface TrashImpactSummary {
  deckCount: number;
  subdeckCount: number;
  cardCount: number;
  noteCount: number;
  imageCount: number;
  reviewHistoryCount: number;
  categoryCount: number;
}

export function computeTrashDeckPreview(
  collection: RushCollection,
  deckId: string,
): TrashDeckPreview | null {
  const root = collection.decks.find((d) => d.id === deckId && d.deletedAt != null);
  if (!root || root.deletedAt == null) return null;
  const batchAt = root.deletedAt;
  const batchIds = collectSameBatchDeletedDeckIds(deckId, batchAt, collection.decks);
  const batchSet = new Set(batchIds);
  const deckById = new Map(collection.decks.map((d) => [d.id, d]));

  const subdeckTitles = batchIds
    .slice(1)
    .map((id) => deckById.get(id)?.title)
    .filter((t): t is string => Boolean(t));

  const batchCards = collection.cards.filter(
    (c) => batchSet.has(c.deckId) && c.deletedAt === batchAt,
  );
  const batchCardIds = new Set(batchCards.map((c) => c.id));
  const batchNotes = collection.deckNotes.filter(
    (n) => batchSet.has(n.deckId) && n.deletedAt === batchAt,
  );
  const imageCount = collection.cardImages.filter((img) => batchCardIds.has(img.cardId)).length;
  const reviewHistoryCount = collection.reviewHistory.filter((r) =>
    batchCardIds.has(r.cardId),
  ).length;

  return {
    deck: root,
    deletedAt: batchAt,
    subdeckTitles,
    totalCardCount: batchCards.length,
    sampleCards: batchCards.slice(0, 12),
    noteCount: batchNotes.length,
    noteTitles: batchNotes.slice(0, 8).map((n) => n.title.trim() || 'Untitled Note'),
    imageCount,
    reviewHistoryCount,
  };
}

export function computeTrashCardPreview(
  collection: RushCollection,
  cardId: string,
): TrashCardPreview | null {
  const card = collection.cards.find((c) => c.id === cardId && c.deletedAt != null);
  if (!card || card.deletedAt == null) return null;
  const deck = collection.decks.find((d) => d.id === card.deckId);
  return {
    card,
    deckTitle: deck?.title.trim() ? deck.title : 'Deleted Deck',
    parentDeckExists: Boolean(deck),
    parentDeckIsDeleted: deck?.deletedAt != null,
    deletedAt: card.deletedAt,
    imageCount: collection.cardImages.filter((img) => img.cardId === cardId).length,
    reviewHistoryCount: collection.reviewHistory.filter((r) => r.cardId === cardId).length,
  };
}

export function computeTrashImpactSummary(
  collection: RushCollection,
  selection: {
    deckIds?: readonly string[];
    cardIds?: readonly string[];
    categoryIds?: readonly string[];
  },
): TrashImpactSummary {
  const deckIds = Array.from(new Set(selection.deckIds ?? []));
  const cardIds = Array.from(new Set(selection.cardIds ?? []));
  const categoryIds = Array.from(new Set(selection.categoryIds ?? []));
  const deckById = new Map(collection.decks.map((d) => [d.id, d]));

  const allDeckIdsToDelete = new Set<string>();
  let subdeckCount = 0;
  for (const id of deckIds) {
    const deck = deckById.get(id);
    if (!deck || deck.deletedAt == null) continue;
    for (const bid of collectSameBatchDeletedDeckIds(id, deck.deletedAt, collection.decks)) {
      if (!allDeckIdsToDelete.has(bid)) {
        allDeckIdsToDelete.add(bid);
        if (bid !== id) subdeckCount++;
      }
    }
  }

  const affectedCardIds = new Set<string>();
  for (const card of collection.cards) {
    if (card.deletedAt != null && (allDeckIdsToDelete.has(card.deckId) || cardIds.includes(card.id))) {
      affectedCardIds.add(card.id);
    }
  }
  const noteCount = collection.deckNotes.filter(
    (n) => n.deletedAt != null && allDeckIdsToDelete.has(n.deckId),
  ).length;
  const imageCount = collection.cardImages.filter((img) => affectedCardIds.has(img.cardId)).length;
  const reviewHistoryCount = collection.reviewHistory.filter((r) =>
    affectedCardIds.has(r.cardId),
  ).length;

  return {
    deckCount: deckIds.length,
    subdeckCount,
    cardCount: affectedCardIds.size,
    noteCount,
    imageCount,
    reviewHistoryCount,
    categoryCount: categoryIds.length,
  };
}
