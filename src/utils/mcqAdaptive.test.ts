import test from 'node:test';
import assert from 'node:assert/strict';
import type { CardEntity, ReviewHistoryEntity } from '../types/rush';
import {
  applyCardRevertToQueue,
  applyMcqChoiceTap,
  applyReversibleReviewRedo,
  applyReversibleReviewRollback,
  computeChoiceFingerprint,
  decodeSelectedLabels,
  detectSataQuestion,
  encodeSelectedLabels,
  ensureStableChoices,
  findLatestRedoableTransactionIndex,
  findLatestRevertibleTransactionIndex,
  formatProvenanceLabel,
  parseCardTypeMetadataSafe,
  reconcileChoicesAndEvidence,
  recordStudentJudgmentInMetadata,
  resolveAnswerIndicatorState,
  resolveAnswerProvenance,
  resolveEffectiveMultiSelect,
  toggleSelectedChoice,
  type ReversibleReviewTransaction,
} from './mcqAdaptive';
import { scheduleRecallCard } from './recallScheduler';

function makeMcqCard(overrides: Partial<CardEntity> = {}): CardEntity {
  return {
    id: overrides.id ?? 'card-mcq-1',
    deckId: overrides.deckId ?? 'deck-1',
    front: overrides.front ?? 'Which intervention is priority?\nA. Assess airway\nB. Call family\nC. Offer food',
    back: overrides.back ?? 'Assess airway first (ABCs).',
    notes: overrides.notes ?? 'Always ABC.',
    categoryId: null,
    cardType: overrides.cardType ?? 'MULTIPLE_CHOICE',
    typeMetadataJson: overrides.typeMetadataJson ?? null,
    isFavorite: false,
    cramDifficulty: overrides.cramDifficulty ?? 'NONE',
    cramReviewCount: overrides.cramReviewCount ?? 0,
    lastCramStudiedAt: overrides.lastCramStudiedAt ?? null,
    status: overrides.status ?? 'NEW',
    difficulty: overrides.difficulty ?? 5,
    stability: overrides.stability ?? 0,
    intervalDays: overrides.intervalDays ?? 0,
    previousIntervalDays: overrides.previousIntervalDays ?? 0,
    learningStepIndex: overrides.learningStepIndex ?? 0,
    reviewCount: overrides.reviewCount ?? 0,
    correctCount: overrides.correctCount ?? 0,
    lapses: overrides.lapses ?? 0,
    lastReviewedAt: overrides.lastReviewedAt ?? null,
    dueAt: overrides.dueAt ?? null,
    sortOrder: 0,
    createdAt: 1_750_000_000_000,
    updatedAt: 1_750_000_000_000,
    deletedAt: null,
  };
}

test('detectSataQuestion detects valid SATA stems and avoids false positives', () => {
  assert.equal(detectSataQuestion('Which findings indicate increased ICP? (SATA)'), true);
  assert.equal(detectSataQuestion('What are manifestations of hypoglycemia? Select all that apply.'), true);
  assert.equal(detectSataQuestion('Select all applicable nursing interventions.'), true);
  assert.equal(detectSataQuestion('Which statements are true? Select all correct answers.'), true);
  assert.equal(detectSataQuestion('Choose all that apply for Digoxin toxicity:'), true);
  assert.equal(detectSataQuestion('Mark all that apply'), true);
  assert.equal(detectSataQuestion('Check all that apply'), true);
  assert.equal(detectSataQuestion('Which labs are abnormal? (select all correct options)'), true);

  // False positive guards
  assert.equal(detectSataQuestion('Which finding is the single priority action?'), false);
  assert.equal(detectSataQuestion('What is the antidote for heparin?'), false);
  assert.equal(detectSataQuestion('Unlike SATA questions, choose the one best answer for this patient.'), false);
  assert.equal(detectSataQuestion('Do not select all that apply here; pick the primary symptom.'), false);
  assert.equal(detectSataQuestion('Remember SATA tips when reviewing pharmacology.'), false);
  assert.equal(detectSataQuestion(''), false);
});

test('resolveEffectiveMultiSelect honors manual override over auto detection', () => {
  assert.equal(resolveEffectiveMultiSelect('Select all that apply', { multiSelectOverride: false }), false);
  assert.equal(resolveEffectiveMultiSelect('Pick one best answer', { multiSelectOverride: true }), true);
  assert.equal(resolveEffectiveMultiSelect('Select all that apply', { multiSelectOverride: null }), true);
  assert.equal(resolveEffectiveMultiSelect('Pick one best answer', undefined), false);
});

