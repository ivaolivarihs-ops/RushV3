import test from 'node:test';
import assert from 'node:assert/strict';
import type { CardEntity } from '../types/rush';
import {
  detectMcqChoicesFromFront,
  resolveEffectiveCardType,
  resolveMcqMetadata,
} from './noteCodec';

function makeCard(front: string, overrides: Partial<CardEntity> = {}): CardEntity {
  return {
    id: overrides.id ?? 'mcq-test',
    deckId: overrides.deckId ?? 'deck-1',
    front,
    back: overrides.back ?? 'b',
    notes: overrides.notes ?? '',
    categoryId: null,
    status: 'NEW',
    difficulty: 5,
    stability: 0,
    intervalDays: 0,
    previousIntervalDays: 0,
    learningStepIndex: 0,
    reviewCount: 0,
    correctCount: 0,
    lapses: 0,
    cramDifficulty: 'NONE',
    cramReviewCount: 0,
    lastCramStudiedAt: null,
    sortOrder: 0,
    isFavorite: false,
    dueAt: null,
    lastReviewedAt: null,
    createdAt: 1_750_000_000_000,
    updatedAt: 1_750_000_000_000,
    deletedAt: null,
    cardType: overrides.cardType ?? 'BASIC',
    typeMetadataJson: overrides.typeMetadataJson ?? null,
  };
}

test('detects uppercase, lowercase, punctuated, and colon answer formats (3+ choices)', () => {
  const cases: Array<[string, string, string[]]> = [
    ['Uppercase A. B. C.', 'Question?\nA. One\nB. Two\nC. Three', ['A', 'B', 'C']],
    ['Lowercase a. b. c.', 'Which of the following is a sign of hypoglycemia?\n\na. Bradycardia\nb. Sweating\nc. Increased blood glucose', ['A', 'B', 'C']],
    ['Uppercase A) B) C)', 'Stem:\nA) Alpha\nB) Beta\nC) Gamma', ['A', 'B', 'C']],
    ['Lowercase a) b) c)', 'Stem:\na) Alpha\nb) Beta\nc) Gamma', ['A', 'B', 'C']],
    ['Uppercase A: B: C:', 'Stem:\nA: Sample\nB: Sample\nC: Sample', ['A', 'B', 'C']],
    ['Lowercase a: b: c:', 'Stem:\na: Sample\nb: Sample\nc: Sample', ['A', 'B', 'C']],
    ['A.Sample / B.Sample / C.Sample', 'Stem:\nA.Sample\nB.Sample\nC.Sample', ['A', 'B', 'C']],
    ['a.Sample / b.Sample / c.Sample', 'Stem:\na.Sample\nb.Sample\nc.Sample', ['A', 'B', 'C']],
    ['A)Sample / B)Sample / C)Sample', 'Stem:\nA)Sample\nB)Sample\nC)Sample', ['A', 'B', 'C']],
    ['Inconsistent spacing', 'Stem?\n  a.   First\nb.Second\n\n c.\tThird  ', ['A', 'B', 'C']],
  ];

  for (const [name, front, expectedLabels] of cases) {
    const detected = detectMcqChoicesFromFront(front);
    assert.ok(detected, `${name} should detect as MCQ`);
    assert.deepEqual(detected.choices.map((c) => c.label), expectedLabels, name);
    assert.equal(resolveEffectiveCardType(makeCard(front)), 'MULTIPLE_CHOICE', name);
  }
});

test('detects bare space-separated and compact glued formats without punctuation', () => {
  const cases: Array<[string, string]> = [
    ['Uppercase without periods', 'Pick one:\nA Sample choice\nB Sample choice\nC Sample choice'],
    ['Lowercase without periods', 'Pick one:\na Sample choice\nb Sample choice\nc Sample choice'],
    ['Glued lowercase aSample', 'Pick one:\naSample choice\nbSample choice\ncSample choice'],
    ['Glued uppercase ASample', 'Pick one:\nASample choice\nBSample choice\nCSample choice'],
    ['Two-column bare layout', 'Pick one:\na Fever   d Pupil\nb Oriented   e Posturing\nc Narrowing'],
  ];

  for (const [name, front] of cases) {
    const detected = detectMcqChoicesFromFront(front);
    assert.ok(detected, `${name} should detect as MCQ`);
    assert.ok(detected.choices.length >= 3, name);
    assert.equal(resolveEffectiveCardType(makeCard(front)), 'MULTIPLE_CHOICE', name);
  }
});

