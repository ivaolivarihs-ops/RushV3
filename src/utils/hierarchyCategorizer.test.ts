import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  createDefaultFsrsParameterSet,
  type CardEntity,
  type CategoryEntity,
  type DeckEntity,
  type RushCollection,
} from '../types/rush';
import {
  confirmDeckCategorization,
  formatHierarchyPath,
  reconcileCategorizationMetadata,
  resetDeckCategorizationToAuto,
  setManualDeckCategorization,
  syncDetectedCategoriesIntoCollection,
} from './hierarchyCategorizer';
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

function makeCard(overrides: Partial<CardEntity> & { id: string; deckId: string; front: string; back: string }): CardEntity {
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

test('auto-detects Medical-Surgical Nursing -> Respiratory/Cardiovascular -> Diseases -> Specific Learning Areas', () => {
  const bsnCat: CategoryEntity = {
    id: 'cat-bsn',
    name: 'BSN',
    parentCategoryId: null,
    level: 'PROGRAM',
    description: '',
    colorHex: '#A53860',
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
  };

  const decks: DeckEntity[] = [
    makeDeck({ id: 'd-ms', title: 'Medical-Surgical Nursing', programCategoryId: 'cat-bsn', categoryId: 'cat-bsn' }),
    makeDeck({ id: 'd-resp', title: 'Respiratory', parentDeckId: 'd-ms', programCategoryId: 'cat-bsn' }),
    makeDeck({ id: 'd-asthma', title: 'Asthma', parentDeckId: 'd-resp', programCategoryId: 'cat-bsn' }),
    makeDeck({ id: 'd-asthma-nm', title: 'Nursing Management', parentDeckId: 'd-asthma', programCategoryId: 'cat-bsn' }),
    makeDeck({ id: 'd-asthma-meds', title: 'Medications', parentDeckId: 'd-asthma', programCategoryId: 'cat-bsn' }),
    makeDeck({ id: 'd-copd', title: 'COPD', parentDeckId: 'd-resp', programCategoryId: 'cat-bsn' }),
    makeDeck({ id: 'd-pna', title: 'Pneumonia', parentDeckId: 'd-resp', programCategoryId: 'cat-bsn' }),
    makeDeck({ id: 'd-cv', title: 'Cardiovascular', parentDeckId: 'd-ms', programCategoryId: 'cat-bsn' }),
    makeDeck({ id: 'd-htn', title: 'Hypertension', parentDeckId: 'd-cv', programCategoryId: 'cat-bsn' }),
    makeDeck({ id: 'd-hf', title: 'Heart Failure', parentDeckId: 'd-cv', programCategoryId: 'cat-bsn' }),
  ];

  const meta = reconcileCategorizationMetadata(makeBaseCollection(decks, [], [bsnCat]));

  assert.equal(meta.records['d-ms'].assignedLevel, 'COURSE');
  assert.equal(meta.records['d-resp'].assignedLevel, 'MAJOR_TOPIC');
  assert.equal(meta.records['d-cv'].assignedLevel, 'MAJOR_TOPIC');
  assert.equal(meta.records['d-asthma'].assignedLevel, 'SUBTOPIC');
  assert.equal(meta.records['d-copd'].assignedLevel, 'SUBTOPIC');
  assert.equal(meta.records['d-pna'].assignedLevel, 'SUBTOPIC');
  assert.equal(meta.records['d-htn'].assignedLevel, 'SUBTOPIC');
  assert.equal(meta.records['d-hf'].assignedLevel, 'SUBTOPIC');
  assert.equal(meta.records['d-asthma-nm'].assignedLevel, 'SPECIFIC_LEARNING_AREA');
  assert.equal(meta.records['d-asthma-meds'].assignedLevel, 'SPECIFIC_LEARNING_AREA');

  assert.equal(
    formatHierarchyPath(meta.records['d-asthma-nm']),
    'BSN › Medical-Surgical Nursing › Respiratory › Asthma › Nursing Management',
  );
  assert.equal(
    formatHierarchyPath(meta.records['d-htn']),
    'BSN › Medical-Surgical Nursing › Cardiovascular › Hypertension',
  );
  assert.equal(meta.records['d-htn'].specificLearningArea, null);

  // Decks with a valid existing category are automatically confirmed without prompting
  assert.equal(meta.records['d-ms'].source, 'CONFIRMED');
  assert.ok(meta.records['d-ms'].confirmedAt !== null);
  assert.equal(meta.records['d-resp'].source, 'CONFIRMED');
});

test('skips unsupported levels and never misclassifies diseases as courses or learning areas as major topics', () => {
  const decks: DeckEntity[] = [
    // Standalone disease at root level must stay SUBTOPIC, never promoted to COURSE
    makeDeck({ id: 'd-standalone-asthma', title: 'Asthma' }),
    // Specific learning area nested directly under a Course skips Major Topic and Subtopic
    makeDeck({ id: 'd-course', title: 'Pediatric Nursing' }),
    makeDeck({ id: 'd-direct-meds', title: 'Medications', parentDeckId: 'd-course' }),
    // Ambiguous title whose card content is clearly diagnostic procedures
    makeDeck({ id: 'd-ambig', title: 'Asthma Unit C', parentDeckId: 'd-standalone-asthma' }),
  ];
  const cards: CardEntity[] = [
    makeCard({
      id: 'c-1',
      deckId: 'd-ambig',
      front: 'Which diagnostic test measures FEV1/FVC ratio?',
      back: 'Spirometry and peak expiratory flow monitoring.',
    }),
    makeCard({
      id: 'c-2',
      deckId: 'd-ambig',
      front: 'What ABG finding appears in early acute exacerbation?',
      back: 'Arterial blood gas shows respiratory alkalosis; chest x-ray rules out pneumothorax.',
    }),
  ];

  const meta = reconcileCategorizationMetadata(makeBaseCollection(decks, cards));

  assert.equal(meta.records['d-standalone-asthma'].assignedLevel, 'SUBTOPIC');
  assert.equal(meta.records['d-standalone-asthma'].course, null);
  assert.equal(meta.records['d-standalone-asthma'].majorTopic, null);

  assert.equal(meta.records['d-course'].assignedLevel, 'COURSE');
  // Direct child of a COURSE strictly cascades one level down to MAJOR_TOPIC (no sibling misplacement)
  assert.equal(meta.records['d-direct-meds'].assignedLevel, 'MAJOR_TOPIC');
  assert.equal(meta.records['d-direct-meds'].course?.label, 'Pediatric Nursing');
  assert.equal(meta.records['d-direct-meds'].majorTopic?.label, 'Medications');

  // Direct child of a SUBTOPIC strictly cascades one level down to SPECIFIC_LEARNING_AREA
  assert.equal(meta.records['d-ambig'].assignedLevel, 'SPECIFIC_LEARNING_AREA');
});

test('categorizing a root deck as Program strictly auto-cascades Course -> Major Topic -> Subtopic -> Specific Learning Area to all subdecks', () => {
  const decks: DeckEntity[] = [
    makeDeck({ id: 'd-root', title: 'Nursing Board Prep' }),
    makeDeck({ id: 'd-c1', title: 'Asthma', parentDeckId: 'd-root' }), // Disease keyword should still become Course under Program!
    makeDeck({ id: 'd-c2', title: 'Medications', parentDeckId: 'd-root' }), // Learning-area keyword should still become Course under Program!
    makeDeck({ id: 'd-mt', title: 'Unit 1 Overview', parentDeckId: 'd-c1' }),
    makeDeck({ id: 'd-st', title: 'Pathophysiology', parentDeckId: 'd-mt' }),
    makeDeck({ id: 'd-sla', title: 'Clinical Scenarios', parentDeckId: 'd-st' }),
    makeDeck({ id: 'd-deep', title: 'Extra Drill', parentDeckId: 'd-sla' }),
  ];

  let collection = makeBaseCollection(decks);
  collection = {
    ...collection,
    categorizationMetadata: setManualDeckCategorization(collection, 'd-root', {
      assignedLevel: 'PROGRAM',
      programLabel: 'Nursing Board Prep',
    }),
  };

  const recs = collection.categorizationMetadata!.records;
  assert.equal(recs['d-root'].assignedLevel, 'PROGRAM');
  assert.equal(recs['d-c1'].assignedLevel, 'COURSE');
  assert.equal(recs['d-c2'].assignedLevel, 'COURSE');
  assert.equal(recs['d-mt'].assignedLevel, 'MAJOR_TOPIC');
  assert.equal(recs['d-st'].assignedLevel, 'SUBTOPIC');
  assert.equal(recs['d-sla'].assignedLevel, 'SPECIFIC_LEARNING_AREA');
  // Deeper levels clamp cleanly at SPECIFIC_LEARNING_AREA
  assert.equal(recs['d-deep'].assignedLevel, 'SPECIFIC_LEARNING_AREA');
  assert.equal(
    formatHierarchyPath(recs['d-sla']),
    'Nursing Board Prep › Asthma › Unit 1 Overview › Pathophysiology › Clinical Scenarios',
  );
});

test('manual overrides and confirmations persist across .rush export/import and missing metadata triggers fallback auto-detection', async () => {
  const decks: DeckEntity[] = [
    makeDeck({ id: 'd-ms', title: 'Medical-Surgical Nursing' }),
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
  collection = {
    ...collection,
    categorizationMetadata: reconcileCategorizationMetadata(collection),
  };

  // Confirm Respiratory and manually override Airway Pearls -> SPECIFIC_LEARNING_AREA with custom path
  collection = {
    ...collection,
    categorizationMetadata: confirmDeckCategorization(collection, 'd-resp'),
  };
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

  assert.equal(collection.categorizationMetadata?.records['d-resp'].source, 'CONFIRMED');
  assert.equal(collection.categorizationMetadata?.records['d-custom'].source, 'MANUAL');
  assert.equal(collection.categorizationMetadata?.records['d-custom'].isManualOverride, true);
  assert.equal(
    formatHierarchyPath(collection.categorizationMetadata?.records['d-custom']),
    'PNLE Review › Medical-Surgical Nursing › Respiratory › Asthma › Medications',
  );

  // Export to .rush archive (verify zero extra sidecar JSON files)
  const { blobBytes, manifest } = await buildRushFileArchive({
    collection,
    deckIds: null,
    includeProgress: true,
    readAttachment: async () => null,
  });

  const zip = await JSZip.loadAsync(blobBytes);
  const jsonFiles = Object.keys(zip.files).filter((k) => k.endsWith('.json')).sort();
  assert.deepEqual(jsonFiles, ['manifest.json', 'payload.json']);
  assert.equal(manifest.classifiedDeckCount, 3);
  assert.equal(manifest.manualOverrideCount, 1);

  // Import onto a fresh device collection and confirm saved manual override & confirmed status are preserved
  const inspected = await inspectRushFileArchive(blobBytes);
  assert.ok(inspected.payload.categorizationMetadata);
  const emptyTarget = makeBaseCollection([]);
  const { nextCollection } = await applyImportPayloadToCollection({
    existing: emptyTarget,
    payload: inspected.payload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });

  assert.equal(nextCollection.categorizationMetadata?.records['d-custom'].source, 'MANUAL');
  assert.equal(nextCollection.categorizationMetadata?.records['d-custom'].isManualOverride, true);
  assert.equal(
    formatHierarchyPath(nextCollection.categorizationMetadata?.records['d-custom']),
    'PNLE Review › Medical-Surgical Nursing › Respiratory › Asthma › Medications',
  );
  assert.equal(nextCollection.categorizationMetadata?.records['d-resp'].source, 'CONFIRMED');

  // Test fallback auto-detection when importing a legacy payload without categorizationMetadata
  const legacyPayload = { ...inspected.payload };
  delete legacyPayload.categorizationMetadata;
  const { nextCollection: legacyRestored } = await applyImportPayloadToCollection({
    existing: makeBaseCollection([]),
    payload: legacyPayload,
    strategy: 'MERGE',
    includeCategorization: true,
    attachmentCount: 0,
  });
  assert.equal(legacyRestored.categorizationMetadata?.records['d-ms'].assignedLevel, 'COURSE');
  assert.equal(legacyRestored.categorizationMetadata?.records['d-resp'].assignedLevel, 'MAJOR_TOPIC');
  assert.equal(legacyRestored.categorizationMetadata?.records['d-custom'].source, 'AUTO');

  // Resetting manual override reverts to auto-detection
  const resetMeta = resetDeckCategorizationToAuto(nextCollection, 'd-custom');
  assert.equal(resetMeta.records['d-custom'].source, 'AUTO');
  assert.equal(resetMeta.records['d-custom'].isManualOverride, false);
});

test('syncDetectedCategoriesIntoCollection persists auto-detected Programs, Courses, and Topics without duplicates or clobbering manual assignments', () => {
  const manualProgram: CategoryEntity = {
    id: 'cat-manual-prog',
    name: 'BSN Honors',
    parentCategoryId: null,
    level: 'PROGRAM',
    description: '',
    colorHex: '#A53860',
    sortOrder: 0,
    isPinned: true,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
  };
  const decks: DeckEntity[] = [
    makeDeck({
      id: 'd-ms',
      title: 'Medical-Surgical Nursing',
      programCategoryId: 'cat-manual-prog',
    }),
    makeDeck({
      id: 'd-resp',
      title: 'Respiratory',
      parentDeckId: 'd-ms',
    }),
    makeDeck({
      id: 'd-asthma',
      title: 'Asthma',
      parentDeckId: 'd-resp',
    }),
  ];
  const initial = makeBaseCollection(decks, [], [manualProgram]);
  const synced1 = syncDetectedCategoriesIntoCollection(initial);

  // Manual program preserved with pin intact; Course and Topic auto-created and linked
  assert.equal(synced1.categories.find((c) => c.id === 'cat-manual-prog')?.isPinned, true);
  const msCourseCat = synced1.categories.find(
    (c) => c.level === 'COURSE' && c.name === 'Medical-Surgical Nursing',
  );
  const respTopicCat = synced1.categories.find(
    (c) => c.level === 'TOPIC' && c.name === 'Respiratory',
  );
  assert.ok(msCourseCat, 'Expected auto-detected Course category to be persisted');
  assert.equal(msCourseCat.parentCategoryId, 'cat-manual-prog');
  assert.ok(respTopicCat, 'Expected auto-detected Topic category to be persisted under its Course');
  assert.equal(respTopicCat.parentCategoryId, msCourseCat.id);

  // Deck foreign keys linked without overwriting manual program override
  const syncedMs = synced1.decks.find((d) => d.id === 'd-ms')!;
  assert.equal(syncedMs.programCategoryId, 'cat-manual-prog');
  assert.equal(syncedMs.courseCategoryId, msCourseCat.id);

  const syncedResp = synced1.decks.find((d) => d.id === 'd-resp')!;
  assert.equal(syncedResp.courseCategoryId, msCourseCat.id);
  assert.equal(syncedResp.topicCategoryId, respTopicCat.id);

  // Running sync a second time is strictly idempotent (zero duplicate categories)
  const synced2 = syncDetectedCategoriesIntoCollection(synced1);
  assert.equal(synced2.categories.length, synced1.categories.length);
});