test('toggleSelectedChoice & label codec handle single and multi-select deterministically', () => {
  assert.deepEqual(toggleSelectedChoice([], 'B', false), ['B']);
  assert.deepEqual(toggleSelectedChoice(['B'], 'C', false), ['C']);
  assert.deepEqual(toggleSelectedChoice(['C'], 'C', false), []);

  assert.deepEqual(toggleSelectedChoice([], 'C', true), ['C']);
  assert.deepEqual(toggleSelectedChoice(['C'], 'A', true), ['A', 'C']);
  assert.deepEqual(toggleSelectedChoice(['A', 'C'], 'B', true), ['A', 'B', 'C']);
  assert.deepEqual(toggleSelectedChoice(['A', 'B', 'C'], 'B', true), ['A', 'C']);

  assert.equal(encodeSelectedLabels(['c', 'a', 'c']), 'A,C');
  assert.equal(encodeSelectedLabels([]), null);
  assert.deepEqual(decodeSelectedLabels('C, A'), ['A', 'C']);
  assert.deepEqual(decodeSelectedLabels('B'), ['B']);
  assert.deepEqual(decodeSelectedLabels(null), []);
});

test('single-select adaptive evidence records Right/Wrong cleanly, never infers other choices, never fabricates when unselected', () => {
  const choices = [
    { label: 'A', text: 'Assess airway' },
    { label: 'B', text: 'Call family' },
    { label: 'C', text: 'Offer food' },
  ];
  const card = makeMcqCard();

  // Unselected judgment MUST NOT fabricate any choice evidence
  const afterUnselected = recordStudentJudgmentInMetadata(card, 'Priority?', choices, [], 'WRONG', false, 1000);
  const parsedUnselected = parseCardTypeMetadataSafe(afterUnselected);
  assert.equal(parsedUnselected.mcq?.studentEvidence?.totalUnselectedJudgments, 1);
  assert.equal(Object.keys(parsedUnselected.mcq?.studentEvidence?.singleByKey ?? {}).length, 0);
  assert.equal(resolveAnswerProvenance(parsedUnselected.mcq!, false), 'UNRESOLVED');

  // Wrong on B must NOT mark A or C as correct
  const card2 = { ...card, typeMetadataJson: afterUnselected };
  const afterWrongB = recordStudentJudgmentInMetadata(card2, 'Priority?', choices, ['B'], 'WRONG', false, 2000);
  const parsedWrongB = parseCardTypeMetadataSafe(afterWrongB);
  const singleEntries = Object.values(parsedWrongB.mcq?.studentEvidence?.singleByKey ?? {});
  assert.equal(singleEntries.length, 1);
  assert.equal(singleEntries[0].wrongCount, 1);
  assert.equal(singleEntries[0].rightCount, 0);
  assert.equal(resolveAnswerProvenance(parsedWrongB.mcq!, false), 'UNRESOLVED');

  // Right on A records student evidence (NEVER labeled medically verified)
  const card3 = { ...card, typeMetadataJson: afterWrongB };
  const afterRightA = recordStudentJudgmentInMetadata(card3, 'Priority?', choices, ['A'], 'RIGHT', false, 3000);
  const parsedRightA = parseCardTypeMetadataSafe(afterRightA);
  assert.equal(resolveAnswerProvenance(parsedRightA.mcq!, false), 'STUDENT_EVIDENCE');
  assert.equal(formatProvenanceLabel('STUDENT_EVIDENCE'), 'Student-Reported Evidence');

  // Conflicting feedback on A flips status to CONFLICTING without overwriting imported key
  const card4 = { ...card, typeMetadataJson: afterRightA };
  const afterConflict = recordStudentJudgmentInMetadata(card4, 'Priority?', choices, ['A'], 'WRONG', false, 4000);
  const parsedConflict = parseCardTypeMetadataSafe(afterConflict);
  assert.equal(parsedConflict.mcq?.studentEvidence?.derivedStatus, 'CONFLICTING');
  assert.equal(resolveAnswerProvenance(parsedConflict.mcq!, false), 'CONFLICTING');
});