test('supports A-C, A-E, A-H, and A-J option sets without requiring D', () => {
  const ac = detectMcqChoicesFromFront('Q?\na. 1\nb. 2\nc. 3');
  assert.deepEqual(ac?.choices.map((c) => c.label), ['A', 'B', 'C']);

  const ae = detectMcqChoicesFromFront('Q?\na. 1\nb. 2\nc. 3\nd. 4\ne. 5');
  assert.deepEqual(ae?.choices.map((c) => c.label), ['A', 'B', 'C', 'D', 'E']);

  const ah = detectMcqChoicesFromFront('Q?\nA. 1\nB. 2\nC. 3\nD. 4\nE. 5\nF. 6\nG. 7\nH. 8');
  assert.equal(ah?.choices.length, 8);

  const aj = detectMcqChoicesFromFront('Q?\nA. 1\nB. 2\nC. 3\nD. 4\nE. 5\nF. 6\nG. 7\nH. 8\nI. 9\nJ. 10');
  assert.equal(aj?.choices.length, 10);
});

test('detects same-line options, two-column ICP SATA nursing example, and long clinical stems', () => {
  const sameLine = detectMcqChoicesFromFront('Which is correct? A. First B. Second C. Third');
  assert.ok(sameLine);
  assert.deepEqual(sameLine.choices.map((c) => c.label), ['A', 'B', 'C']);

  const icp = `The nurse is monitoring a patient for increased ICP following a head injury. What are manifestations of increased
ICP (select all that apply)?
a. Fever d. Right pupil dilated greater than left pupil
b. Oriented to name only e. Decorticate posturing to painful stimulus
c. Narrowing pulse pressure`;
  const icpDetected = detectMcqChoicesFromFront(icp);
  assert.ok(icpDetected, 'ICP two-column SATA example must be detected as MCQ');
  assert.deepEqual(icpDetected.choices, [
    { label: 'A', text: 'Fever' },
    { label: 'B', text: 'Oriented to name only' },
    { label: 'C', text: 'Narrowing pulse pressure' },
    { label: 'D', text: 'Right pupil dilated greater than left pupil' },
    { label: 'E', text: 'Decorticate posturing to painful stimulus' },
  ]);
  assert.ok(icpDetected.question.includes('ICP (select all that apply)?'));

  const stemWithAbbrev = `A patient receives medication at 8 a.m. and b.i.d. Which finding requires priority follow-up?
a. Mild nausea
b. Airway stridor
c. Fatigue`;
  const abbrevDetected = detectMcqChoicesFromFront(stemWithAbbrev);
  assert.ok(abbrevDetected);
  assert.deepEqual(abbrevDetected.choices.map((c) => c.label), ['A', 'B', 'C']);
  assert.equal(abbrevDetected.choices[1].text, 'Airway stridor');

  // Back answer extraction supports lowercase and "Answer:" prefix
  const meta = resolveMcqMetadata(makeCard(stemWithAbbrev, { back: 'Answer: b) Airway stridor' }));
  assert.equal(meta?.correctLabel, 'B');
});

test('prevents false positives on 2 choices, skipped labels, prose, abbreviations, words, and preserves manual overrides', () => {
  const nonMcqs: Array<[string, string]> = [
    ['Only two choices', 'Pick one:\nA. First\nB. Second'],
    ['Skipped label A/B/D', 'Pick one:\nA. First\nB. Second\nD. Fourth'],
    ['Ordinary flashcard mentioning A, B, C', 'What are vitamins A, B, and C known for in nutrition?'],
    ['Medical prose with lowercase a, b, c', 'Patients may exhibit (a) fever, (b) cough, and (c) dyspnea during infection.'],
    ['Section references in prose', 'In section a. review anatomy. In section b. review physiology. In section c. review pharmacology.'],
    ['Empty markers', 'Name three vitamins: A. B. C.'],
    ['Words starting with A/B/C', 'Apple\nBanana\nCherry'],
    ['Acronyms starting with A/B/C', 'ARDS\nBNP\nCOPD'],
    ['Unrelated sentences starting with A', 'A patient has chest pain.\nBeta blockers lower heart rate.\nCardiac output depends on preload.'],
    ['Abbreviations in explanation', 'Give meds at 8 a.m. and b.i.d. per protocol, checking c.b.c. weekly.'],
  ];

  for (const [name, front] of nonMcqs) {
    assert.equal(detectMcqChoicesFromFront(front), null, `${name} must NOT detect as MCQ`);
    assert.equal(resolveEffectiveCardType(makeCard(front)), 'BASIC', name);
  }

  // Rationale on back/notes containing a/b/c never turns a normal flashcard into MCQ
  const rationaleCard = makeCard('Define Cushing triad.', {
    back: 'a. Hypertension\nb. Bradycardia\nc. Irregular respirations',
    notes: 'Classic sign of increased ICP.',
  });
  assert.equal(resolveEffectiveCardType(rationaleCard), 'BASIC');

  // Manual override strictly preserved even when front is a valid MCQ
  const overriddenBasic = makeCard('Pick one:\na. One\nb. Two\nc. Three', {
    cardType: 'BASIC',
    typeMetadataJson: JSON.stringify({ manualOverride: true }),
  });
  assert.equal(resolveEffectiveCardType(overriddenBasic), 'BASIC');
});
