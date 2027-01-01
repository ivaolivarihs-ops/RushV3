import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeedData } from '../data/seedData';
import {
  createDefaultFsrsParameterSet,
  type CardEntity,
  type DeckEntity,
  type DeckNoteEntity,
  type RushCollection,
} from '../types/rush';
import {
  applyCardRevertToQueue,
  mergeMcqStudentEvidencePreservingContent,
  parseCardTypeMetadataSafe,
  recordStudentJudgmentInMetadata,
} from './mcqAdaptive';
import { parseClozeSegments } from './noteCodec';
import {
  buildUnifiedTrashRecords,
  computeTrashImpactSummary,
  permanentlyDeleteTrashSelection,
  restoreNoteFromTrash,
  restoreTrashSelection,
} from './trash';
import {
  applyImportPayloadToCollection,
  buildRushFileArchive,
  inspectRushFileArchive,
} from './rushfileEngine';
import { saveAttachment, readAttachment, deleteAttachment } from './storage';

const T0 = 1_760_000_000_000;

async function makeBaseCollection(overrides: Partial<RushCollection> = {}): Promise<RushCollection> {
  const base = (await createSeedData()).collection;
  return {
    ...base,
    categories: [],
    decks: [],
    cards: [],
    cardImages: [],
    deckNotes: [],
    reviewHistory: [],
    cramSessions: [],
    cramQuestionStates: [],
    diagnosticAssessments: [],
    diagnosticQuestionResults: [],
    activityLogs: [],
    fsrsParameterSets: [createDefaultFsrsParameterSet(T0)],
    ...overrides,
  };
}