test('multi-select (SATA) evidence tracks combinations separately from single-select', () => {
  const choices = [
    { label: 'A', text: 'Fever' },
    { label: 'B', text: 'Oriented' },
    { label: 'C', text: 'Decorticate posturing' },
  ];
  const card = makeMcqCard({ front: 'Signs of increased ICP? (SATA)' });

  const json1 = recordStudentJudgmentInMetadata(card, 'Signs of increased ICP? (SATA)', choices, ['A', 'C'], 'RIGHT', true, 1000);
  const parsed1 = parseCardTypeMetadataSafe(json1);
  assert.equal(Object.keys(parsed1.mcq?.studentEvidence?.singleByKey ?? {}).length, 0);
  assert.equal(Object.keys(parsed1.mcq?.studentEvidence?.multiByCombo ?? {}).length, 1);
  assert.equal(parsed1.mcq?.studentEvidence?.derivedStatus, 'STUDENT_EVIDENCE');

  // Different wrong combo does not corrupt winning combo
  const json2 = recordStudentJudgmentInMetadata(
    { ...card, typeMetadataJson: json1 },
    'Signs of increased ICP? (SATA)',
    choices,
    ['A', 'B'],
    'WRONG',
    true,
    2000,
  );
  const parsed2 = parseCardTypeMetadataSafe(json2);
  assert.equal(Object.keys(parsed2.mcq?.studentEvidence?.multiByCombo ?? {}).length, 2);
  assert.equal(parsed2.mcq?.studentEvidence?.derivedStatus, 'STUDENT_EVIDENCE');
});

test('reordering preserves choice evidence while editing or removing invalidates ONLY affected evidence', () => {
  const originalChoices = ensureStableChoices([
    { label: 'A', text: 'Assess airway' },
    { label: 'B', text: 'Call family' },
    { label: 'C', text: 'Offer food' },
  ]);
  const card = makeMcqCard({
    typeMetadataJson: JSON.stringify({
      mcq: {
        question: 'Priority?',
        choices: originalChoices,
        correctLabel: '',
        importedCorrectAnswer: 'A',
      },
    }),
  });
  const withA = recordStudentJudgmentInMetadata(card, 'Priority?', originalChoices, ['A'], 'RIGHT', false, 1000);
  const withAB = recordStudentJudgmentInMetadata(
    { ...card, typeMetadataJson: withA },
    'Priority?',
    originalChoices,
    ['B'],
    'WRONG',
    false,
    2000,
  );
  const evidence = parseCardTypeMetadataSafe(withAB).mcq!.studentEvidence!;

  // 1. Reorder A and B -> zero invalidations, both records preserved!
  const reordered = reconcileChoicesAndEvidence(
    originalChoices,
    [
      { label: 'A', text: 'Call family', choiceId: originalChoices[1].choiceId },
      { label: 'B', text: 'Assess airway', choiceId: originalChoices[0].choiceId },
      { label: 'C', text: 'Offer food', choiceId: originalChoices[2].choiceId },
    ],
    evidence,
    false,
  );
  assert.equal(reordered.invalidatedCount, 0);
  assert.equal(Object.keys(reordered.studentEvidence?.singleByKey ?? {}).length, 2);
  assert.equal(reordered.choices[1].choiceId, originalChoices[0].choiceId);

  // 2. Edit B ("Call family" -> "Notify provider") -> ONLY B's evidence invalidated; A stays!
  const edited = reconcileChoicesAndEvidence(
    originalChoices,
    [
      { label: 'A', text: 'Assess airway', choiceId: originalChoices[0].choiceId },
      { label: 'B', text: 'Notify provider', choiceId: originalChoices[1].choiceId },
      { label: 'C', text: 'Offer food', choiceId: originalChoices[2].choiceId },
    ],
    evidence,
    false,
  );
  assert.equal(edited.invalidatedCount, 1);
  assert.ok(edited.studentEvidence?.singleByKey?.[originalChoices[0].choiceId!]);
  assert.equal(edited.studentEvidence?.singleByKey?.[originalChoices[1].choiceId!], undefined);

  // 3. Remove B -> ONLY B's evidence invalidated; A stays!
  const removed = reconcileChoicesAndEvidence(
    originalChoices,
    [
      { label: 'A', text: 'Assess airway', choiceId: originalChoices[0].choiceId },
      { label: 'B', text: 'Offer food', choiceId: originalChoices[2].choiceId },
    ],
    evidence,
    false,
  );
  assert.equal(removed.invalidatedCount, 1);
  assert.ok(removed.studentEvidence?.singleByKey?.[originalChoices[0].choiceId!]);
  assert.equal(computeChoiceFingerprint('  Assess   Airway '), computeChoiceFingerprint('assess airway'));
});

