import test from 'node:test';
import assert from 'node:assert/strict';
import type { CardEntity, DeckEntity, ReviewHistoryEntity, RushCollection } from '../types/rush';
import {
  buildRushFileArchive,
  inspectRushFileArchive,
  applyImportPayloadToCollection,
} from './rushfileEngine';
import { scheduleRecallCard } from './recallScheduler';
import { resolveMcqMetadata } from './noteCodec';

const noopReadAttachment = async () => null;

function makeCollection(overrides: Partial<RushCollection> = {}): RushCollection {
  return {
    categories: [],
    decks: [],
    cards: [],
    cardImages: [],
    deckNotes: [],
    reviewHistory: [],
    cramSessions: [],
    cramQuestionStates: [],
    settings: {
      themeKey: 'light_glossy_pink',
      timerEnabled: false,
      timerSeconds: 30,
      lastDiagnosticAt: null,
      textScale: 1,
      trashRetentionDays: 30,
    },
    ...overrides,
  };
}

function makeDeck(overrides: Partial<DeckEntity> = {}): DeckEntity {
  return {
    id: 'deck-1',
    title: 'Original Deck',
    description: 'Old description',
    coverIcon: 'folder',
    sourceType: 'LOCAL',
    sourceUrl: null,
    categoryId: null,
    programCategoryId: null,
    courseCategoryId: null,
    topicCategoryId: null,
    parentDeckId: null,
    isMainDeck: true,
    isPinned: false,
    isFavorite: false,
    isArchived: false,
    sortOrder: 0,
    lastStudiedAt: null,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    ...overrides,
  };
}

function makeCard(overrides: Partial<CardEntity> = {}): CardEntity {
  return {
    id: 'card-1',
    deckId: 'deck-1',
    front: 'Front Q',
    back: 'Back A',
    notes: '',
    cardType: 'BASIC',
    typeMetadataJson: null,
    categoryId: null,
    isFavorite: false,
    cramDifficulty: 'NONE',
    cramReviewCount: 0,
    lastCramStudiedAt: null,
    status: 'NEW',
    difficulty: 5.0,
    stability: 0.0,
    intervalDays: 0,
    previousIntervalDays: 0,
    learningStepIndex: 0,
    reviewCount: 0,
    correctCount: 0,
    lapses: 0,
    lastReviewedAt: null,
    dueAt: null,
    sortOrder: 0,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    ...overrides,
  };
}

test('export + inspect .rush archive with trashed decks/cards emits no false manifest mismatch warning', async () => {
  const collection = makeCollection({
    decks: [
      makeDeck({ id: 'd-active', title: 'Active Deck', deletedAt: null }),
      makeDeck({ id: 'd-trashed', title: 'Trashed Deck', deletedAt: 2000 }),
    ],
    cards: [
      makeCard({ id: 'c-active', deckId: 'd-active', deletedAt: null }),
      makeCard({ id: 'c-trashed', deckId: 'd-active', deletedAt: 2000 }),
    ],
  });

  const exported = await buildRushFileArchive({
    collection,
    deckIds: null,
    includeProgress: true,
    readAttachment: noopReadAttachment,
  });
  const inspected = await inspectRushFileArchive(exported.blobBytes);

  assert.equal(inspected.manifest.deckCount, 1);
  assert.equal(inspected.manifest.cardCount, 1);
  const mismatchWarnings = inspected.warnings.filter((w) => w.includes('Manifest lists'));
  assert.deepEqual(mismatchWarnings, []);
});

