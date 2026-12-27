import type {
  CardEntity,
  CategoryEntity,
  DeckEntity,
  RushCollection,
} from '../types/rush';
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
      cardImages: collection.cardImages.filter((img) => !deletedCardIds.has(img.cardId)),
      deckNotes: collection.deckNotes.filter((n) => !deckDeleteSet.has(n.deckId)),
      reviewHistory: collection.reviewHistory.filter(
        (r) => !deletedCardIds.has(r.cardId) && !deckDeleteSet.has(r.deckId),
      ),
      categories: survivingCategories,
    },
    deletedDecks: deckDeleteSet.size,
    deletedCards: deletedCardIds.size,
    deletedCategories: deletedCategoryIds.size,
  };
}

export function emptyTrash(collection: RushCollection, nowMs = Date.now()): PermanentDeleteOutcome {
  return permanentlyDeleteTrashSelection(collection, {
    deckIds: collection.decks.filter((d) => d.deletedAt != null).map((d) => d.id),
    cardIds: collection.cards.filter((c) => c.deletedAt != null).map((c) => c.id),
    categoryIds: collection.categories.filter((c) => c.deletedAt != null).map((c) => c.id),
    nowMs,
  });
}