function makeDeck(id: string, overrides: Partial<DeckEntity> = {}): DeckEntity {
  return {
    id,
    title: `Deck ${id}`,
    description: '',
    categoryId: null,
    programCategoryId: null,
    courseCategoryId: null,
    topicCategoryId: null,
    parentDeckId: null,
    isMainDeck: false,
    coverIcon: 'folder',
    sourceType: 'LOCAL',
    sourceUrl: null,
    isPinned: false,
    isFavorite: false,
    isArchived: false,
    sortOrder: 0,
    createdAt: T0,
    updatedAt: T0,
    lastStudiedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function makeCard(id: string, deckId: string, overrides: Partial<CardEntity> = {}): CardEntity {
  return {
    id,
    deckId,
    front: `Front ${id}`,
    back: `Back ${id}`,
    notes: '',
    categoryId: null,
    cardType: 'BASIC',
    typeMetadataJson: null,
    isFavorite: false,
    cramDifficulty: 'NONE',
    cramReviewCount: 0,
    lastCramStudiedAt: null,
    status: 'NEW',
    difficulty: 5.0,
    stability: 0,
    intervalDays: 0,
    previousIntervalDays: 0,
    learningStepIndex: 0,
    reviewCount: 0,
    correctCount: 0,
    lapses: 0,
    lastReviewedAt: null,
    dueAt: null,
    sortOrder: 0,
    createdAt: T0,
    updatedAt: T0,
    contentUpdatedAt: T0,
    fsrsStateUpdatedAt: 0,
    deletedAt: null,
    ...overrides,
  };
}

function makeNote(id: string, deckId: string, overrides: Partial<DeckNoteEntity> = {}): DeckNoteEntity {
  return {
    id,
    deckId,
    title: `Note ${id}`,
    contentJson: JSON.stringify({
      version: 2,
      blocks: [
        {
          id: 'b1',
          type: 'DOCUMENT',
          text: '',
          attachmentFileName: 'shared-guide.pdf',
          attachmentDisplayName: 'shared-guide.pdf',
          attachmentMimeType: 'application/pdf',
        },
      ],
    }),
    contentHash: `hash-${id}`,
    plainTextPreview: '',
    sortOrder: 0,
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
    ...overrides,
  };
}

test('Trash lists standalone deleted notes, restores with bumped updatedAt, and preserves shared attachments on permanent delete', async () => {
  const deck = makeDeck('d1');
  const card = makeCard('c1', 'd1', { deletedAt: T0 + 1000, updatedAt: T0 + 1000 });
  const deletedNote = makeNote('n1', 'd1', { deletedAt: T0 + 2000, updatedAt: T0 + 2000 });
  const activeNoteSharingAttachment = makeNote('n2', 'd1', { deletedAt: null });

  const collection = await makeBaseCollection({
    decks: [deck],
    cards: [card],
    deckNotes: [deletedNote, activeNoteSharingAttachment],
  });

  const records = buildUnifiedTrashRecords(
    collection.decks,
    collection.cards,
    collection.categories,
    collection.deckNotes,
  );
  assert.equal(records.filter((r) => r.type === 'NOTE').length, 1);
  assert.equal(records.filter((r) => r.type === 'FLASHCARD').length, 1);

  const summary = computeTrashImpactSummary(collection, { noteIds: ['n1'] });
  assert.equal(summary.noteCount, 1);

  // Restore note bumps updatedAt past deletedAt
  const restoredNoteResult = restoreNoteFromTrash(collection, 'n1', T0 + 5000);
  assert.equal(restoredNoteResult.restored, true);
  const restoredNote = restoredNoteResult.collection.deckNotes.find((n) => n.id === 'n1')!;
  assert.equal(restoredNote.deletedAt, null);
  assert.ok(restoredNote.updatedAt >= T0 + 5000);

  // Restore card bumps both updatedAt and contentUpdatedAt
  const restoredCardResult = restoreTrashSelection(collection, {
    deckIds: [],
    cardIds: ['c1'],
    categoryIds: [],
    noteIds: ['n1'],
    nowMs: T0 + 6000,
  });
  const restoredCard = restoredCardResult.collection.cards.find((c) => c.id === 'c1')!;
  assert.equal(restoredCard.deletedAt, null);
  assert.ok(restoredCard.updatedAt >= T0 + 6000);
  assert.ok((restoredCard.contentUpdatedAt ?? 0) >= T0 + 6000);

  // Permanent delete of n1 must NOT delete shared-guide.pdf because active n2 still references it
  const permDeleteShared = permanentlyDeleteTrashSelection(collection, {
    deckIds: [],
    cardIds: [],
    categoryIds: [],
    noteIds: ['n1'],
  });
  assert.equal(permDeleteShared.deletedNotes, 1);
  assert.equal(permDeleteShared.removedAttachmentKeys.includes('shared-guide.pdf'), false);

  // Permanent delete when no active note references shared-guide.pdf DOES mark it for cleanup
  const soleDeletedCollection = await makeBaseCollection({
    decks: [deck],
    cards: [],
    deckNotes: [deletedNote],
  });
  const permDeleteSole = permanentlyDeleteTrashSelection(soleDeletedCollection, {
    deckIds: [],
    cardIds: [],
    categoryIds: [],
    noteIds: ['n1'],
  });
  assert.equal(permDeleteSole.removedAttachmentKeys.includes('shared-guide.pdf'), true);
});

test('applyCardRevertToQueue keeps targetIndex for re-queued Recall cards instead of jumping back to index 0', () => {
  const cardA = makeCard('a', 'd1');
  const cardB = makeCard('b', 'd1');
  const cardARequeued = { ...cardA, reviewCount: 1 };
  const cardATrailingDup = { ...cardA, reviewCount: 2 };
  const queue = [cardA, cardB, cardARequeued, cardATrailingDup];

  // Reverting card A at index 2 must restore index 2 and prune trailing duplicate at index 3,
  // without jumping back to index 0 and forcing card B to be re-studied.
  const result = applyCardRevertToQueue(queue, cardARequeued, 2, 'RECALL');
  assert.equal(result.index, 2);
  assert.equal(result.queue.length, 3);
  assert.equal(result.queue[2].id, 'a');
  assert.equal(result.queue[1].id, 'b');
});

test('parseClozeSegments parses single colons inside cloze answers and preserves ::hint', () => {
  const segs1 = parseClozeSegments('Use {{c1::Ratio 1:2}} for dilution.');
  assert.equal(segs1.length, 3);
  assert.equal(segs1[1].isCloze, true);
  assert.equal(segs1[1].text, 'Ratio 1:2');
  assert.equal(segs1[1].hint, undefined);

  const segs2 = parseClozeSegments('Take dose at {{c2::12:00 PM::time}} daily.');
  assert.equal(segs2[1].isCloze, true);
  assert.equal(segs2[1].text, '12:00 PM');
  assert.equal(segs2[1].hint, 'time');
});

test('mergeMcqStudentEvidencePreservingContent writes canonical answerStatus field', () => {
  const baseCard = makeCard('mcq-1', 'd1', {
    cardType: 'MULTIPLE_CHOICE',
    front: 'Which drug?',
    back: 'Albuterol',
    typeMetadataJson: JSON.stringify({
      mcq: {
        question: 'Which drug?',
        choices: [
          { label: 'A', text: 'Albuterol', choiceId: 'ch-a' },
          { label: 'B', text: 'Atenolol', choiceId: 'ch-b' },
        ],
        correctLabel: '',
      },
    }),
  });

  const judgedJson = recordStudentJudgmentInMetadata(
    baseCard,
    'Which drug?',
    [
      { label: 'A', text: 'Albuterol', choiceId: 'ch-a' },
      { label: 'B', text: 'Atenolol', choiceId: 'ch-b' },
    ],
    ['A'],
    'RIGHT',
    false,
    T0 + 5000,
  );

  const mergedJson = mergeMcqStudentEvidencePreservingContent(baseCard.typeMetadataJson, judgedJson);
  const parsed = parseCardTypeMetadataSafe(mergedJson);
  assert.equal(parsed.mcq?.answerStatus, 'STUDENT_EVIDENCE');
  assert.equal('answerProvenance' in (parsed.mcq ?? {}), false);
});

test('applyImportPayloadToCollection does not create active orphaned cards or notes inside a soft-deleted deck', async () => {
  const deletedDeck = makeDeck('d-del', {
    updatedAt: T0 + 10_000,
    deletedAt: T0 + 10_000,
  });
  const existing = await makeBaseCollection({
    decks: [deletedDeck],
    cards: [],
    deckNotes: [],
  });

  const incomingDeck = makeDeck('d-del', {
    updatedAt: T0 + 1_000,
    deletedAt: null,
  });
  const incomingCard = makeCard('c-new', 'd-del', { updatedAt: T0 + 1_000, deletedAt: null });
  const incomingNote = makeNote('n-new', 'd-del', { updatedAt: T0 + 1_000, deletedAt: null });

  const archive = await buildRushFileArchive({
    collection: await makeBaseCollection({
      decks: [incomingDeck],
      cards: [incomingCard],
      deckNotes: [incomingNote],
    }),
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });
  const inspected = await inspectRushFileArchive(archive.blobBytes);

  // Under SKIP: soft-deleted deck stays deleted and no active card/note is inserted into it.
  const skipResult = await applyImportPayloadToCollection({
    existing,
    payload: inspected.payload,
    strategy: 'SKIP',
    includeCategorization: false,
    attachmentCount: 0,
  });
  assert.equal(skipResult.nextCollection.cards.filter((c) => !c.deletedAt).length, 0);
  assert.equal(skipResult.nextCollection.deckNotes.filter((n) => !n.deletedAt).length, 0);

  // Under MERGE where local tombstone wins: new incoming card/note must inherit the deck's tombstone.
  const mergeResult = await applyImportPayloadToCollection({
    existing,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: false,
    attachmentCount: 0,
  });
  assert.equal(mergeResult.nextCollection.decks[0].deletedAt, T0 + 10_000);
  assert.equal(mergeResult.nextCollection.cards.filter((c) => !c.deletedAt).length, 0);
  assert.equal(mergeResult.nextCollection.deckNotes.filter((n) => !n.deletedAt).length, 0);
});

test('saveAttachment overwrites memory fallback cleanly when IndexedDB is unavailable', async () => {
  const fileName = 'test-overwrite-safe-fix.bin';
  await saveAttachment({
    fileName,
    displayName: 'v1.bin',
    mimeType: 'application/octet-stream',
    bytes: new Uint8Array([1, 2, 3]),
  });
  await saveAttachment({
    fileName,
    displayName: 'v2.bin',
    mimeType: 'application/octet-stream',
    bytes: new Uint8Array([4, 5, 6, 7]),
  });
  const read = await readAttachment(fileName);
  assert.ok(read);
  assert.deepEqual(Array.from(read.bytes), [4, 5, 6, 7]);
  await deleteAttachment(fileName);
});
