import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  HIERARCHY_METADATA_SCHEMA_VERSION,
  createDefaultFsrsParameterSet,
  type CardEntity,
  type CategoryEntity,
  type DeckEntity,
  type RushCollection,
} from '../types/rush';
import {
  formatHierarchyPath,
  inferCategoryLevelForParent,
  inferCategoryTargetForDeck,
  inferHierarchyLevelForCategoryParent,
  markDecksUncategorized,
  reconcileCategorizationMetadata,
  resetDeckCategorizationToAuto,
  setDeckAsNormal,
  setManualDeckCategorization,
  syncDetectedCategoriesIntoCollection,
  uncategorizeDeck,
} from './hierarchyCategorizer';
import { buildCollectionAnalyticsReport } from './analyticsEngine';
import { createQuickDeckEntity } from './quickDeck';
import { wouldCreateDeckCycle } from './deckOrganizer';
import {
  applyImportPayloadToCollection,
  buildRushFileArchive,
  inspectRushFileArchive,
} from './rushfileEngine';

function makeDeck(overrides: Partial<DeckEntity> & { id: string; title: string }): DeckEntity {
  const now = 1_750_000_000_000;
  return {
    description: '',
    categoryId: null,
    programCategoryId: null,
    courseCategoryId: null,
    topicCategoryId: null,
    parentDeckId: null,
    isMainDeck: !overrides.parentDeckId,
    coverIcon: 'book',
    sourceType: 'LOCAL',
    sourceUrl: null,
    isPinned: false,
    isFavorite: false,
    isArchived: false,
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
    lastStudiedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function makeCard(
  overrides: Partial<CardEntity> & { id: string; deckId: string; front: string; back: string },
): CardEntity {
  const now = 1_750_000_000_000;
  return {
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
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeBaseCollection(
  decks: DeckEntity[],
  cards: CardEntity[] = [],
  categories: CategoryEntity[] = [],
): RushCollection {
  return {
    categories,
    decks,
    cards,
    cardImages: [],
    reviewHistory: [],
    deckNotes: [],
    settings: {
      themeKey: 'dark_glassy_gloss',
      timerEnabled: false,
      timerSeconds: 30,
      lastDiagnosticAt: null,
    },
    fsrsParameterSets: [createDefaultFsrsParameterSet(1_750_000_000_000)],
  };
}

test('Validation 1-3: top-level deck is PROGRAM, immediate subdecks are COURSE, deeper descendants cascade strictly', () => {
  // Mirrors user reference screenshot: NURSING -> Community Health Nursing / Fundamentals / Med-Surg -> Respiratory -> Asthma -> Nursing Management
  const decks: DeckEntity[] = [
    makeDeck({ id: 'd-nursing', title: 'NURSING' }),
    makeDeck({ id: 'd-chn', title: 'Community Health Nursing', parentDeckId: 'd-nursing' }),
    makeDeck({ id: 'd-funda', title: 'Fundamentals of Nursing', parentDeckId: 'd-nursing' }),
    makeDeck({ id: 'd-ms', title: 'Medical-Surgical Nursing', parentDeckId: 'd-nursing' }),
    makeDeck({ id: 'd-resp', title: 'Respiratory', parentDeckId: 'd-ms' }),
    makeDeck({ id: 'd-asthma', title: 'Asthma', parentDeckId: 'd-resp' }),
    makeDeck({ id: 'd-nm', title: 'Nursing Management', parentDeckId: 'd-asthma' }),
    makeDeck({ id: 'd-extra', title: 'Priority Airway Drills', parentDeckId: 'd-nm' }),
  ];

  const meta = reconcileCategorizationMetadata(makeBaseCollection(decks));
  assert.equal(meta.schemaVersion, HIERARCHY_METADATA_SCHEMA_VERSION);

  assert.equal(meta.records['d-nursing'].assignedLevel, 'PROGRAM');
  assert.equal(meta.records['d-chn'].assignedLevel, 'COURSE');
  assert.equal(meta.records['d-funda'].assignedLevel, 'COURSE');
  assert.equal(meta.records['d-ms'].assignedLevel, 'COURSE');
  assert.equal(meta.records['d-resp'].assignedLevel, 'MAJOR_TOPIC');
  assert.equal(meta.records['d-asthma'].assignedLevel, 'SUBTOPIC');
  assert.equal(meta.records['d-nm'].assignedLevel, 'SPECIFIC_LEARNING_AREA');
  assert.equal(meta.records['d-extra'].assignedLevel, 'SPECIFIC_LEARNING_AREA');

  // Verify clean path with zero duplicate "Nursing › NURSING" collision
  assert.equal(formatHierarchyPath(meta.records['d-nursing']), 'NURSING');
  assert.equal(
    formatHierarchyPath(meta.records['d-nm']),
    'NURSING › Medical-Surgical Nursing › Respiratory › Asthma › Nursing Management',
  );
  assert.equal(meta.records['d-resp'].subtopic, null);
  assert.equal(meta.records['d-resp'].specificLearningArea, null);
});

test('Validation 4: moving a deck under another parent updates the deck and its descendants and prevents circular references', () => {
  const initialDecks: DeckEntity[] = [
    makeDeck({ id: 'd-prog-a', title: 'BS Nursing' }),
    makeDeck({ id: 'd-prog-b', title: 'Medical-Surgical Nursing' }),
    makeDeck({ id: 'd-resp', title: 'Respiratory', parentDeckId: 'd-prog-b' }),
    makeDeck({ id: 'd-asthma', title: 'Asthma', parentDeckId: 'd-resp' }),
  ];

  let collection = makeBaseCollection(initialDecks);
  collection = syncDetectedCategoriesIntoCollection(collection);

  // Initially Medical-Surgical Nursing is a top-level PROGRAM, Respiratory is COURSE, Asthma is MAJOR_TOPIC
  assert.equal(collection.categorizationMetadata?.records['d-prog-b'].assignedLevel, 'PROGRAM');
  assert.equal(collection.categorizationMetadata?.records['d-resp'].assignedLevel, 'COURSE');
  assert.equal(collection.categorizationMetadata?.records['d-asthma'].assignedLevel, 'MAJOR_TOPIC');

  // Cycle protection: cannot move BS Nursing into itself or Medical-Surgical into its own descendant Asthma
  assert.equal(wouldCreateDeckCycle('d-prog-a', 'd-prog-a', initialDecks), true);
  assert.equal(wouldCreateDeckCycle('d-prog-b', 'd-asthma', initialDecks), true);
  assert.equal(wouldCreateDeckCycle('d-prog-b', 'd-prog-a', initialDecks), false);

  // Move Medical-Surgical Nursing under BS Nursing
  const movedCollection: RushCollection = {
    ...collection,
    decks: collection.decks.map((d) =>
      d.id === 'd-prog-b' ? { ...d, parentDeckId: 'd-prog-a', isMainDeck: false } : d,
    ),
  };
  const afterMove = syncDetectedCategoriesIntoCollection(movedCollection);
  const recs = afterMove.categorizationMetadata!.records;

  assert.equal(recs['d-prog-a'].assignedLevel, 'PROGRAM');
  assert.equal(recs['d-prog-b'].assignedLevel, 'COURSE');
  assert.equal(recs['d-resp'].assignedLevel, 'MAJOR_TOPIC');
  assert.equal(recs['d-asthma'].assignedLevel, 'SUBTOPIC');
  assert.equal(
    formatHierarchyPath(recs['d-asthma']),
    'BS Nursing › Medical-Surgical Nursing › Respiratory › Asthma',
  );
});

test('Validation 5 & 6: manual overrides persist across reconciliation and .rush export/import; legacy v1 metadata migrates cleanly', async () => {
  const decks: DeckEntity[] = [
    makeDeck({ id: 'd-nursing', title: 'NURSING' }),
    makeDeck({ id: 'd-ms', title: 'Medical-Surgical Nursing', parentDeckId: 'd-nursing' }),
    makeDeck({ id: 'd-resp', title: 'Respiratory', parentDeckId: 'd-ms' }),
    makeDeck({ id: 'd-custom', title: 'Airway Pearls', parentDeckId: 'd-resp' }),
  ];
  const cards: CardEntity[] = [
    makeCard({
      id: 'c-1',
      deckId: 'd-custom',
      front: 'First-line rescue bronchodilator?',
      back: 'Albuterol (SABA)',
    }),
  ];
  let collection = makeBaseCollection(decks, cards);
  collection = syncDetectedCategoriesIntoCollection(collection);

  // Manually override Airway Pearls -> SPECIFIC_LEARNING_AREA
  collection = {
    ...collection,
    categorizationMetadata: setManualDeckCategorization(collection, 'd-custom', {
      assignedLevel: 'SPECIFIC_LEARNING_AREA',
      programLabel: 'PNLE Review',
      courseLabel: 'Medical-Surgical Nursing',
      majorTopicLabel: 'Respiratory',
      subtopicLabel: 'Asthma',
      specificLearningAreaLabel: 'Medications',
    }),
  };

  // Re-running automatic reconciliation must NEVER overwrite the manual override
  const rechecked = reconcileCategorizationMetadata(collection, { forceAutoRedetect: true });
  assert.equal(rechecked.records['d-custom'].source, 'MANUAL');
  assert.equal(rechecked.records['d-custom'].isManualOverride, true);
  assert.equal(rechecked.records['d-custom'].assignedLevel, 'SPECIFIC_LEARNING_AREA');
  assert.equal(
    formatHierarchyPath(rechecked.records['d-custom']),
    'PNLE Review › Medical-Surgical Nursing › Respiratory › Asthma › Medications',
  );

  // Export to .rush archive (zero extra sidecar JSON files)
  const { blobBytes, manifest } = await buildRushFileArchive({
    collection,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });

  const zip = await JSZip.loadAsync(blobBytes);
  const jsonFiles = Object.keys(zip.files).filter((k) => k.endsWith('.json')).sort();
  assert.deepEqual(jsonFiles, ['manifest.json', 'payload.json']);
  assert.equal(manifest.classifiedDeckCount, 4);
  assert.equal(manifest.manualOverrideCount, 1);

  // Import onto a fresh collection and verify hierarchy + manual override preserved
  const inspected = await inspectRushFileArchive(blobBytes);
  assert.ok(inspected.payload.categorizationMetadata);
  const { nextCollection } = await applyImportPayloadToCollection({
    existing: makeBaseCollection([]),
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });

  assert.equal(nextCollection.categorizationMetadata?.records['d-nursing'].assignedLevel, 'PROGRAM');
  assert.equal(nextCollection.categorizationMetadata?.records['d-ms'].assignedLevel, 'COURSE');
  assert.equal(nextCollection.categorizationMetadata?.records['d-resp'].assignedLevel, 'MAJOR_TOPIC');
  assert.equal(nextCollection.categorizationMetadata?.records['d-custom'].source, 'MANUAL');
  assert.equal(nextCollection.categorizationMetadata?.records['d-custom'].isManualOverride, true);
  assert.equal(
    formatHierarchyPath(nextCollection.categorizationMetadata?.records['d-custom']),
    'PNLE Review › Medical-Surgical Nursing › Respiratory › Asthma › Medications',
  );

  // Legacy v1 metadata with misclassified root deck migrates cleanly without losing manual overrides
  const legacyCollection: RushCollection = {
    ...collection,
    categorizationMetadata: {
      schemaVersion: 1,
      generatedAt: 1000,
      records: {
        ...collection.categorizationMetadata!.records,
        'd-nursing': {
          ...collection.categorizationMetadata!.records['d-nursing'],
          assignedLevel: 'COURSE', // Legacy v1 regex misclassification
          source: 'AUTO',
          isManualOverride: false,
        },
      },
    },
  };
  const migrated = reconcileCategorizationMetadata(legacyCollection);
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.records['d-nursing'].assignedLevel, 'PROGRAM');
  assert.equal(migrated.records['d-ms'].assignedLevel, 'COURSE');
  assert.equal(migrated.records['d-custom'].isManualOverride, true);

  // Resetting manual override reverts to automatic structural level (SUBTOPIC under MAJOR_TOPIC)
  const resetMeta = resetDeckCategorizationToAuto(nextCollection, 'd-custom');
  assert.equal(resetMeta.records['d-custom'].source, 'AUTO');
  assert.equal(resetMeta.records['d-custom'].isManualOverride, false);
  assert.equal(resetMeta.records['d-custom'].assignedLevel, 'SUBTOPIC');
});

test('syncDetectedCategoriesIntoCollection is idempotent and inferCategoryLevelForParent derives category tier automatically', () => {
  const decks: DeckEntity[] = [
    makeDeck({ id: 'd-nursing', title: 'NURSING' }),
    makeDeck({ id: 'd-ms', title: 'Medical-Surgical Nursing', parentDeckId: 'd-nursing' }),
    makeDeck({ id: 'd-resp', title: 'Respiratory', parentDeckId: 'd-ms' }),
  ];
  const synced1 = syncDetectedCategoriesIntoCollection(makeBaseCollection(decks));
  const progCat = synced1.categories.find((c) => c.level === 'PROGRAM' && c.name === 'NURSING');
  const courseCat = synced1.categories.find(
    (c) => c.level === 'COURSE' && c.name === 'Medical-Surgical Nursing',
  );
  const topicCat = synced1.categories.find((c) => c.level === 'TOPIC' && c.name === 'Respiratory');

  assert.ok(progCat, 'Expected NURSING Program category');
  assert.ok(courseCat, 'Expected Medical-Surgical Nursing Course category');
  assert.equal(courseCat.parentCategoryId, progCat.id);
  assert.ok(topicCat, 'Expected Respiratory Major Topic category');
  assert.equal(topicCat.parentCategoryId, courseCat.id);

  // Idempotent on second run
  const synced2 = syncDetectedCategoriesIntoCollection(synced1);
  assert.equal(synced2.categories.length, synced1.categories.length);

  // Dedicated Create Category parent-to-level inference
  const catMap = new Map(synced1.categories.map((c) => [c.id, c]));
  assert.equal(inferCategoryLevelForParent(null), 'PROGRAM');
  assert.equal(inferHierarchyLevelForCategoryParent(null, catMap), 'PROGRAM');
  assert.equal(inferCategoryLevelForParent(progCat), 'COURSE');
  assert.equal(inferHierarchyLevelForCategoryParent(progCat, catMap), 'COURSE');
  assert.equal(inferCategoryLevelForParent(courseCat), 'TOPIC');
  assert.equal(inferHierarchyLevelForCategoryParent(courseCat, catMap), 'MAJOR_TOPIC');
  assert.equal(inferHierarchyLevelForCategoryParent(topicCat, catMap), 'SUBTOPIC');
});

test('Quick Flashcards and uncategorized/normal decks stay out of auto-categories and Categorical Learning Progress until categorized or moved under a categorized parent', () => {
  const nursing = makeDeck({ id: 'd-nursing', title: 'NURSING' });
  const quickDeck = createQuickDeckEntity([nursing], new Date('2026-12-27T09:15:00'));
  const manualChild = makeDeck({
    id: 'd-manual',
    title: 'Special Lab Values',
    parentDeckId: quickDeck.id,
  });
  const quickCard = makeCard({
    id: 'c-quick',
    deckId: quickDeck.id,
    front: 'Normal serum potassium?',
    back: '3.5 - 5.0 mEq/L',
  });
  const nursingCard = makeCard({
    id: 'c-nursing',
    deckId: 'd-nursing',
    front: 'Priority ABC?',
    back: 'Airway',
  });

  let collection = makeBaseCollection([nursing, quickDeck, manualChild], [nursingCard, quickCard]);
  collection = {
    ...collection,
    categorizationMetadata: markDecksUncategorized(
      collection.categorizationMetadata,
      [quickDeck.id],
      collection.decks,
    ),
  };
  collection = syncDetectedCategoriesIntoCollection(collection);

  // Quick deck stays uncategorized with no auto-cat row created for its timestamp name
  assert.equal(collection.categorizationMetadata?.records[quickDeck.id].assignedLevel, 'UNCLASSIFIED');
  assert.equal(collection.categorizationMetadata?.records[quickDeck.id].source, 'UNCATEGORIZED');
  assert.equal(
    collection.categories.some((c) => c.name === quickDeck.title),
    false,
  );
  // Child of uncategorized deck without explicit category also stays uncategorized (not promoted to Program)
  assert.equal(collection.categorizationMetadata?.records['d-manual'].assignedLevel, 'UNCLASSIFIED');

  // Categorical Learning Progress excludes quickDeck & its cards, while keeping overall card count = 2
  const reportBefore = buildCollectionAnalyticsReport(collection);
  assert.equal(reportBefore.overall.totalCards, 2);
  assert.equal(
    reportBefore.hierarchyRoots.some((node) => node.label === quickDeck.title),
    false,
  );
  assert.equal(
    reportBefore.topicsOverview.some((item) => item.deckId === quickDeck.id),
    false,
  );
  assert.equal(
    reportBefore.hierarchyRoots.some((node) => node.label === 'NURSING'),
    true,
  );

  // Move quick deck under categorized NURSING deck -> inherits COURSE & child cascades to MAJOR_TOPIC
  const moved = syncDetectedCategoriesIntoCollection({
    ...collection,
    decks: collection.decks.map((d) =>
      d.id === quickDeck.id ? { ...d, parentDeckId: 'd-nursing', isMainDeck: false } : d,
    ),
  });
  assert.equal(moved.categorizationMetadata?.records[quickDeck.id].assignedLevel, 'COURSE');
  assert.equal(moved.categorizationMetadata?.records['d-manual'].assignedLevel, 'MAJOR_TOPIC');
  const reportAfterMove = buildCollectionAnalyticsReport(moved);
  assert.equal(
    reportAfterMove.coursesOverview.some((item) => item.deckId === quickDeck.id),
    true,
  );

  // Direct Normal Deck action removes deck from Categorical Learning Progress without deleting cards
  const normalMeta = setDeckAsNormal(
    {
      ...moved,
      decks: moved.decks.map((d) =>
        d.id === 'd-nursing'
          ? {
              ...d,
              categoryId: null,
              programCategoryId: null,
              courseCategoryId: null,
              topicCategoryId: null,
            }
          : d,
      ),
    },
    'd-nursing',
  );
  const afterNormal = syncDetectedCategoriesIntoCollection({
    ...moved,
    decks: moved.decks.map((d) =>
      d.id === 'd-nursing'
        ? {
            ...d,
            categoryId: null,
            programCategoryId: null,
            courseCategoryId: null,
            topicCategoryId: null,
          }
        : d,
    ),
    categorizationMetadata: normalMeta,
  });
  assert.equal(afterNormal.categorizationMetadata?.records['d-nursing'].source, 'NORMAL');
  assert.equal(afterNormal.categorizationMetadata?.records['d-nursing'].assignedLevel, 'UNCLASSIFIED');
  assert.equal(afterNormal.cards.filter((c) => !c.deletedAt).length, 2);

  // Automatic re-enables hierarchy detection immediately
  const reAuto = syncDetectedCategoriesIntoCollection({
    ...afterNormal,
    categorizationMetadata: resetDeckCategorizationToAuto(afterNormal, 'd-nursing'),
  });
  assert.equal(reAuto.categorizationMetadata?.records['d-nursing'].assignedLevel, 'PROGRAM');

  // Uncategorize removes deck from Categorical Learning Progress
  const uncatMeta = uncategorizeDeck(
    {
      ...reAuto,
      decks: reAuto.decks.map((d) =>
        d.id === quickDeck.id
          ? {
              ...d,
              categoryId: null,
              programCategoryId: null,
              courseCategoryId: null,
              topicCategoryId: null,
            }
          : d,
      ),
    },
    quickDeck.id,
  );
  assert.equal(uncatMeta.records[quickDeck.id].source, 'UNCATEGORIZED');
  assert.equal(uncatMeta.records[quickDeck.id].assignedLevel, 'UNCLASSIFIED');

  // inferCategoryTargetForDeck infers level automatically from deck position without parent picker
  assert.deepEqual(
    inferCategoryTargetForDeck('d-nursing', reAuto.decks, reAuto.categories, reAuto.categorizationMetadata).level,
    'PROGRAM',
  );
  assert.deepEqual(
    inferCategoryTargetForDeck(quickDeck.id, reAuto.decks, reAuto.categories, reAuto.categorizationMetadata).level,
    'COURSE',
  );
  assert.deepEqual(
    inferCategoryTargetForDeck('d-manual', reAuto.decks, reAuto.categories, reAuto.categorizationMetadata).level,
    'TOPIC',
  );
});

test('Importing a .rush archive without categorization metadata leaves imported decks uncategorized', async () => {
  const deck = makeDeck({ id: 'd-plain', title: 'Pharmacology Notes' });
  const card = makeCard({ id: 'c-plain', deckId: 'd-plain', front: 'Q', back: 'A' });
  const sourceCol = makeBaseCollection([deck], [card]);

  const { blobBytes } = await buildRushFileArchive({
    collection: sourceCol,
    deckIds: null,
    includeProgress: false,
    readAttachment: async () => null,
  });
  const inspected = await inspectRushFileArchive(blobBytes);
  // Simulate a file without RUSH categorization metadata
  const strippedPayload = {
    ...inspected.payload,
    categorizationMetadata: undefined,
  };
  const { nextCollection } = await applyImportPayloadToCollection({
    existing: makeBaseCollection([]),
    payload: strippedPayload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });

  assert.equal(nextCollection.categorizationMetadata?.records['d-plain'].assignedLevel, 'UNCLASSIFIED');
  assert.equal(nextCollection.categorizationMetadata?.records['d-plain'].source, 'UNCATEGORIZED');
  assert.equal(nextCollection.categories.length, 0);
  const report = buildCollectionAnalyticsReport(nextCollection);
  assert.equal(report.hierarchyRoots.length, 0);
  assert.equal(report.overall.totalCards, 1);
});
