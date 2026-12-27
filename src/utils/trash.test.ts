import assert from 'node:assert/strict';
import test from 'node:test';
import type { CardEntity, DeckEntity, RushCollection } from '../types/rush';
import {
  MS_PER_DAY,
  buildUnifiedTrashRecords,
  collectSameBatchDeletedDeckIds,
  computeTrashCardPreview,
  computeTrashDeckPreview,
  computeTrashImpactSummary,
  emptyTrash,
  filterAndSortTrashRecords,
  findExpiredTrashRecords,
  formatTrashDate,
  formatTrashTime,
  formatTrashTimestamp,
  normalizeTrashRetentionDays,
  permanentlyDeleteTrashSelection,
  purgeExpiredTrashItems,
  restoreCardFromTrash,
  restoreDeckFromTrash,
  restoreTrashSelection,
} from './trash';

function makeDeck(overrides: Partial<DeckEntity> & Pick<DeckEntity, 'id' | 'title'>): DeckEntity {
  return {
    description: '',
    categoryId: null,
    parentDeckId: null,
    isMainDeck: false,
    coverIcon: 'folder',
    sourceType: 'LOCAL',
    sourceUrl: null,
    isPinned: false,
    isFavorite: false,
    isArchived: false,
    sortOrder: 0,
    createdAt: 100,
    updatedAt: 100,
    lastStudiedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function makeCard(
  overrides: Partial<CardEntity> & Pick<CardEntity, 'id' | 'deckId' | 'front'>,
): CardEntity {
  return {
    back: 'Answer',
    notes: '',
    categoryId: null,
    cardType: 'BASIC',
    typeMetadataJson: null,
    isFavorite: false,
    cramDifficulty: 'NONE',
    cramReviewCount: 0,
    lastCramStudiedAt: null,
    status: 'REVIEW',
    difficulty: 5,
    stability: 10,
    intervalDays: 14,
    previousIntervalDays: 7,
    learningStepIndex: 0,
    reviewCount: 4,
    correctCount: 4,
    lapses: 0,
    lastReviewedAt: 500,
    dueAt: 900_000,
    sortOrder: 0,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
    ...overrides,
  };
}

function makeCollection(partial: Partial<RushCollection>): RushCollection {
  return {
    categories: [],
    decks: [],
    cards: [],
    cardImages: [],
    reviewHistory: [],
    deckNotes: [],
    settings: {
      themeKey: 'soft_apricot',
      timerEnabled: false,
      timerSeconds: 30,
      lastDiagnosticAt: null,
    },
    ...partial,
  };
}

test('formatTrashTimestamp formats local date and 24-hour military time', () => {
  const morning = new Date(2026, 11, 27, 9, 45).getTime();
  const afternoon = new Date(2026, 11, 27, 14, 32).getTime();
  const evening = new Date(2026, 11, 27, 21, 8).getTime();

  assert.equal(formatTrashDate(morning), '12/27/26');
  assert.equal(formatTrashTime(morning), '09:45');
  assert.equal(formatTrashTimestamp(morning), '12/27/26 09:45');
  assert.equal(formatTrashTimestamp(afternoon), '12/27/26 14:32');
  assert.equal(formatTrashTimestamp(evening), '12/27/26 21:08');
});

test('buildUnifiedTrashRecords separates complete deck deletions from earlier individual cards', () => {
  const root = makeDeck({ id: 'd1', title: 'Medical-Surgical Nursing', deletedAt: 2000 });
  const sub = makeDeck({ id: 'd2', title: 'Cardiac', parentDeckId: 'd1', deletedAt: 2000 });
  const active = makeDeck({ id: 'd3', title: 'Pharmacology', deletedAt: null });

  const cards = [
    makeCard({ id: 'c-early', deckId: 'd1', front: 'Old deleted', deletedAt: 1000 }),
    makeCard({ id: 'c-b1', deckId: 'd1', front: 'Batch 1', deletedAt: 2000 }),
    makeCard({ id: 'c-b2', deckId: 'd2', front: 'Batch 2', deletedAt: 2000 }),
    makeCard({ id: 'c-ind', deckId: 'd3', front: 'Single deleted', deletedAt: 3000 }),
  ];

  const records = buildUnifiedTrashRecords([root, sub, active], cards, []);
  assert.deepEqual(
    records.map((r) => r.selectionKey),
    ['card:c-ind', 'deck:d1', 'card:c-early'],
  );

  const deckRec = records[1];
  assert.equal(deckRec.type, 'DECK');
  if (deckRec.type === 'DECK') {
    assert.equal(deckRec.totalCards, 2);
    assert.equal(deckRec.subdeckCount, 1);
  }
});

test('restoreDeckFromTrash preserves FSRS fields and does not resurrect earlier individual card deletions', () => {
  const root = makeDeck({ id: 'd1', title: 'Med-Surg', deletedAt: 2000 });
  const sub = makeDeck({ id: 'd2', title: 'Renal', parentDeckId: 'd1', deletedAt: 2000 });
  const earlyCard = makeCard({ id: 'c-early', deckId: 'd1', front: 'Early', deletedAt: 1000 });
  const batchCard = makeCard({
    id: 'c-batch',
    deckId: 'd2',
    front: 'Batch',
    deletedAt: 2000,
    stability: 18.5,
    intervalDays: 21,
  });

  const col = makeCollection({ decks: [root, sub], cards: [earlyCard, batchCard] });
  const res = restoreDeckFromTrash(col, 'd1', 5000);

  assert.equal(res.decksRestored, 2);
  assert.equal(res.cardsRestored, 1);
  assert.equal(res.collection.decks.find((d) => d.id === 'd1')?.deletedAt, null);
  assert.equal(res.collection.decks.find((d) => d.id === 'd2')?.deletedAt, null);
  assert.equal(res.collection.cards.find((c) => c.id === 'c-batch')?.deletedAt, null);
  assert.equal(res.collection.cards.find((c) => c.id === 'c-batch')?.stability, 18.5);
  assert.equal(res.collection.cards.find((c) => c.id === 'c-batch')?.intervalDays, 21);
  // Earlier individually deleted card remains in Trash!
  assert.equal(res.collection.cards.find((c) => c.id === 'c-early')?.deletedAt, 1000);
});

test('restoreCardFromTrash handles trashed parent and missing parent conflicts safely', () => {
  const trashedDeck = makeDeck({ id: 'd1', title: 'Anatomy', deletedAt: 2000 });
  const cardInTrashed = makeCard({ id: 'c1', deckId: 'd1', front: 'Heart', deletedAt: 1000 });
  const orphanCard = makeCard({ id: 'c2', deckId: 'd-gone', front: 'Orphan', deletedAt: 1500 });

  const col = makeCollection({ decks: [trashedDeck], cards: [cardInTrashed, orphanCard] });

  const conflict1 = restoreCardFromTrash(col, 'c1');
  assert.equal(conflict1.kind, 'PARENT_IN_TRASH');

  const resolvedWithParent = restoreCardFromTrash(col, 'c1', { restoreParentDeckIfTrashed: true });
  assert.equal(resolvedWithParent.kind, 'RESTORED_WITH_PARENT_DECK');

  const conflict2 = restoreCardFromTrash(col, 'c2');
  assert.equal(conflict2.kind, 'PARENT_MISSING');

  const recovered = restoreCardFromTrash(col, 'c2', { useRecoveredDeckIfParentMissing: true });
  assert.equal(recovered.kind, 'RESTORED_TO_RECOVERED_DECK');
  if (recovered.kind === 'RESTORED_TO_RECOVERED_DECK') {
    const recDeck = recovered.collection.decks.find((d) => d.title === 'Recovered Cards');
    assert.ok(recDeck);
    assert.equal(recDeck.isFavorite, false);
  }
});

test('restoreTrashSelection and permanentlyDeleteTrashSelection handle bulk operations and cycles', () => {
  const a = makeDeck({ id: 'a', title: 'A', parentDeckId: 'b', deletedAt: 500 });
  const b = makeDeck({ id: 'b', title: 'B', parentDeckId: 'a', deletedAt: 500 });
  assert.deepEqual(collectSameBatchDeletedDeckIds('a', 500, [a, b]).sort(), ['a', 'b']);

  const d1 = makeDeck({ id: 'd1', title: 'Deck 1', deletedAt: 2000 });
  const dActive = makeDeck({ id: 'd2', title: 'Deck 2', deletedAt: null });
  const survivingChild = makeDeck({ id: 'd3', title: 'Child Later', parentDeckId: 'd1', deletedAt: 3000 });
  const c1 = makeCard({ id: 'c1', deckId: 'd1', front: 'C1', deletedAt: 2000 });
  const c2 = makeCard({ id: 'c2', deckId: 'd2', front: 'C2', deletedAt: 2500 });

  const col = makeCollection({ decks: [d1, dActive, survivingChild], cards: [c1, c2] });

  const bulk = restoreTrashSelection(col, {
    deckIds: ['d1'],
    cardIds: ['c2'],
    categoryIds: [],
  });
  assert.equal(bulk.restoredDecks, 1);
  assert.equal(bulk.restoredCards, 2);

  const perm = permanentlyDeleteTrashSelection(col, {
    deckIds: ['d1'],
    cardIds: [],
    categoryIds: [],
  });
  assert.equal(perm.deletedDecks, 1);
  assert.equal(perm.deletedCards, 1);
  // Surviving child from different batch is detached cleanly
  assert.equal(perm.collection.decks.find((d) => d.id === 'd3')?.parentDeckId, null);

  const emptied = emptyTrash(col);
  assert.equal(emptied.collection.decks.filter((d) => d.deletedAt != null).length, 0);
  assert.equal(emptied.collection.cards.filter((c) => c.deletedAt != null).length, 0);
});

test('filterAndSortTrashRecords filters by type, searches fields, and sorts in all orders', () => {
  const records = buildUnifiedTrashRecords(
    [
      makeDeck({ id: 'd1', title: 'Pharmacology', description: 'Drugs', deletedAt: 1000 }),
      makeDeck({ id: 'd2', title: 'Anatomy', description: 'Bones', deletedAt: 3000 }),
      makeDeck({ id: 'd3', title: 'Cardiology', deletedAt: null }),
    ],
    [
      makeCard({ id: 'c1', deckId: 'd1', front: 'Drug A', deletedAt: 1000 }),
      makeCard({ id: 'c2', deckId: 'd1', front: 'Drug B', deletedAt: 1000 }),
      makeCard({ id: 'c3', deckId: 'd3', front: 'Beta blockers', back: 'Lower HR', deletedAt: 2000 }),
    ],
    [],
  );

  assert.deepEqual(
    filterAndSortTrashRecords(records, { sortOrder: 'OLDEST_FIRST' }).map((r) => r.selectionKey),
    ['deck:d1', 'card:c3', 'deck:d2'],
  );
  assert.deepEqual(
    filterAndSortTrashRecords(records, { sortOrder: 'NAME_ASC' }).map((r) => r.selectionKey),
    ['deck:d2', 'card:c3', 'deck:d1'],
  );
  assert.deepEqual(
    filterAndSortTrashRecords(records, { sortOrder: 'CARD_COUNT_DESC' }).map((r) => r.selectionKey),
    ['deck:d1', 'card:c3', 'deck:d2'],
  );
  assert.deepEqual(
    filterAndSortTrashRecords(records, { filterMode: 'DECKS' }).map((r) => r.selectionKey),
    ['deck:d2', 'deck:d1'],
  );
  assert.deepEqual(
    filterAndSortTrashRecords(records, { filterMode: 'FLASHCARDS' }).map((r) => r.selectionKey),
    ['card:c3'],
  );
  assert.deepEqual(
    filterAndSortTrashRecords(records, { searchQuery: 'lower hr' }).map((r) => r.selectionKey),
    ['card:c3'],
  );
  assert.deepEqual(
    filterAndSortTrashRecords(records, { searchQuery: 'pharma' }).map((r) => r.selectionKey),
    ['deck:d1'],
  );
});

test('retention auto-cleanup, previews, and impact warnings calculate accurately', () => {
  const now = 100 * MS_PER_DAY;
  const oldDeck = makeDeck({ id: 'd-old', title: 'Old Root', deletedAt: now - 45 * MS_PER_DAY });
  const oldSub = makeDeck({
    id: 'd-sub',
    title: 'Old Sub',
    parentDeckId: 'd-old',
    deletedAt: now - 45 * MS_PER_DAY,
  });
  const recentDeck = makeDeck({ id: 'd-new', title: 'Recent', deletedAt: now - 5 * MS_PER_DAY });
  const oldCard = makeCard({ id: 'c-old', deckId: 'd-sub', front: 'Old Q', deletedAt: now - 45 * MS_PER_DAY });
  const col = makeCollection({
    decks: [oldDeck, oldSub, recentDeck],
    cards: [oldCard],
    deckNotes: [
      {
        id: 'n1',
        deckId: 'd-old',
        title: 'Summary Note',
        contentJson: '{}',
        plainTextPreview: '',
        contentHash: 'h',
        sortOrder: 0,
        createdAt: 1,
        updatedAt: 1,
        deletedAt: now - 45 * MS_PER_DAY,
      },
    ],
    cardImages: [
      {
        id: 'img1',
        cardId: 'c-old',
        side: 'FRONT',
        fileName: 'a.png',
        mimeType: 'image/png',
        sizeBytes: 10,
        sha256: 'x',
        sortOrder: 0,
        createdAt: 1,
      },
    ],
    reviewHistory: [
      {
        id: 'rh1',
        cardId: 'c-old',
        deckId: 'd-sub',
        rating: 'GOOD',
        previousIntervalDays: 1,
        newIntervalDays: 4,
        dueAt: null,
        difficultyAfter: 5,
        stabilityAfter: 4,
        reviewedAt: 2,
        sessionId: 's',
        durationMs: 1000,
        deletedAt: null,
      },
    ],
  });

  const preview = computeTrashDeckPreview(col, 'd-old');
  assert.ok(preview);
  assert.deepEqual(preview.subdeckTitles, ['Old Sub']);
  assert.equal(preview.totalCardCount, 1);
  assert.equal(preview.noteCount, 1);
  assert.equal(preview.imageCount, 1);
  assert.equal(preview.reviewHistoryCount, 1);

  const cardPreview = computeTrashCardPreview(col, 'c-old');
  assert.ok(cardPreview);
  assert.equal(cardPreview.imageCount, 1);
  assert.equal(cardPreview.reviewHistoryCount, 1);

  const impact = computeTrashImpactSummary(col, { deckIds: ['d-old'] });
  assert.equal(impact.deckCount, 1);
  assert.equal(impact.subdeckCount, 1);
  assert.equal(impact.cardCount, 1);
  assert.equal(impact.noteCount, 1);
  assert.equal(impact.imageCount, 1);
  assert.equal(impact.reviewHistoryCount, 1);

  assert.equal(normalizeTrashRetentionDays(45), 0);
  assert.equal(normalizeTrashRetentionDays(30), 30);

  const records = buildUnifiedTrashRecords(col.decks, col.cards, []);
  assert.equal(findExpiredTrashRecords(records, 0, now).length, 0);
  assert.deepEqual(
    findExpiredTrashRecords(records, 30, now).map((r) => r.selectionKey),
    ['deck:d-old'],
  );

  const purged = purgeExpiredTrashItems(col, 30, now);
  assert.equal(purged.deletedDecks, 2);
  assert.equal(purged.deletedCards, 1);
  assert.equal(purged.collection.decks.length, 1);
  assert.equal(purged.collection.decks[0].id, 'd-new');
});