test('full reversible review transaction restores FSRS, adaptive metadata, history, selection, Back visible, and is idempotent', () => {
  const beforeCard = makeMcqCard({
    status: 'NEW',
    difficulty: 5.0,
    stability: 0,
    intervalDays: 0,
    reviewCount: 0,
    correctCount: 0,
    dueAt: null,
  });
  const otherCard = makeMcqCard({ id: 'card-other', reviewCount: 3, correctCount: 3 });

  const choices = [
    { label: 'A', text: 'Assess airway' },
    { label: 'B', text: 'Call family' },
    { label: 'C', text: 'Offer food' },
  ];
  const metaAfterJudge = recordStudentJudgmentInMetadata(beforeCard, 'Priority?', choices, ['A'], 'RIGHT', false, 1000);
  const cardWithEvidence: CardEntity = { ...beforeCard, typeMetadataJson: metaAfterJudge };
  const scheduled = scheduleRecallCard(cardWithEvidence, 'GOOD', 2000);

  const unrelatedLog: ReviewHistoryEntity = {
    id: 'log-other',
    cardId: 'card-other',
    deckId: 'deck-1',
    rating: 'GOOD',
    previousIntervalDays: 1,
    newIntervalDays: 4,
    dueAt: 500_000,
    difficultyAfter: 4.2,
    stabilityAfter: 3.1,
    reviewedAt: 500,
    sessionId: 'prev',
    durationMs: 1200,
    deletedAt: null,
  };
  const createdLog: ReviewHistoryEntity = {
    id: 'log-new',
    cardId: beforeCard.id,
    deckId: 'deck-1',
    rating: 'GOOD',
    previousIntervalDays: 0,
    newIntervalDays: scheduled.intervalDays,
    dueAt: scheduled.dueAt,
    difficultyAfter: scheduled.updatedCard.difficulty,
    stabilityAfter: scheduled.updatedCard.stability,
    reviewedAt: 2000,
    sessionId: 's1',
    durationMs: 1500,
    deletedAt: null,
  };

  const tx: ReversibleReviewTransaction = {
    txId: 'tx-1',
    deckId: 'deck-1',
    parentDeckId: null,
    mode: 'RECALL',
    cardId: beforeCard.id,
    cardIndex: 0,
    previousCompletedCount: 0,
    previousCardSnapshot: beforeCard,
    updatedCardSnapshot: scheduled.updatedCard,
    previousDeckLastStudiedAt: null,
    createdHistoryEntryId: 'log-new',
    replacedHistoryEntryId: null,
    previousSelectedChoices: ['A'],
    previousJudgment: 'RIGHT',
    previousCramEvaluation: null,
    previousCramDifficulty: 'NONE',
    recordedAt: 2000,
  };

  const rolled = applyReversibleReviewRollback(
    tx,
    [scheduled.updatedCard, otherCard],
    [unrelatedLog, createdLog],
    3000,
  );
  assert.equal(rolled.alreadyReverted, false);
  assert.equal(rolled.restoredShowAnswer, true);
  const {
    updatedAt: rolledUpdatedAt,
    fsrsStateUpdatedAt: rolledFsrsUpdatedAt,
    contentUpdatedAt: rolledContentUpdatedAt,
    ...rolledRest
  } = rolled.cards[0];
  const {
    updatedAt: _origUpdatedAt,
    fsrsStateUpdatedAt: _origFsrsUpdatedAt,
    contentUpdatedAt: _origContentUpdatedAt,
    ...beforeRest
  } = beforeCard;
  assert.deepEqual(rolledRest, beforeRest);
  assert.equal(rolledContentUpdatedAt, beforeCard.updatedAt);
  assert.ok(rolledUpdatedAt >= 3000, 'S-01: rollback advances updatedAt so sync preserves undo');
  assert.ok((rolledFsrsUpdatedAt ?? 0) >= 3000, 'S-01: rollback advances fsrsStateUpdatedAt');
  assert.deepEqual(rolled.cards[1], otherCard);
  assert.equal(rolled.reviewHistory.length, 2);
  assert.deepEqual(rolled.reviewHistory[0], unrelatedLog);
  assert.equal(rolled.reviewHistory[1].id, 'log-new');
  assert.equal(rolled.reviewHistory[1].deletedAt, 3000);

  // Idempotency: rolling back the same transaction again is a guaranteed no-op
  tx.revertedAt = 3000;
  const second = applyReversibleReviewRollback(tx, rolled.cards, rolled.reviewHistory, 4000);
  assert.equal(second.alreadyReverted, true);
  assert.deepEqual(second.cards, rolled.cards);
  assert.deepEqual(second.reviewHistory, rolled.reviewHistory);

  // Synced compensating tombstone keeps history row soft-deleted instead of hard-deleting
  const syncedTx: ReversibleReviewTransaction = { ...tx, txId: 'tx-2', synced: true, revertedAt: null };
  const syncedRoll = applyReversibleReviewRollback(
    syncedTx,
    [scheduled.updatedCard, otherCard],
    [unrelatedLog, createdLog],
    5000,
  );
  const tombstoned = syncedRoll.reviewHistory.find((h) => h.id === 'log-new');
  assert.ok(tombstoned);
  assert.equal(tombstoned!.deletedAt, 5000);
});

