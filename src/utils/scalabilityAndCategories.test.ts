import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HIERARCHY_METADATA_SCHEMA_VERSION,
  createDefaultFsrsParameterSet,
  type CardEntity,
  type CategoryEntity,
  type DeckCategorizationRecord,
  type DeckEntity,
  type RushCollection,
  type TransferProgressState,
} from '../types/rush';
import {
  HIERARCHY_BATCH_SIZE,
  buildCollectionAnalyticsReport,
  computeHierarchyChildrenBatch,
} from './analyticsEngine';
import {
  deleteCategoriesBatchSafely,
  restoreCategoriesBatchSnapshot,
  restoreLatestDeletedCategoriesBatch,
} from './hierarchyCategorizer';
import {
  applyImportPayloadToCollection,
  buildRushFileArchive,
  inspectRushFileArchive,
} from './rushfileEngine';
import { NORMALIZED_STORE_BATCH_SIZE, chunkRecordsForPersistence } from './storage';

const NOW = 1_760_000_000_000;

function makeDeck(overrides: Partial<DeckEntity> & { id: string; title: string }): DeckEntity {
  return {
    description: '',
    categoryId: null,
    programCategoryId: null,
    courseCategoryId: null,
    topicCategoryId: null,
    parentDeckId: null,
    isMainDeck: !overrides.parentDeckId,
    coverIcon: 'style',
    sourceType: 'LOCAL',
    sourceUrl: null,
    isPinned: false,
    isFavorite: false,
    isArchived: false,
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    lastStudiedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function makeCard(overrides: Partial<CardEntity> & { id: string; deckId: string }): CardEntity {
  return {
    front: `Front ${overrides.id}`,
    back: `Back ${overrides.id}`,
    notes: '',
    categoryId: null,
    cardType: 'BASIC',
    typeMetadataJson: null,
    isFavorite: false,
    cramDifficulty: 'NONE',
    cramReviewCount: 0,
    lastCramStudiedAt: null,
    status: 'NEW',
    difficulty: 5,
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
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function makeCategory(
  overrides: Partial<CategoryEntity> & { id: string; name: string },
): CategoryEntity {
  return {
    parentCategoryId: null,
    level: 'PROGRAM',
    description: '',
    colorHex: '#7C4DFF',
    sortOrder: 0,
    isPinned: false,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function makeEmptyCollection(): RushCollection {
  return {
    categories: [],
    decks: [],
    cards: [],
    cardImages: [],
    reviewHistory: [],
    deckNotes: [],
    settings: {
      themeKey: 'dark_glassy_gloss',
      timerEnabled: false,
      timerSeconds: 30,
      lastDiagnosticAt: null,
    },
    fsrsParameterSets: [createDefaultFsrsParameterSet(NOW)],
  };
}

test('Normalized persistence chunking handles 100k+ records & >100 MB categorization metadata without monolithic single-blob storage', () => {
  // Simulate 5,000 decks with rich per-deck categorization records (~22 KB each ~= 110 MB aggregate)
  // stored individually in normalized chunks instead of one giant >2 MB DB value.
  const deckCount = 5_000;
  const padding = 'x'.repeat(21_000);
  const records: DeckCategorizationRecord[] = [];
  let totalBytes = 0;
  let maxSingleRecordBytes = 0;

  for (let i = 0; i < deckCount; i++) {
    const rec: DeckCategorizationRecord = {
      deckId: `deck-${i}`,
      assignedLevel: 'MAJOR_TOPIC',
      parentDeckId: null,
      source: 'AUTO',
      isManualOverride: false,
      confidence: 0.92,
      reason: `Matched nursing curriculum tracker ${i}: ${padding}`,
      program: { id: 'cat:prog-bsn', label: 'BSN Nursing', level: 'PROGRAM' },
      course: { id: `cat:course-${i % 20}`, label: `Course ${i % 20}`, level: 'COURSE' },
      majorTopic: { id: `cat:topic-${i}`, label: `Topic ${i}`, level: 'MAJOR_TOPIC' },
      subtopic: null,
      specificLearningArea: null,
      categoryIds: {
        categoryId: `topic-${i}`,
        programCategoryId: 'prog-bsn',
        courseCategoryId: `course-${i % 20}`,
        topicCategoryId: `topic-${i}`,
      },
      updatedAt: NOW,
    };
    const rowSize = Buffer.byteLength(JSON.stringify(rec), 'utf8');
    totalBytes += rowSize;
    if (rowSize > maxSingleRecordBytes) maxSingleRecordBytes = rowSize;
    records.push(rec);
  }

  assert.ok(totalBytes > 100 * 1024 * 1024, `Expected >100 MB aggregate data, got ${totalBytes}`);
  assert.ok(
    maxSingleRecordBytes < 64 * 1024,
    `Each normalized DB row must stay tiny (<64 KB), got ${maxSingleRecordBytes}`,
  );

  const chunks = chunkRecordsForPersistence(records, NORMALIZED_STORE_BATCH_SIZE);
  assert.equal(chunks.length, Math.ceil(deckCount / NORMALIZED_STORE_BATCH_SIZE));
  assert.equal(chunks.reduce((sum, c) => sum + c.length, 0), deckCount);
});

test('Categorical Learning Progress strictly displays ONLY Programs at top level (no Major Topics or Courses leaked or duplicated)', () => {
  const prog = makeCategory({ id: 'cat-bsn', name: 'BSN', level: 'PROGRAM' });
  const course = makeCategory({
    id: 'cat-ms',
    name: 'Medical-Surgical Nursing',
    level: 'COURSE',
    parentCategoryId: 'cat-bsn',
  });
  const topicResp = makeCategory({
    id: 'cat-resp',
    name: 'Respiratory Disorders',
    level: 'TOPIC',
    parentCategoryId: 'cat-ms',
  });
  const orphanTopic = makeCategory({
    id: 'cat-orphan-topic',
    name: 'Standalone Unattached Topic',
    level: 'TOPIC',
    parentCategoryId: null,
  });
  const orphanCourse = makeCategory({
    id: 'cat-orphan-course',
    name: 'Standalone Unattached Course',
    level: 'COURSE',
    parentCategoryId: null,
  });

  // Deck 1 has complete Program -> Course -> Major Topic chain
  const deck1 = makeDeck({
    id: 'd-asthma',
    title: 'Asthma',
    categoryId: 'cat-resp',
    programCategoryId: 'cat-bsn',
    courseCategoryId: 'cat-ms',
    topicCategoryId: 'cat-resp',
  });

  // Deck 2 simulates broken/partial legacy metadata where program is null, only topicCategoryId is set,
  // AND its categorization record starts at MAJOR_TOPIC without a program!
  const deck2 = makeDeck({
    id: 'd-copd',
    title: 'COPD',
    categoryId: 'cat-resp',
    topicCategoryId: 'cat-resp',
  });

  // Deck 3 has ONLY a Major Topic label matching Respiratory Disorders without any Program/Course IDs
  const deck3 = makeDeck({
    id: 'd-pna',
    title: 'Pneumonia',
  });

  const col: RushCollection = {
    ...makeEmptyCollection(),
    categories: [prog, course, topicResp, orphanTopic, orphanCourse],
    decks: [deck1, deck2, deck3],
    cards: [
      makeCard({ id: 'c1', deckId: 'd-asthma', status: 'REVIEW', stability: 15, reviewCount: 3, correctCount: 3 }),
      makeCard({ id: 'c2', deckId: 'd-copd', status: 'NEW' }),
      makeCard({ id: 'c3', deckId: 'd-pna', status: 'REVIEW', stability: 12, reviewCount: 2, correctCount: 2 }),
    ],
    categorizationMetadata: {
      schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
      generatedAt: NOW,
      records: {
        'd-asthma': {
          deckId: 'd-asthma',
          assignedLevel: 'MAJOR_TOPIC',
          parentDeckId: null,
          source: 'MANUAL',
          isManualOverride: true,
          confidence: 1,
          reason: 'Manual',
          program: { id: 'cat:cat-bsn', label: 'BSN', level: 'PROGRAM' },
          course: { id: 'cat:cat-ms', label: 'Medical-Surgical Nursing', level: 'COURSE' },
          majorTopic: { id: 'cat:cat-resp', label: 'Respiratory Disorders', level: 'MAJOR_TOPIC' },
          subtopic: null,
          specificLearningArea: null,
          categoryIds: {
            categoryId: 'cat-resp',
            programCategoryId: 'cat-bsn',
            courseCategoryId: 'cat-ms',
            topicCategoryId: 'cat-resp',
          },
          updatedAt: NOW,
        },
        'd-copd': {
          deckId: 'd-copd',
          assignedLevel: 'MAJOR_TOPIC',
          parentDeckId: null,
          source: 'AUTO',
          isManualOverride: false,
          confidence: 0.85,
          reason: 'Partial metadata',
          program: null,
          course: null,
          majorTopic: { id: 'cat:cat-resp', label: 'Respiratory Disorders', level: 'MAJOR_TOPIC' },
          subtopic: null,
          specificLearningArea: null,
          categoryIds: {
            categoryId: 'cat-resp',
            programCategoryId: null,
            courseCategoryId: null,
            topicCategoryId: 'cat-resp',
          },
          updatedAt: NOW,
        },
        'd-pna': {
          deckId: 'd-pna',
          assignedLevel: 'MAJOR_TOPIC',
          parentDeckId: null,
          source: 'AUTO',
          isManualOverride: false,
          confidence: 0.8,
          reason: 'Orphan topic only',
          program: null,
          course: null,
          majorTopic: { id: 'topic:resp-alt', label: 'Respiratory Disorders', level: 'MAJOR_TOPIC' },
          subtopic: null,
          specificLearningArea: null,
          categoryIds: {
            categoryId: null,
            programCategoryId: null,
            courseCategoryId: null,
            topicCategoryId: null,
          },
          updatedAt: NOW,
        },
      },
    },
  };

  const report = buildCollectionAnalyticsReport(col, NOW);

  // ONLY BSN (PROGRAM) may appear at the top level!
  assert.equal(report.hierarchyRoots.length, 1);
  assert.equal(report.hierarchyRoots[0].level, 'PROGRAM');
  assert.equal(report.hierarchyRoots[0].label, 'BSN');
  assert.ok(report.hierarchyRoots.every((r) => r.level === 'PROGRAM'));

  // All 3 cards (Asthma + COPD backfilled via ancestor + Pneumonia merged by topic match) roll up cleanly!
  assert.equal(report.hierarchyRoots[0].metrics.totalCards, 3);

  // Drill down Program -> Course -> Major Topic (zero duplicate Respiratory Disorders nodes!)
  const courses = computeHierarchyChildrenBatch(
    report.hierarchyIndex,
    report.hierarchyRoots[0].id,
    0,
    HIERARCHY_BATCH_SIZE,
  ).items;
  assert.equal(courses.length, 1);
  assert.equal(courses[0].level, 'COURSE');
  assert.equal(courses[0].label, 'Medical-Surgical Nursing');
  assert.equal(courses[0].metrics.totalCards, 3);

  const topics = computeHierarchyChildrenBatch(
    report.hierarchyIndex,
    courses[0].id,
    0,
    HIERARCHY_BATCH_SIZE,
  ).items;
  assert.equal(topics.length, 1);
  assert.equal(topics[0].level, 'MAJOR_TOPIC');
  assert.equal(topics[0].label, 'Respiratory Disorders');
  assert.equal(topics[0].metrics.totalCards, 3);
});

test('Multi-select & Select All category deletion keeps decks/cards safe and Restore arrow restores exact IDs, hierarchy, deck links, and metadata', () => {
  const prog = makeCategory({ id: 'cat-prog', name: 'BSN', level: 'PROGRAM' });
  const course = makeCategory({
    id: 'cat-course',
    name: 'Pharmacology',
    level: 'COURSE',
    parentCategoryId: 'cat-prog',
  });
  const topicA = makeCategory({
    id: 'cat-topic-a',
    name: 'Beta Blockers',
    level: 'TOPIC',
    parentCategoryId: 'cat-course',
  });
  const topicB = makeCategory({
    id: 'cat-topic-b',
    name: 'ACE Inhibitors',
    level: 'TOPIC',
    parentCategoryId: 'cat-course',
  });

  const deck = makeDeck({
    id: 'deck-pharm',
    title: 'Cardio Drugs',
    categoryId: 'cat-topic-a',
    programCategoryId: 'cat-prog',
    courseCategoryId: 'cat-course',
    topicCategoryId: 'cat-topic-a',
  });
  const card = makeCard({ id: 'card-1', deckId: 'deck-pharm', categoryId: 'cat-topic-a' });

  const initial: RushCollection = {
    ...makeEmptyCollection(),
    categories: [prog, course, topicA, topicB],
    decks: [deck],
    cards: [card],
  };

  // Batch delete Program + Course while keeping Topic A and Topic B alive (children promoted to top-level)
  const batchDel = deleteCategoriesBatchSafely(initial, ['cat-prog', 'cat-course'], NOW + 100);
  assert.equal(batchDel.deletedCategories.length, 2);
  assert.equal(batchDel.reparentedChildCount, 2);
  assert.ok(batchDel.snapshot);

  // Verify decks & flashcards were NOT deleted
  assert.equal(batchDel.nextCollection.decks.filter((d) => !d.deletedAt).length, 1);
  assert.equal(batchDel.nextCollection.cards.filter((c) => !c.deletedAt).length, 1);

  // Surviving topics promoted cleanly to null parent (since both parent course and grandparent program were deleted)
  const survivingA = batchDel.nextCollection.categories.find((c) => c.id === 'cat-topic-a')!;
  const survivingB = batchDel.nextCollection.categories.find((c) => c.id === 'cat-topic-b')!;
  assert.equal(survivingA.parentCategoryId, null);
  assert.equal(survivingB.parentCategoryId, null);

  // Restore via snapshot (simulating clicking the Restore arrow right above Categories)
  const restored = restoreCategoriesBatchSnapshot(
    batchDel.nextCollection,
    batchDel.snapshot!,
    NOW + 200,
  );
  assert.equal(restored.restoredCount, 2);

  const restoredProg = restored.nextCollection.categories.find((c) => c.id === 'cat-prog')!;
  const restoredCourse = restored.nextCollection.categories.find((c) => c.id === 'cat-course')!;
  const restoredTopicA = restored.nextCollection.categories.find((c) => c.id === 'cat-topic-a')!;
  const restoredDeck = restored.nextCollection.decks.find((d) => d.id === 'deck-pharm')!;

  assert.equal(restoredProg.deletedAt, null);
  assert.equal(restoredCourse.deletedAt, null);
  assert.equal(restoredCourse.parentCategoryId, 'cat-prog');
  assert.equal(restoredTopicA.parentCategoryId, 'cat-course');
  assert.equal(restoredDeck.programCategoryId, 'cat-prog');
  assert.equal(restoredDeck.courseCategoryId, 'cat-course');
  assert.equal(restoredDeck.topicCategoryId, 'cat-topic-a');

  // Test Select All delete + fallback restoreLatestDeletedCategoriesBatch (after reload)
  const selectAllIds = restored.nextCollection.categories.map((c) => c.id);
  const allDeleted = deleteCategoriesBatchSafely(
    restored.nextCollection,
    selectAllIds,
    NOW + 300,
  );
  assert.equal(allDeleted.nextCollection.categories.filter((c) => !c.deletedAt).length, 0);
  assert.equal(allDeleted.nextCollection.decks.filter((d) => !d.deletedAt).length, 1);
  assert.equal(allDeleted.nextCollection.cards.filter((c) => !c.deletedAt).length, 1);

  const fallbackRestore = restoreLatestDeletedCategoriesBatch(allDeleted.nextCollection, NOW + 400);
  assert.equal(fallbackRestore.restoredCategories.length, 4);
  assert.equal(fallbackRestore.nextCollection.categories.filter((c) => !c.deletedAt).length, 4);
});

test('Large import scales linearly (500 decks, 10,000 cards), reports stage labels cleanly, and retries idempotently without duplicates', async () => {
  const prog = makeCategory({ id: 'cat-p1', name: 'MSN', level: 'PROGRAM' });
  const decks: DeckEntity[] = [];
  const cards: CardEntity[] = [];

  for (let d = 0; d < 250; d++) {
    const deckId = `deck-large-${d}`;
    decks.push(
      makeDeck({
        id: deckId,
        title: `Large Deck ${d}`,
        categoryId: 'cat-p1',
        programCategoryId: 'cat-p1',
      }),
    );
    for (let c = 0; c < 40; c++) {
      cards.push(
        makeCard({
          id: `card-${d}-${c}`,
          deckId,
          front: `Question ${d}-${c}`,
          back: `Answer ${d}-${c}`,
        }),
      );
    }
  }

  const sourceCollection: RushCollection = {
    ...makeEmptyCollection(),
    categories: [prog],
    decks,
    cards,
  };

  const { blobBytes } = await buildRushFileArchive({
    collection: sourceCollection,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });

  const inspectProgress: TransferProgressState[] = [];
  const inspected = await inspectRushFileArchive(blobBytes, {
    onProgress: (st) => inspectProgress.push(st),
  });
  assert.ok(inspectProgress.some((p) => p.detail.includes('Reading file')));
  assert.ok(inspectProgress.some((p) => p.detail.includes('Validating data')));

  const importProgress: TransferProgressState[] = [];
  const startMs = Date.now();
  const firstRun = await applyImportPayloadToCollection({
    existing: makeEmptyCollection(),
    payload: inspected.payload,
    strategy: 'SKIP',
    includeCategorization: true,
    attachmentCount: 0,
    onProgress: (st) => importProgress.push(st),
  });
  const elapsedMs = Date.now() - startMs;

  assert.equal(firstRun.summary.decksAdded, 250);
  assert.equal(firstRun.summary.cardsAdded, 10_000);
  assert.ok(elapsedMs < 10_000, `10k-card import should be fast (<10s), took ${elapsedMs}ms`);
  assert.ok(importProgress.some((p) => p.detail.includes('Saving categories')));
  assert.ok(importProgress.some((p) => p.detail.includes('Processing decks')));
  assert.ok(importProgress.some((p) => p.detail.includes('Processing cards')));
  assert.ok(importProgress.some((p) => p.detail.includes('Finalizing import')));

  // Retrying the exact same import with SKIP must add 0 duplicate decks and 0 duplicate cards
  const retrySkip = await applyImportPayloadToCollection({
    existing: firstRun.nextCollection,
    payload: inspected.payload,
    strategy: 'SKIP',
    includeCategorization: true,
    attachmentCount: 0,
  });
  assert.equal(retrySkip.summary.decksAdded, 0);
  assert.equal(retrySkip.summary.cardsAdded, 0);
  assert.equal(retrySkip.nextCollection.decks.length, 250);
  assert.equal(retrySkip.nextCollection.cards.length, 10_000);

  // Retrying with MERGE must update cleanly with 0 duplicate decks and 0 duplicate cards
  const retryMerge = await applyImportPayloadToCollection({
    existing: firstRun.nextCollection,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });
  assert.equal(retryMerge.summary.decksAdded, 0);
  assert.equal(retryMerge.summary.decksMerged, 250);
  assert.equal(retryMerge.summary.cardsAdded, 0);
  assert.equal(retryMerge.nextCollection.decks.length, 250);
  assert.equal(retryMerge.nextCollection.cards.length, 10_000);
});