test('MERGE deck propagates newer title, cleared description, parent move to root, unpin/unfavorite, and cleared category', async () => {
  const parentDeck = makeDeck({ id: 'parent-1', title: 'Parent', updatedAt: 1000 });
  const localDeck = makeDeck({
    id: 'deck-1',
    title: 'Old Title',
    description: 'Old Description',
    parentDeckId: 'parent-1',
    isMainDeck: false,
    isPinned: true,
    isFavorite: true,
    categoryId: 'cat-1',
    updatedAt: 1500,
  });

  const remoteDeck = makeDeck({
    id: 'deck-1',
    title: 'Renamed Deck',
    description: '',
    parentDeckId: null,
    isMainDeck: true,
    isPinned: false,
    isFavorite: false,
    categoryId: null,
    updatedAt: 3000,
  });

  const remoteExport = await buildRushFileArchive({
    collection: makeCollection({ decks: [remoteDeck] }),
    deckIds: null,
    includeProgress: true,
    readAttachment: noopReadAttachment,
  });
  const inspected = await inspectRushFileArchive(remoteExport.blobBytes);

  const merged = await applyImportPayloadToCollection({
    existing: makeCollection({
      categories: [
        {
          id: 'cat-1',
          name: 'Cardio',
          description: '',
          colorHex: '#E91E63',
          sortOrder: 0,
          level: 'GENERAL',
          parentCategoryId: null,
          createdAt: 1000,
          updatedAt: 1000,
          deletedAt: null,
        },
      ],
      decks: [parentDeck, localDeck],
    }),
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });

  const resultDeck = merged.nextCollection.decks.find((d) => d.id === 'deck-1');
  assert.ok(resultDeck);
  assert.equal(resultDeck.title, 'Renamed Deck');
  assert.equal(resultDeck.description, '');
  assert.equal(resultDeck.parentDeckId, null);
  assert.equal(resultDeck.isMainDeck, true);
  assert.equal(resultDeck.isPinned, false);
  assert.equal(resultDeck.isFavorite, false);
  assert.equal(resultDeck.categoryId, null);
});

test('SKIP strategy does not append incoming reviewHistory to skipped duplicate cards', async () => {
  const localDeck = makeDeck({ id: 'deck-1' });
  const localCard = makeCard({ id: 'card-1', deckId: 'deck-1' });
  const incomingHistory: ReviewHistoryEntity = {
    id: 'hist-new',
    cardId: 'card-1',
    deckId: 'deck-1',
    rating: 'GOOD',
    previousIntervalDays: 0,
    newIntervalDays: 1,
    dueAt: 86_405_000,
    difficultyAfter: 5,
    stabilityAfter: 1,
    reviewedAt: 5000,
    sessionId: 'sess-1',
    durationMs: 1200,
    reviewType: 'SCHEDULED',
    deletedAt: null,
  };

  const remoteExport = await buildRushFileArchive({
    collection: makeCollection({
      decks: [localDeck],
      cards: [localCard],
      reviewHistory: [incomingHistory],
    }),
    deckIds: null,
    includeProgress: true,
    readAttachment: noopReadAttachment,
  });
  const inspected = await inspectRushFileArchive(remoteExport.blobBytes);

  const skipped = await applyImportPayloadToCollection({
    existing: makeCollection({ decks: [localDeck], cards: [localCard], reviewHistory: [] }),
    payload: inspected.payload,
    strategy: 'SKIP',
    includeCategorization: true,
    attachmentCount: 0,
  });

  assert.equal(skipped.summary.cardsSkipped, 1);
  assert.equal(skipped.nextCollection.reviewHistory.length, 0);
});