test('resolveAnswerIndicatorState maps unrevealed/revealed/right/wrong accurately', () => {
  assert.equal(resolveAnswerIndicatorState(false, null), 'UNREVEALED');
  assert.equal(resolveAnswerIndicatorState(false, 'RIGHT'), 'UNREVEALED');
  assert.equal(resolveAnswerIndicatorState(false, 'WRONG'), 'UNREVEALED');
  assert.equal(resolveAnswerIndicatorState(true, null), 'REVEALED_UNRATED');
  assert.equal(resolveAnswerIndicatorState(true, undefined), 'REVEALED_UNRATED');
  assert.equal(resolveAnswerIndicatorState(true, 'RIGHT'), 'RIGHT');
  assert.equal(resolveAnswerIndicatorState(true, 'WRONG'), 'WRONG');
});

test('findLatestRevertibleTransactionIndex isolates scope, mode, filter, and active cards', () => {
  const cardFlash = makeMcqCard({ id: 'card-flash', cardType: 'BASIC', deckId: 'deck-1' });
  const cardMcq1 = makeMcqCard({ id: 'card-mcq-1', cardType: 'MULTIPLE_CHOICE', deckId: 'deck-1' });
  const cardMcq2 = makeMcqCard({ id: 'card-mcq-2', cardType: 'MULTIPLE_CHOICE', deckId: 'deck-1' });
  const makeTx = (overrides: Partial<ReversibleReviewTransaction>): ReversibleReviewTransaction => ({
    txId: overrides.txId ?? 'tx',
    deckId: overrides.deckId ?? 'deck-1',
    parentDeckId: null,
    mode: overrides.mode ?? 'CRAM',
    filter: overrides.filter,
    cardId: overrides.cardId ?? cardMcq1.id,
    cardIndex: overrides.cardIndex ?? 0,
    previousCompletedCount: 0,
    previousCardSnapshot: overrides.previousCardSnapshot ?? cardMcq1,
    updatedCardSnapshot: overrides.updatedCardSnapshot ?? cardMcq1,
    previousDeckLastStudiedAt: null,
    createdHistoryEntryId: null,
    replacedHistoryEntryId: null,
    previousSelectedChoices: [],
    previousJudgment: overrides.previousJudgment ?? null,
    previousCramEvaluation: overrides.previousCramEvaluation ?? null,
    previousCramDifficulty: 'NONE',
    recordedAt: 1000,
    revertedAt: overrides.revertedAt ?? null,
  });

  const stack: ReversibleReviewTransaction[] = [
    makeTx({ txId: 'tx-flash-recall', mode: 'RECALL', filter: 'FLASHCARDS', cardId: cardFlash.id, previousCardSnapshot: cardFlash }),
    makeTx({ txId: 'tx-mcq-cram-1', mode: 'CRAM', filter: 'MCQ', cardId: cardMcq1.id, previousJudgment: null }),
    makeTx({ txId: 'tx-mcq-cram-2', mode: 'CRAM', filter: 'MCQ', cardId: cardMcq2.id, previousJudgment: null, revertedAt: 2000 }),
  ];

  // MCQ Recall must NOT pick up Flashcard Recall or MCQ CRAM transactions
  assert.equal(
    findLatestRevertibleTransactionIndex(stack, {
      scopeDeckIds: new Set(['deck-1']),
      mode: 'RECALL',
      filter: 'MCQ',
      allowedCardIds: new Set([cardMcq1.id, cardMcq2.id]),
    }),
    -1,
  );

  // MCQ CRAM skips already-reverted tx-mcq-cram-2 and returns tx-mcq-cram-1
  assert.equal(
    findLatestRevertibleTransactionIndex(stack, {
      scopeDeckIds: new Set(['deck-1']),
      mode: 'CRAM',
      filter: 'MCQ',
      allowedCardIds: new Set([cardMcq1.id, cardMcq2.id]),
    }),
    1,
  );

  // Other deck scope returns -1
  assert.equal(
    findLatestRevertibleTransactionIndex(stack, {
      scopeDeckIds: new Set(['deck-other']),
      mode: 'CRAM',
      filter: 'MCQ',
      allowedCardIds: new Set([cardMcq1.id]),
    }),
    -1,
  );
});

test('applyCardRevertToQueue restores single card and removes duplicate trailing Recall copy', () => {
  const card1Before = makeMcqCard({ id: 'c1', reviewCount: 0, status: 'NEW' });
  const card1AfterAgain = makeMcqCard({ id: 'c1', reviewCount: 1, status: 'LEARNING' });
  const card2 = makeMcqCard({ id: 'c2', reviewCount: 0, status: 'NEW' });

  // Simulate Recall minute-learning re-queue appending duplicate c1 at the end
  const recallRes = applyCardRevertToQueue([card1AfterAgain, card2, card1AfterAgain], card1Before, 0, 'RECALL');
  assert.equal(recallRes.index, 0);
  assert.equal(recallRes.queue.length, 2);
  assert.deepEqual(recallRes.queue[0], card1Before);
  assert.deepEqual(recallRes.queue[1], card2);

  // Reverting card 2 in CRAM restores ONLY card 2 and leaves card 1 untouched
  const card2Updated = makeMcqCard({ id: 'c2', cramDifficulty: 'DIFFICULT', cramReviewCount: 1 });
  const cramRes = applyCardRevertToQueue([card1AfterAgain, card2Updated], card2, 1, 'CRAM');
  assert.equal(cramRes.index, 1);
  assert.equal(cramRes.queue.length, 2);
  assert.deepEqual(cramRes.queue[0], card1AfterAgain);
  assert.deepEqual(cramRes.queue[1], card2);
});

test('MCQ choice selection transfer and card-level answer indicator remain independent', () => {
  // Single-select replaces the previous selection immediately
  let selected = toggleSelectedChoice([], 'A', false);
  assert.deepEqual(selected, ['A']);
  selected = toggleSelectedChoice(selected, 'C', false);
  assert.deepEqual(selected, ['C']);

  // Card-level answer indicator depends only on reveal/judgment, never on choice selection
  assert.equal(resolveAnswerIndicatorState(false, null), 'UNREVEALED');
  assert.equal(resolveAnswerIndicatorState(true, null), 'REVEALED_UNRATED');
  assert.equal(resolveAnswerIndicatorState(true, 'RIGHT'), 'RIGHT');
  assert.equal(resolveAnswerIndicatorState(true, 'WRONG'), 'WRONG');
});

test('applyMcqChoiceTap locks single-select and SATA selections once revealed', () => {
  // Unlocked: single-select transfers, SATA toggles multiple choices
  const singleBefore = applyMcqChoiceTap(['A'], 'C', false, false);
  assert.deepEqual(singleBefore, ['C']);
  const sataBefore = applyMcqChoiceTap(['A'], 'B', true, false);
  assert.deepEqual(sataBefore, ['A', 'B']);

  // Locked after Show Answer: taps cannot alter or clear selections
  assert.deepEqual(applyMcqChoiceTap(singleBefore, 'A', false, true), ['C']);
  assert.deepEqual(applyMcqChoiceTap(singleBefore, 'C', false, true), ['C']);
  assert.deepEqual(applyMcqChoiceTap(sataBefore, 'B', true, true), ['A', 'B']);
  assert.deepEqual(applyMcqChoiceTap(sataBefore, 'D', true, true), ['A', 'B']);
  assert.deepEqual(applyMcqChoiceTap([], 'A', false, true), []);
});

test('formatProvenanceLabel suppresses Conflicting Evidence and Imported Answer Key without altering status or clinical labels', () => {
  assert.equal(formatProvenanceLabel('CONFLICTING'), '');
  assert.equal(formatProvenanceLabel('IMPORTED_KEY'), '');
  assert.equal(formatProvenanceLabel('MANUALLY_VERIFIED'), 'Manually Verified Key');
  assert.equal(formatProvenanceLabel('STUDENT_EVIDENCE'), 'Student-Reported Evidence');
  assert.equal(formatProvenanceLabel('UNRESOLVED'), 'Unresolved');

  const blockedLabels = ['Imported Answer Key', 'Conflicting Evidence', 'Marked Right', 'Marked Wrong'];
  const allStatuses = ['MANUALLY_VERIFIED', 'IMPORTED_KEY', 'STUDENT_EVIDENCE', 'CONFLICTING', 'UNRESOLVED'] as const;
  for (const status of allStatuses) {
    const label = formatProvenanceLabel(status);
    for (const blocked of blockedLabels) {
      assert.equal(label.includes(blocked), false, `Unexpected blocked label "${blocked}" for status ${status}`);
    }
  }
});