test('KEEP_BOTH clones colliding reviewHistory rows onto cloned deck and card IDs', async () => {
  const deck = makeDeck({ id: 'deck-1', title: 'Anatomy' });
  const card = makeCard({ id: 'card-1', deckId: 'deck-1' });
  const hist: ReviewHistoryEntity = {
    id: 'hist-1',
    cardId: 'card-1',
    deckId: 'deck-1',
    rating: 'GOOD',
    previousIntervalDays: 0,
    newIntervalDays: 1,
    dueAt: 86_404_000,
    difficultyAfter: 5,
    stabilityAfter: 1,
    reviewedAt: 4000,
    sessionId: 'sess-1',
    durationMs: 1000,
    reviewType: 'SCHEDULED',
    deletedAt: null,
  };

  const exported = await buildRushFileArchive({
    collection: makeCollection({ decks: [deck], cards: [card], reviewHistory: [hist] }),
    deckIds: null,
    includeProgress: true,
    readAttachment: noopReadAttachment,
  });
  const inspected = await inspectRushFileArchive(exported.blobBytes);

  const kept = await applyImportPayloadToCollection({
    existing: makeCollection({ decks: [deck], cards: [card], reviewHistory: [hist] }),
    payload: inspected.payload,
    strategy: 'KEEP_BOTH',
    includeCategorization: true,
    attachmentCount: 0,
  });

  assert.equal(kept.nextCollection.decks.length, 2);
  assert.equal(kept.nextCollection.cards.length, 2);
  assert.equal(kept.nextCollection.reviewHistory.length, 2);
  const clonedCard = kept.nextCollection.cards.find((c) => c.id !== 'card-1');
  assert.ok(clonedCard);
  const clonedHist = kept.nextCollection.reviewHistory.find((h) => h.cardId === clonedCard.id);
  assert.ok(clonedHist);
  assert.notEqual(clonedHist.id, 'hist-1');
});

test('scheduleRecallCard freezes contentUpdatedAt on legacy cards so study does not overwrite newer remote content edits', async () => {
  const legacyCard = makeCard({
    id: 'card-legacy',
    deckId: 'deck-1',
    front: 'Original Q',
    back: 'Original A',
    createdAt: 1000,
    updatedAt: 1500,
    contentUpdatedAt: undefined,
  });

  // Device A reviews the legacy card at t=5000 without editing text
  const reviewed = scheduleRecallCard(legacyCard, 'GOOD', 5000).updatedCard;
  assert.equal(reviewed.contentUpdatedAt, 1500);
  assert.equal(reviewed.updatedAt, 5000);

  // Device B edited the card text at t=3000 (newer than original content 1500, older than review 5000)
  const editedRemoteCard = makeCard({
    id: 'card-legacy',
    deckId: 'deck-1',
    front: 'Updated Q from Device B',
    back: 'Updated A from Device B',
    createdAt: 1000,
    updatedAt: 3000,
    contentUpdatedAt: 3000,
  });

  const exported = await buildRushFileArchive({
    collection: makeCollection({ decks: [makeDeck({ id: 'deck-1' })], cards: [editedRemoteCard] }),
    deckIds: null,
    includeProgress: true,
    readAttachment: noopReadAttachment,
  });
  const inspected = await inspectRushFileArchive(exported.blobBytes);

  const merged = await applyImportPayloadToCollection({
    existing: makeCollection({ decks: [makeDeck({ id: 'deck-1' })], cards: [reviewed] }),
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });

  const finalCard = merged.nextCollection.cards.find((c) => c.id === 'card-legacy');
  assert.ok(finalCard);
  assert.equal(finalCard.front, 'Updated Q from Device B');
  assert.equal(finalCard.reviewCount, 1);
});

test('resolveMcqMetadata extracts multi-select comma and conjunction-separated answer labels', () => {
  const card = makeCard({
    front: 'Select all that apply:\nA. First\nB. Second\nC. Third\nD. Fourth',
    back: 'Answer: B, D\nBoth B and D are correct.',
    cardType: 'MULTIPLE_CHOICE',
    typeMetadataJson: null,
  });
  const meta = resolveMcqMetadata(card);
  assert.ok(meta);
  assert.equal(meta.isMultiSelect, true);
  assert.equal(meta.correctLabel, 'B,D');
  assert.deepEqual(meta.importedCorrectLabels, ['B', 'D']);

  const cardAnd = makeCard({
    front: 'Choose all that apply:\nA. Alpha\nB. Beta\nC. Gamma',
    back: 'A and C',
    cardType: 'MULTIPLE_CHOICE',
    typeMetadataJson: null,
  });
  const metaAnd = resolveMcqMetadata(cardAnd);
  assert.ok(metaAnd);
  assert.deepEqual(metaAnd.importedCorrectLabels, ['A', 'C']);
});