test('applyReversibleReviewRedo and findLatestRedoableTransactionIndex restore multi-step reverted actions in reverse order', () => {
  const card1Before = makeMcqCard({ id: 'card-1', cramDifficulty: 'NONE', reviewCount: 0 });
  const card1Right = makeMcqCard({ id: 'card-1', cramDifficulty: 'NONE', reviewCount: 0, updatedAt: 2000 });
  const card1Wrong = makeMcqCard({ id: 'card-1', cramDifficulty: 'NONE', reviewCount: 0, updatedAt: 3000 });
  const otherCard = makeMcqCard({ id: 'card-2', reviewCount: 2 });

  const txRight: ReversibleReviewTransaction = {
    txId: 'tx-right',
    deckId: 'deck-1',
    parentDeckId: null,
    mode: 'CRAM',
    filter: 'MCQ',
    cardId: card1Before.id,
    cardIndex: 0,
    previousCompletedCount: 0,
    newCompletedCount: 0,
    previousCardSnapshot: card1Before,
    updatedCardSnapshot: card1Right,
    previousDeckLastStudiedAt: null,
    newDeckLastStudiedAt: null,
    createdHistoryEntryId: null,
    createdHistoryEntry: null,
    replacedHistoryEntryId: null,
    previousSelectedChoices: ['C'],
    previousJudgment: null,
    newJudgment: 'RIGHT',
    previousCramEvaluation: null,
    previousCramDifficulty: 'NONE',
    advancesCard: false,
    recordedAt: 2000,
    revertedAt: null,
  };
  const txWrong: ReversibleReviewTransaction = {
    ...txRight,
    txId: 'tx-wrong',
    previousCardSnapshot: card1Right,
    updatedCardSnapshot: card1Wrong,
    previousJudgment: 'RIGHT',
    newJudgment: 'WRONG',
    previousCramEvaluation: 'RIGHT',
    recordedAt: 3000,
    revertedAt: null,
  };

  let stack: ReversibleReviewTransaction[] = [txRight, txWrong];
  const scope = {
    scopeDeckIds: new Set(['deck-1']),
    mode: 'CRAM' as const,
    filter: 'MCQ' as const,
    allowedCardIds: new Set([card1Before.id, otherCard.id]),
  };

  // Initially nothing to redo; latest revertible is tx-wrong (index 1)
  assert.equal(findLatestRedoableTransactionIndex(stack, scope), -1);
  assert.equal(findLatestRevertibleTransactionIndex(stack, scope), 1);

  // Undo #1 (tx-wrong at t=4000) -> card goes back to card1Right; Redo points to tx-wrong
  stack = stack.map((t) => (t.txId === 'tx-wrong' ? { ...t, revertedAt: 4000 } : t));
  assert.equal(findLatestRevertibleTransactionIndex(stack, scope), 0);
  assert.equal(findLatestRedoableTransactionIndex(stack, scope), 1);

  // Undo #2 (tx-right at t=4001) -> card goes back to card1Before; Redo points to tx-right first (most recently undone)
  stack = stack.map((t) => (t.txId === 'tx-right' ? { ...t, revertedAt: 4001 } : t));
  assert.equal(findLatestRevertibleTransactionIndex(stack, scope), -1);
  assert.equal(findLatestRedoableTransactionIndex(stack, scope), 0);

  // Redo #1 re-applies tx-right (card1Right) without modifying otherCard or fsrsStateUpdatedAt (CRAM mode)
  const redo1 = applyReversibleReviewRedo(stack[0], [card1Before, otherCard], [], 5000);
  assert.equal(redo1.alreadyActive, false);
  const {
    updatedAt: r1Updated,
    lastCramStudiedAt: r1CramAt,
    contentUpdatedAt: r1ContentAt,
    ...r1Rest
  } = redo1.cards[0];
  const {
    updatedAt: _c1rUpd,
    lastCramStudiedAt: _c1rCramAt,
    contentUpdatedAt: _c1rContentAt,
    ...c1rRest
  } = card1Right;
  assert.deepEqual(r1Rest, c1rRest);
  assert.equal(r1ContentAt, card1Before.updatedAt);
  assert.ok(r1Updated >= 5000 && (r1CramAt ?? 0) >= 5000);
  assert.equal(redo1.cards[0].fsrsStateUpdatedAt, card1Right.fsrsStateUpdatedAt);
  assert.deepEqual(redo1.cards[1], otherCard);
  stack = stack.map((t) => (t.txId === 'tx-right' ? { ...t, revertedAt: null } : t));

  // Redo #2 now points to tx-wrong (index 1)
  assert.equal(findLatestRedoableTransactionIndex(stack, scope), 1);
  const redo2 = applyReversibleReviewRedo(stack[1], redo1.cards, [], 5001);
  assert.equal(redo2.alreadyActive, false);
  const {
    updatedAt: r2Updated,
    lastCramStudiedAt: r2CramAt,
    contentUpdatedAt: r2ContentAt,
    ...r2Rest
  } = redo2.cards[0];
  const {
    updatedAt: _c1wUpd,
    lastCramStudiedAt: _c1wCramAt,
    contentUpdatedAt: _c1wContentAt,
    ...c1wRest
  } = card1Wrong;
  assert.deepEqual(r2Rest, c1wRest);
  assert.equal(r2ContentAt, card1Before.updatedAt);
  assert.ok(r2Updated >= 5001 && (r2CramAt ?? 0) >= 5001);
  assert.equal(redo2.cards[0].fsrsStateUpdatedAt, card1Wrong.fsrsStateUpdatedAt);
  stack = stack.map((t) => (t.txId === 'tx-wrong' ? { ...t, revertedAt: null } : t));
  assert.equal(findLatestRedoableTransactionIndex(stack, scope), -1);

  // Redoing an already-active transaction is a safe no-op
  const noopRedo = applyReversibleReviewRedo(stack[1], redo2.cards, [], 5002);
  assert.equal(noopRedo.alreadyActive, true);
});

test('applyReversibleReviewRedo restores Recall history entry for both unsynced and synced transactions', () => {
  const beforeCard = makeMcqCard({ id: 'card-rec-1', status: 'NEW', reviewCount: 0 });
  const scheduled = scheduleRecallCard(beforeCard, 'GOOD', 2000);
  const createdLog: ReviewHistoryEntity = {
    id: 'log-rec-1',
    cardId: beforeCard.id,
    deckId: 'deck-1',
    rating: 'GOOD',
    previousIntervalDays: 0,
    newIntervalDays: scheduled.intervalDays,
    dueAt: scheduled.dueAt,
    difficultyAfter: scheduled.updatedCard.difficulty,
    stabilityAfter: scheduled.updatedCard.stability,
    reviewedAt: 2000,
    sessionId: 's1',
    durationMs: 1200,
    deletedAt: null,
  };

  const tx: ReversibleReviewTransaction = {
    txId: 'tx-rec-1',
    deckId: 'deck-1',
    parentDeckId: null,
    mode: 'RECALL',
    filter: 'MCQ',
    cardId: beforeCard.id,
    cardIndex: 0,
    previousCompletedCount: 0,
    newCompletedCount: 1,
    previousCardSnapshot: beforeCard,
    updatedCardSnapshot: scheduled.updatedCard,
    previousDeckLastStudiedAt: null,
    newDeckLastStudiedAt: 2000,
    createdHistoryEntryId: createdLog.id,
    createdHistoryEntry: createdLog,
    replacedHistoryEntryId: null,
    previousSelectedChoices: ['A'],
    previousJudgment: null,
    newJudgment: null,
    previousCramEvaluation: null,
    previousCramDifficulty: 'NONE',
    advancesCard: true,
    recordedAt: 2000,
    synced: false,
    revertedAt: null,
  };

  // Unsynced rollback tombstones history entry; redo keeps tombstone deleted and mints a fresh active UUID
  const rolled = applyReversibleReviewRollback(tx, [scheduled.updatedCard], [createdLog], 3000);
  assert.equal(rolled.reviewHistory.length, 1);
  assert.equal(rolled.reviewHistory[0].deletedAt, 3000);
  const redone = applyReversibleReviewRedo({ ...tx, revertedAt: 3000 }, rolled.cards, rolled.reviewHistory, 4000);
  assert.equal(redone.alreadyActive, false);
  const { updatedAt: redoneUpd, fsrsStateUpdatedAt: redoneFsrs, ...redoneRest } = redone.cards[0];
  const { updatedAt: _schedUpd, fsrsStateUpdatedAt: _schedFsrs, ...schedRest } = scheduled.updatedCard;
  assert.deepEqual(redoneRest, schedRest);
  assert.ok(redoneUpd >= 4000 && (redoneFsrs ?? 0) >= 4000);
  assert.equal(redone.reviewHistory.length, 2);
  assert.equal(redone.reviewHistory[0].id, createdLog.id);
  assert.equal(redone.reviewHistory[0].deletedAt, 3000);
  assert.notEqual(redone.reviewHistory[1].id, createdLog.id);
  assert.equal(redone.reviewHistory[1].deletedAt, null);

  // Synced rollback tombstones history entry; redo keeps tombstone deleted and appends a fresh active entry
  const syncedTx = { ...tx, synced: true };
  const rolledSynced = applyReversibleReviewRollback(syncedTx, [scheduled.updatedCard], [createdLog], 5000);
  assert.equal(rolledSynced.reviewHistory[0].deletedAt, 5000);
  const redoneSynced = applyReversibleReviewRedo(
    { ...syncedTx, revertedAt: 5000 },
    rolledSynced.cards,
    rolledSynced.reviewHistory,
    6000,
  );
  const activeSynced = redoneSynced.reviewHistory.filter((h) => h.deletedAt == null);
  assert.equal(activeSynced.length, 1);
  assert.notEqual(activeSynced[0].id, createdLog.id);
});


