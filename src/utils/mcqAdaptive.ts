import type {
  CardEntity,
  CardTypeMetadata,
  ComboEvidenceRecord,
  ChoiceEvidenceRecord,
  McqChoice,
  McqStudentEvidence,
  AnswerProvenance,
  ReviewHistoryEntity,
  StudyCardFilter,
} from '../types/rush';

export type AnswerIndicatorState = 'UNREVEALED' | 'REVEALED_UNRATED' | 'RIGHT' | 'WRONG';

/**
 * Resolves the card answer indicator state:
 * - Before reveal: UNREVEALED (green)
 * - After reveal, unrated: REVEALED_UNRATED (white)
 * - Rated Right: RIGHT (green)
 * - Rated Wrong: WRONG (red)
 */
export function resolveAnswerIndicatorState(
  isRevealed: boolean,
  judgment: 'RIGHT' | 'WRONG' | null | undefined,
): AnswerIndicatorState {
  if (!isRevealed) return 'UNREVEALED';
  if (judgment === 'RIGHT') return 'RIGHT';
  if (judgment === 'WRONG') return 'WRONG';
  return 'REVEALED_UNRATED';
}

export const MCQ_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const;

/**
 * Deterministic 32-bit FNV-1a hex fingerprint for normalized choice text.
 * Matches Android McqAdaptiveEngine.choiceFingerprint() byte-for-byte.
 */
export function computeChoiceFingerprint(text: string): string {
  const normalized = normalizeChoiceText(text);
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `cf_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function normalizeChoiceText(text: string): string {
  return (text ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function makeStableChoiceId(label: string, text: string, occurrence = 0): string {
  const fp = computeChoiceFingerprint(text);
  const cleanLabel = (label || 'X').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return occurrence > 0 ? `ch_${cleanLabel}_${fp}_${occurrence}` : `ch_${cleanLabel}_${fp}`;
}

/**
 * Ensures every choice has a stable choiceId and content fingerprint while preserving
 * any existing choiceId when its text matches. Reordering preserves IDs cleanly.
 */
export function ensureStableChoices(choices: readonly McqChoice[]): McqChoice[] {
  const seenIds = new Set<string>();
  return choices.map((choice) => {
    const label = (choice.label || '').trim().toUpperCase();
    const text = choice.text ?? '';
    const fp = computeChoiceFingerprint(text);
    const existingId = choice.choiceId?.trim();
    const existingFp = choice.fingerprint?.trim();
    let choiceId: string;
    if (existingId && (!existingFp || existingFp === fp) && !seenIds.has(existingId)) {
      choiceId = existingId;
    } else {
      let occ = 0;
      choiceId = makeStableChoiceId(label, text, occ);
      while (seenIds.has(choiceId)) {
        occ += 1;
        choiceId = makeStableChoiceId(label, text, occ);
      }
    }
    seenIds.add(choiceId);
    return {
      ...choice,
      label,
      text,
      choiceId,
      fingerprint: fp,
    };
  });
}

// Stem-only SATA patterns; deliberately avoid matching negations or explanatory notes.
const SATA_NEGATION_RE = /\b(?:not|never|avoid|unlike|except|instead\s+of|without)\s+(?:a\s+)?(?:sata|select\s+all|choose\s+all|mark\s+all|check\s+all)\b/i;
const SATA_POSITIVE_PATTERNS: readonly RegExp[] = [
  /\(\s*sata\s*\)/i,
  /\bsata\s*[?:.!]*\s*$/i,
  /\bsata\b/i,
  /\bselect\s+all\s+that\s+apply\b/i,
  /\bselect\s+all\s+applicable\b/i,
  /\bselect\s+all\s+(?:of\s+)?(?:the\s+)?correct\s+(?:answers?|options?|choices?|statements?|responses?|findings?|actions?|interventions?)\b/i,
  /\bselect\s+all\s+(?:correct|true|appropriate|priority)\s+(?:answers?|options?|choices?|statements?|responses?|findings?|actions?|interventions?)\b/i,
  /\bchoose\s+all\s+that\s+apply\b/i,
  /\bchoose\s+all\s+(?:of\s+)?(?:the\s+)?correct\s+(?:answers?|options?|choices?|statements?|responses?)\b/i,
  /\bmark\s+all\s+that\s+apply\b/i,
  /\bcheck\s+all\s+that\s+apply\b/i,
  /\bselect\s+more\s+than\s+one\b/i,
  /\bselect\s+all\s+answers\s+that\s+apply\b/i,
];

/**
 * Case-insensitive SATA detection strictly against the question stem.
 * Never scans rationale, Back, or choice text. Defaults to false (single-select) when uncertain.
 */
export function detectSataQuestion(questionStem: string): boolean {
  const stem = (questionStem ?? '').trim();
  if (!stem) return false;
  // Strip any accidental trailing answer lines if unparsed
  const cleaned = stem.replace(/\r\n/g, '\n').trim();
  // Remove explicitly negated SATA mentions (e.g. "Unlike SATA questions, choose one best answer")
  const withoutNegatedMentions = cleaned.replace(
    /\b(?:not|never|avoid|unlike|except|instead\s+of|without)\s+(?:a\s+)?(?:sata(?:\s+questions?)?|select\s+all(?:\s+that\s+apply|\s+applicable)?|choose\s+all(?:\s+that\s+apply)?|mark\s+all(?:\s+that\s+apply)?|check\s+all(?:\s+that\s+apply)?)\b/gi,
    ' ',
  );
  // Explicit single-best-answer wording wins unless a direct parenthetical/trailing SATA directive remains
  if (
    /\b(?:choose|select)\s+(?:the\s+)?(?:one|single)\s+best\s+(?:answer|option|choice)\b/i.test(withoutNegatedMentions) &&
    !/\(\s*select\s+all[^)]*\)/i.test(withoutNegatedMentions) &&
    !/\(\s*sata\s*\)/i.test(withoutNegatedMentions)
  ) {
    return false;
  }
  if (SATA_NEGATION_RE.test(cleaned) && !/\(\s*(?:sata|select\s+all[^)]*)\)/i.test(cleaned)) {
    return SATA_POSITIVE_PATTERNS.some((re) => re.test(withoutNegatedMentions));
  }
  // Guard prose referencing "SATA format" or "SATA study tips" without interrogative/directive framing
  const strippedTips = withoutNegatedMentions.replace(
    /\bsata\s+(?:format|tips?|questions?\s+are|strategy|strategies|pitfalls?)\b/gi,
    ' ',
  );
  return SATA_POSITIVE_PATTERNS.some((re) => re.test(strippedTips));
}

export function resolveEffectiveMultiSelect(
  questionStem: string,
  meta?: Pick<NonNullable<CardTypeMetadata['mcq']>, 'isMultiSelect' | 'multiSelectOverride'> | null,
): boolean {
  if (typeof meta?.multiSelectOverride === 'boolean') {
    return meta.multiSelectOverride;
  }
  if (typeof meta?.isMultiSelect === 'boolean' && meta.isMultiSelect) {
    return true;
  }
  return detectSataQuestion(questionStem);
}

/**
 * Encodes selected choice labels canonically (sorted, unique, uppercase) for storage in
 * single-string fields like CramQuestionStateEntity.selectedChoiceLabel.
 */
export function encodeSelectedLabels(labels: readonly string[]): string | null {
  const unique = Array.from(
    new Set(
      labels
        .map((l) => l.trim().toUpperCase())
        .filter((l) => l.length > 0 && MCQ_LABELS.includes(l as (typeof MCQ_LABELS)[number])),
    ),
  ).sort(
    (a, b) =>
      MCQ_LABELS.indexOf(a as (typeof MCQ_LABELS)[number]) -
      MCQ_LABELS.indexOf(b as (typeof MCQ_LABELS)[number]),
  );
  return unique.length > 0 ? unique.join(',') : null;
}

export function decodeSelectedLabels(raw: string | null | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of raw.split(/[,\s;|]+/)) {
    const upper = token.trim().toUpperCase();
    if (upper && MCQ_LABELS.includes(upper as (typeof MCQ_LABELS)[number]) && !seen.has(upper)) {
      seen.add(upper);
      out.push(upper);
    }
  }
  out.sort(
    (a, b) =>
      MCQ_LABELS.indexOf(a as (typeof MCQ_LABELS)[number]) -
      MCQ_LABELS.indexOf(b as (typeof MCQ_LABELS)[number]),
  );
  return out;
}

export function toggleSelectedChoice(
  current: readonly string[],
  label: string,
  isMultiSelect: boolean,
): string[] {
  const clean = label.trim().toUpperCase();
  if (!clean) return [...current];
  if (!isMultiSelect) {
    return current.length === 1 && current[0] === clean ? [] : [clean];
  }
  const set = new Set(current.map((c) => c.trim().toUpperCase()).filter(Boolean));
  if (set.has(clean)) set.delete(clean);
  else set.add(clean);
  return Array.from(set).sort(
    (a, b) =>
      MCQ_LABELS.indexOf(a as (typeof MCQ_LABELS)[number]) -
      MCQ_LABELS.indexOf(b as (typeof MCQ_LABELS)[number]),
  );
}

export function buildComboKey(choiceIds: readonly string[]): string {
  return Array.from(new Set(choiceIds.map((id) => id.trim()).filter(Boolean)))
    .sort()
    .join('|');
}

function deriveEvidenceStatus(
  evidence: McqStudentEvidence,
  isMultiSelect: boolean,
  referenceLabels?: readonly string[] | null,
  choices?: readonly McqChoice[],
): 'STUDENT_EVIDENCE' | 'UNRESOLVED' | 'CONFLICTING' {
  if (isMultiSelect) {
    const combos = Object.values(evidence.multiByCombo ?? {});
    if (combos.length === 0) return 'UNRESOLVED';
    const hasMixedCombo = combos.some((c) => c.rightCount > 0 && c.wrongCount > 0);
    if (hasMixedCombo) return 'CONFLICTING';
    const positiveCombos = combos.filter((c) => c.rightCount > c.wrongCount);
    if (positiveCombos.length > 1) return 'CONFLICTING';
    if (positiveCombos.length === 1 && referenceLabels && referenceLabels.length > 0 && choices) {
      const refIds = choices
        .filter((ch) => referenceLabels.includes(ch.label.toUpperCase()))
        .map((ch) => ch.choiceId ?? '')
        .filter(Boolean);
      const refKey = buildComboKey(refIds);
      if (refKey && positiveCombos[0].comboKey !== refKey) {
        return 'CONFLICTING';
      }
    }
    return positiveCombos.length === 1 ? 'STUDENT_EVIDENCE' : 'UNRESOLVED';
  }

  const singles = Object.values(evidence.singleByKey ?? {});
  if (singles.length === 0) return 'UNRESOLVED';
  const hasMixed = singles.some((s) => s.rightCount > 0 && s.wrongCount > 0);
  if (hasMixed) return 'CONFLICTING';
  const positiveChoices = singles.filter((s) => s.rightCount > s.wrongCount);
  if (positiveChoices.length > 1) return 'CONFLICTING';
  if (positiveChoices.length === 1 && referenceLabels && referenceLabels.length > 0 && choices) {
    const matchedChoice = choices.find((ch) => ch.choiceId === positiveChoices[0].choiceId);
    if (matchedChoice && !referenceLabels.includes(matchedChoice.label.toUpperCase())) {
      return 'CONFLICTING';
    }
  }
  return positiveChoices.length === 1 ? 'STUDENT_EVIDENCE' : 'UNRESOLVED';
}

/**
 * Computes the overall provenance status while keeping imported/manual keys strictly
 * separate from student-reported evidence (never labels student evidence as medically verified).
 */
export function resolveAnswerProvenance(
  mcq: NonNullable<CardTypeMetadata['mcq']>,
  isMultiSelect: boolean,
): AnswerProvenance {
  const manualLabels = (mcq.manuallyVerifiedLabels ?? []).filter(Boolean);
  const importedLabels =
    mcq.importedCorrectLabels && mcq.importedCorrectLabels.length > 0
      ? mcq.importedCorrectLabels
      : [];
  const hasImportedKey = Boolean(mcq.importedCorrectAnswer?.trim() || importedLabels.length > 0);

  const evidence = mcq.studentEvidence;
  const studentStatus = evidence
    ? deriveEvidenceStatus(
        evidence,
        isMultiSelect,
        manualLabels.length > 0 ? manualLabels : importedLabels,
        mcq.choices,
      )
    : 'UNRESOLVED';

  if (studentStatus === 'CONFLICTING') return 'CONFLICTING';
  if (manualLabels.length > 0) return 'MANUALLY_VERIFIED';
  if (hasImportedKey) return 'IMPORTED_KEY';
  if (studentStatus === 'STUDENT_EVIDENCE') return 'STUDENT_EVIDENCE';
  return 'UNRESOLVED';
}

export function formatProvenanceLabel(status: AnswerProvenance): string {
  switch (status) {
    case 'MANUALLY_VERIFIED':
      return 'Manually Verified Key';
    case 'IMPORTED_KEY':
      // Do not display auto-generated "Imported Answer Key" metadata labels in the rationale header.
      return '';
    case 'STUDENT_EVIDENCE':
      return 'Student-Reported Evidence';
    case 'CONFLICTING':
      // Do not display auto-generated "Conflicting Evidence" labels in the rationale header.
      return '';
    case 'UNRESOLVED':
    default:
      return 'Unresolved';
  }
}

export function applyMcqChoiceTap(
  current: string[],
  tappedLabel: string,
  isMultiSelect: boolean,
  isRevealed: boolean,
): string[] {
  if (isRevealed) return current;
  return toggleSelectedChoice(current, tappedLabel, isMultiSelect);
}

export function parseCardTypeMetadataSafe(rawJson: string | null | undefined): CardTypeMetadata {
  if (!rawJson || !rawJson.trim()) return {};
  try {
    const parsed = JSON.parse(rawJson) as CardTypeMetadata;
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // ignore malformed metadata
  }
  return {};
}

/**
 * Records silent offline student Right/Wrong evidence inside CardEntity.typeMetadataJson.
 * - Never mutates original card.front, card.back, card.notes, importedCorrectAnswer, or FSRS fields.
 * - Wrong never implies another choice is correct.
 * - Pressing Right/Wrong with NO selected choices does NOT fabricate choice evidence.
 * - Single-select and multi-select (SATA) evidence are tracked separately.
 */
export function recordStudentJudgmentInMetadata(
  card: Pick<CardEntity, 'front' | 'back' | 'notes' | 'typeMetadataJson'>,
  fallbackQuestion: string,
  fallbackChoices: readonly McqChoice[],
  selectedLabels: readonly string[],
  judgment: 'RIGHT' | 'WRONG',
  isMultiSelect: boolean,
  nowMs = Date.now(),
): string {
  const existingEnvelope = parseCardTypeMetadataSafe(card.typeMetadataJson);
  const existingMcq = existingEnvelope.mcq;
  const rawChoices =
    existingMcq?.choices && existingMcq.choices.length >= 2
      ? existingMcq.choices
      : fallbackChoices;
  const stableChoices = ensureStableChoices(rawChoices);
  const byLabel = new Map(stableChoices.map((c) => [c.label.toUpperCase(), c]));

  const cleanSelected = Array.from(
    new Set(selectedLabels.map((l) => l.trim().toUpperCase()).filter((l) => byLabel.has(l))),
  );
  const selectedChoices = cleanSelected.map((l) => byLabel.get(l)!);

  const prevEvidence: McqStudentEvidence = existingMcq?.studentEvidence ?? {};
  const singleByKey: Record<string, ChoiceEvidenceRecord> = { ...(prevEvidence.singleByKey ?? {}) };
  const multiByCombo: Record<string, ComboEvidenceRecord> = { ...(prevEvidence.multiByCombo ?? {}) };

  let totalRightJudgments = prevEvidence.totalRightJudgments ?? 0;
  let totalWrongJudgments = prevEvidence.totalWrongJudgments ?? 0;
  let totalUnselectedJudgments = prevEvidence.totalUnselectedJudgments ?? 0;

  if (judgment === 'RIGHT') totalRightJudgments += 1;
  else totalWrongJudgments += 1;

  if (selectedChoices.length === 0) {
    // Do NOT fabricate choice evidence when student judged without selecting any option.
    totalUnselectedJudgments += 1;
  } else if (isMultiSelect) {
    const choiceIds = selectedChoices.map((c) => c.choiceId!).sort();
    const fingerprints = selectedChoices.map((c) => c.fingerprint!);
    const comboKey = buildComboKey(choiceIds);
    const prevCombo = multiByCombo[comboKey];
    multiByCombo[comboKey] = {
      comboKey,
      choiceIds,
      fingerprints,
      rightCount: (prevCombo?.rightCount ?? 0) + (judgment === 'RIGHT' ? 1 : 0),
      wrongCount: (prevCombo?.wrongCount ?? 0) + (judgment === 'WRONG' ? 1 : 0),
      lastMarkedAt: nowMs,
      lastOutcome: judgment,
    };
  } else {
    // Single-select: record strictly on the single chosen choice.
    const chosen = selectedChoices[0];
    const cid = chosen.choiceId!;
    const fp = chosen.fingerprint!;
    const prev = singleByKey[cid];
    const sameFp = !prev || prev.fingerprint === fp;
    singleByKey[cid] = {
      choiceId: cid,
      fingerprint: fp,
      rightCount: (sameFp ? prev?.rightCount ?? 0 : 0) + (judgment === 'RIGHT' ? 1 : 0),
      wrongCount: (sameFp ? prev?.wrongCount ?? 0 : 0) + (judgment === 'WRONG' ? 1 : 0),
      lastMarkedAt: nowMs,
      lastOutcome: judgment,
    };
  }

  const nextEvidence: McqStudentEvidence = {
    singleByKey,
    multiByCombo,
    totalRightJudgments,
    totalWrongJudgments,
    totalUnselectedJudgments,
    lastJudgedAt: nowMs,
  };

  // Preserve original imported key separately from student evidence (supporting both correctLabel and Android correctAnswer)
  const existingCanonicalCorrect =
    existingMcq?.correctLabel?.trim().toUpperCase() ||
    existingMcq?.correctAnswer?.trim().toUpperCase() ||
    '';
  const importedCorrectAnswer =
    existingMcq?.importedCorrectAnswer !== undefined
      ? existingMcq.importedCorrectAnswer
      : existingCanonicalCorrect || null;

  const nextMcq: NonNullable<CardTypeMetadata['mcq']> = {
    ...(existingMcq ?? {
      question: fallbackQuestion,
      choices: stableChoices,
      correctLabel: '',
      correctAnswer: null,
      rationale: '',
    }),
    question: existingMcq?.question || fallbackQuestion,
    choices: stableChoices,
    // Keep legacy correctLabel & Android correctAnswer untouched if present; never overwrite with student-learned evidence
    correctLabel: existingCanonicalCorrect,
    correctAnswer: existingCanonicalCorrect || (existingMcq?.correctAnswer ?? null),
    importedCorrectAnswer,
    isMultiSelect,
    studentEvidence: nextEvidence,
  };

  nextEvidence.derivedStatus = deriveEvidenceStatus(
    nextEvidence,
    isMultiSelect,
    nextMcq.manuallyVerifiedLabels?.length ? nextMcq.manuallyVerifiedLabels : nextMcq.importedCorrectLabels,
    stableChoices,
  );
  nextMcq.answerStatus = resolveAnswerProvenance(nextMcq, isMultiSelect);

  return JSON.stringify({
    ...existingEnvelope,
    mcq: nextMcq,
  } satisfies CardTypeMetadata);
}

/**
 * Reconciles adaptive evidence when choices are edited, reordered, or removed in the Card Editor.
 * - Reordering preserves evidence 100% via stable choiceId + content fingerprint.
 * - Editing a choice's text invalidates ONLY evidence referencing that modified choice.
 * - Removing a choice invalidates ONLY evidence referencing the removed choice.
 */
export function reconcileChoicesAndEvidence(
  oldChoices: readonly McqChoice[],
  newChoicesInput: readonly { label: string; text: string; choiceId?: string }[],
  oldEvidence?: McqStudentEvidence | null,
  isMultiSelect = false,
): {
  choices: McqChoice[];
  studentEvidence: McqStudentEvidence | undefined;
  invalidatedCount: number;
} {
  const stableOld = ensureStableChoices(oldChoices);
  const oldById = new Map(stableOld.map((c) => [c.choiceId!, c]));
  const oldByFpPool = new Map<string, McqChoice[]>();
  for (const c of stableOld) {
    const fp = c.fingerprint!;
    const list = oldByFpPool.get(fp);
    if (list) list.push(c);
    else oldByFpPool.set(fp, [c]);
  }

  const claimedOldIds = new Set<string>();
  const usedIds = new Set<string>(oldById.keys());
  const newChoices: McqChoice[] = newChoicesInput.map((input, idx) => {
    const label = (input.label || MCQ_LABELS[idx] || String(idx + 1)).trim().toUpperCase();
    const text = input.text ?? '';
    const fp = computeChoiceFingerprint(text);

    // 1. Same choiceId AND unchanged content fingerprint -> keep exact choiceId (handles reordering)
    if (input.choiceId && !claimedOldIds.has(input.choiceId)) {
      const prev = oldById.get(input.choiceId);
      if (prev && prev.fingerprint === fp) {
        claimedOldIds.add(prev.choiceId!);
        usedIds.add(prev.choiceId!);
        return { label, text, choiceId: prev.choiceId!, fingerprint: fp };
      }
    }

    // 2. Match unclaimed old choice with identical normalized text fingerprint
    const pool = oldByFpPool.get(fp) ?? [];
    const matched = pool.find((c) => !claimedOldIds.has(c.choiceId!));
    if (matched) {
      claimedOldIds.add(matched.choiceId!);
      usedIds.add(matched.choiceId!);
      return { label, text, choiceId: matched.choiceId!, fingerprint: fp };
    }

    // 3. Brand new or modified choice text -> fresh choiceId so stale evidence never transfers
    let occ = 0;
    let freshId = makeStableChoiceId(label, text, occ);
    while (usedIds.has(freshId)) {
      occ += 1;
      freshId = makeStableChoiceId(label, text, occ);
    }
    usedIds.add(freshId);
    return { label, text, choiceId: freshId, fingerprint: fp };
  });

  if (!oldEvidence) {
    return { choices: newChoices, studentEvidence: undefined, invalidatedCount: 0 };
  }

  const survivingIds = new Map(newChoices.map((c) => [c.choiceId!, c.fingerprint!]));
  let invalidatedCount = 0;

  const nextSingle: Record<string, ChoiceEvidenceRecord> = {};
  for (const [cid, rec] of Object.entries(oldEvidence.singleByKey ?? {})) {
    const fp = survivingIds.get(cid);
    if (fp && fp === rec.fingerprint) {
      nextSingle[cid] = rec;
    } else {
      invalidatedCount += 1;
    }
  }

  const nextMulti: Record<string, ComboEvidenceRecord> = {};
  for (const [key, combo] of Object.entries(oldEvidence.multiByCombo ?? {})) {
    const allIntact =
      combo.choiceIds.length > 0 &&
      combo.choiceIds.every((cid, i) => {
        const fp = survivingIds.get(cid);
        const oldFp = combo.fingerprints[i] ?? oldById.get(cid)?.fingerprint;
        return Boolean(fp && (!oldFp || fp === oldFp));
      });
    if (allIntact) {
      nextMulti[key] = combo;
    } else {
      invalidatedCount += 1;
    }
  }

  const nextEvidence: McqStudentEvidence = {
    ...oldEvidence,
    singleByKey: nextSingle,
    multiByCombo: nextMulti,
  };
  nextEvidence.derivedStatus = deriveEvidenceStatus(nextEvidence, isMultiSelect, null, newChoices);

  return {
    choices: newChoices,
    studentEvidence: nextEvidence,
    invalidatedCount,
  };
}

/**
 * Merges MCQ `studentEvidence` independently of card content winners during sync/import
 * or post-edit rollback. Preserves the content winner's question, choices, rationale,
 * and manual/imported keys while reconciling newer student judgment evidence onto the
 * winning choice list (invalidating evidence for any choice whose text changed).
 */
export function mergeMcqStudentEvidencePreservingContent(
  contentWinnerJson: string | null | undefined,
  otherJson: string | null | undefined,
): string | null {
  if (!contentWinnerJson || !contentWinnerJson.trim()) {
    return otherJson ?? null;
  }
  if (!otherJson || !otherJson.trim()) {
    return contentWinnerJson;
  }

  const winnerEnv = parseCardTypeMetadataSafe(contentWinnerJson);
  const otherEnv = parseCardTypeMetadataSafe(otherJson);
  const winnerMcq = winnerEnv.mcq;
  const otherMcq = otherEnv.mcq;
  if (!winnerMcq || !otherMcq) {
    return contentWinnerJson;
  }

  const otherEvidence = otherMcq.studentEvidence;
  if (!otherEvidence) {
    return contentWinnerJson;
  }

  const winnerEvidence = winnerMcq.studentEvidence;
  const winnerTs = winnerEvidence?.lastJudgedAt ?? 0;
  const otherTs = otherEvidence.lastJudgedAt ?? 0;
  const winnerCount =
    (winnerEvidence?.totalRightJudgments ?? 0) + (winnerEvidence?.totalWrongJudgments ?? 0);
  const otherCount =
    (otherEvidence.totalRightJudgments ?? 0) + (otherEvidence.totalWrongJudgments ?? 0);

  const shouldAdoptOtherEvidence =
    !winnerEvidence ||
    otherTs > winnerTs ||
    (otherTs === winnerTs && otherCount > winnerCount);

  if (!shouldAdoptOtherEvidence) {
    return contentWinnerJson;
  }

  const isMultiSelect = Boolean(winnerMcq.isMultiSelect);
  const reconciled = reconcileChoicesAndEvidence(
    otherMcq.choices ?? [],
    winnerMcq.choices ?? [],
    otherEvidence,
    isMultiSelect,
  );
  const mergedMcq: NonNullable<CardTypeMetadata['mcq']> = {
    ...winnerMcq,
    choices: reconciled.choices,
    studentEvidence: reconciled.studentEvidence,
  };
  mergedMcq.answerStatus = resolveAnswerProvenance(mergedMcq, isMultiSelect);

  return JSON.stringify({
    ...winnerEnv,
    mcq: mergedMcq,
  });
}

/**
 * Full Reversible Review Transaction for Web/Desktop.
 * Captures pre-submission FSRS state, adaptive metadata snapshot, review history delta,
 * session position/progress, and selected choices so Revert returns the SAME card with
 * Back STILL VISIBLE and previous choices restored — exactly once.
 */
export interface ReversibleReviewTransaction {
  txId: string;
  deckId: string;
  parentDeckId: string | null;
  mode: 'RECALL' | 'CRAM';
  filter?: StudyCardFilter;
  cardId: string;
  cardIndex: number;
  previousCompletedCount: number;
  newCompletedCount?: number;
  previousCardSnapshot: CardEntity;
  updatedCardSnapshot: CardEntity;
  previousDeckLastStudiedAt: number | null;
  newDeckLastStudiedAt?: number | null;
  createdHistoryEntryId: string | null;
  createdHistoryEntry?: ReviewHistoryEntity | null;
  replacedHistoryEntryId: string | null;
  previousSelectedChoices: string[];
  previousJudgment: 'RIGHT' | 'WRONG' | null;
  newJudgment?: 'RIGHT' | 'WRONG' | null;
  previousCramEvaluation: 'RIGHT' | 'WRONG' | null;
  previousCramDifficulty: CardEntity['cramDifficulty'];
  advancesCard?: boolean;
  /** Optional Cram pass identifier so "Study Again" starts a fresh Revert/Redo scope. */
  sessionPassId?: string;
  recordedAt: number;
  synced?: boolean;
  revertedAt?: number | null;
}

export const MAX_REVIEW_TRANSACTIONS = 50;
export const REVIEW_TX_STORAGE_KEY = 'rush_web_review_tx_v1';

/**
 * Finds the latest un-reverted transaction matching the active study scope, mode,
 * filter (FLASHCARDS vs MCQ), optional Cram pass, and active card set. Returns -1 if none qualifies.
 */
export function findLatestRevertibleTransactionIndex(
  stack: readonly ReversibleReviewTransaction[],
  options: {
    scopeDeckIds?: ReadonlySet<string>;
    mode?: 'RECALL' | 'CRAM';
    filter?: StudyCardFilter;
    allowedCardIds?: ReadonlySet<string>;
    sessionPassId?: string;
  },
): number {
  for (let i = stack.length - 1; i >= 0; i--) {
    const candidate = stack[i];
    if (candidate.revertedAt != null) continue;
    if (options.mode && candidate.mode !== options.mode) continue;
    if (options.scopeDeckIds && !options.scopeDeckIds.has(candidate.deckId)) continue;
    if (options.filter && candidate.filter && candidate.filter !== options.filter) continue;
    if (options.allowedCardIds && !options.allowedCardIds.has(candidate.cardId)) continue;
    if (options.sessionPassId && candidate.sessionPassId !== options.sessionPassId) continue;
    return i;
  }
  return -1;
}

/**
 * Finds the most recently reverted transaction matching the active study scope, mode,
 * filter, optional Cram pass, and active card set so Redo restores undone actions in exact reverse order.
 */
export function findLatestRedoableTransactionIndex(
  stack: readonly ReversibleReviewTransaction[],
  options: {
    scopeDeckIds?: ReadonlySet<string>;
    mode?: 'RECALL' | 'CRAM';
    filter?: StudyCardFilter;
    allowedCardIds?: ReadonlySet<string>;
    sessionPassId?: string;
  },
): number {
  let bestIdx = -1;
  let bestRevertedAt = -1;
  for (let i = 0; i < stack.length; i++) {
    const candidate = stack[i];
    if (candidate.revertedAt == null) continue;
    if (options.mode && candidate.mode !== options.mode) continue;
    if (options.scopeDeckIds && !options.scopeDeckIds.has(candidate.deckId)) continue;
    if (options.filter && candidate.filter && candidate.filter !== options.filter) continue;
    if (options.allowedCardIds && !options.allowedCardIds.has(candidate.cardId)) continue;
    if (options.sessionPassId && candidate.sessionPassId !== options.sessionPassId) continue;
    if (bestIdx === -1 || candidate.revertedAt > bestRevertedAt) {
      bestIdx = i;
      bestRevertedAt = candidate.revertedAt;
    }
  }
  return bestIdx;
}

/**
 * Restores a single reverted card into the active study queue without altering other cards.
 * Also prunes any duplicate trailing copy of that card appended by Recall minute-based re-queuing.
 */
export function applyCardRevertToQueue(
  queue: readonly CardEntity[],
  restoredCard: CardEntity,
  targetIndex: number,
  mode: 'RECALL' | 'CRAM',
): { queue: CardEntity[]; index: number } {
  const safeTarget = Math.max(0, targetIndex);
  const next = [...queue];
  let existingAt = -1;
  if (safeTarget < next.length && next[safeTarget].id === restoredCard.id) {
    existingAt = safeTarget;
  } else {
    for (let i = Math.min(safeTarget, next.length - 1); i >= 0; i--) {
      if (next[i].id === restoredCard.id) {
        existingAt = i;
        break;
      }
    }
    if (existingAt === -1) {
      for (let i = Math.max(0, safeTarget + 1); i < next.length; i++) {
        if (next[i].id === restoredCard.id) {
          existingAt = i;
          break;
        }
      }
    }
  }

  let restoredIdx: number;
  if (existingAt === -1) {
    restoredIdx = Math.min(safeTarget, next.length);
    next.splice(restoredIdx, 0, restoredCard);
  } else {
    next[existingAt] = restoredCard;
    restoredIdx = existingAt;
  }

  if (mode === 'RECALL') {
    for (let i = next.length - 1; i > restoredIdx; i--) {
      if (next[i].id === restoredCard.id) {
        next.splice(i, 1);
      }
    }
  }

  const clampedIndex = Math.max(0, Math.min(restoredIdx, Math.max(0, next.length - 1)));
  return { queue: next, index: clampedIndex };
}

/**
 * Computes the next queue and index when Redo re-applies a single card action.
 * In Recall mode, if Redo advances past the end of the queue and the redone card is
 * a minute-based learning/relearning step within the learn-ahead window, appends it
 * so the student is not prematurely sent to "Session Complete".
 */
export function applyCardRedoToQueue(
  queue: readonly CardEntity[],
  redoneCard: CardEntity,
  targetIndex: number,
  mode: 'RECALL' | 'CRAM',
  advancesCard: boolean,
  learnAheadCutoffMs: number = Number.POSITIVE_INFINITY,
): { queue: CardEntity[]; index: number } {
  const base = applyCardRevertToQueue(queue, redoneCard, targetIndex, mode);
  if (!advancesCard) {
    return base;
  }
  const nextQueue = [...base.queue];
  const nextIndex = Math.min(base.index + 1, nextQueue.length);
  const isMinuteLearning =
    (redoneCard.status === 'LEARNING' || redoneCard.status === 'RELEARNING') &&
    redoneCard.intervalDays < 1.0;
  if (
    mode === 'RECALL' &&
    nextIndex >= nextQueue.length &&
    isMinuteLearning &&
    (redoneCard.dueAt ?? Number.POSITIVE_INFINITY) <= learnAheadCutoffMs
  ) {
    nextQueue.push(redoneCard);
  }
  return { queue: nextQueue, index: nextIndex };
}

function mintRedoneHistoryId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `hist-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface ReviewRevertResult {
  canRevert: boolean;
  alreadyReverted: boolean;
  updatedCards: CardEntity[];
  updatedHistory: ReviewHistoryEntity[];
  updatedDeckLastStudiedAt: { deckId: string; lastStudiedAt: number | null } | null;
  restoredCardIndex: number;
  restoredCompletedCount: number;
  restoredSelectedChoices: string[];
  restoredJudgment: 'RIGHT' | 'WRONG' | null;
  restoredShowAnswer: true;
  remainingStack: ReversibleReviewTransaction[];
}

/**
 * Applies an exactly-once rollback of a single reversible review transaction.
 * Never alters unrelated review history or unrelated cards.
 * Always writes a soft-deleted tombstone (`deletedAt` + `revertedTxId`) for the created
 * history entry so cross-device `.rush` sync cannot resurrect the reverted review, and
 * advances only the mode-appropriate timestamp (`lastCramStudiedAt` for CRAM;
 * `fsrsStateUpdatedAt` for RECALL).
 */
function effectiveCardContentTimestamp(card: CardEntity): number {
  if (card.contentUpdatedAt != null && card.contentUpdatedAt > 0) {
    return card.contentUpdatedAt;
  }
  return card.updatedAt || card.createdAt || 0;
}

export function applyReversibleReviewRollback(
  tx: ReversibleReviewTransaction,
  cards: readonly CardEntity[],
  reviewHistory: readonly ReviewHistoryEntity[],
  nowMs = Date.now(),
): {
  cards: CardEntity[];
  reviewHistory: ReviewHistoryEntity[];
  alreadyReverted: boolean;
  restoredShowAnswer: true;
} {
  if (tx.revertedAt != null) {
    return {
      cards: [...cards],
      reviewHistory: [...reviewHistory],
      alreadyReverted: true,
      restoredShowAnswer: true,
    };
  }

  // Restore ONLY mode-specific pre-submission fields onto the live card so newer content
  // edits or opposite-mode study progress are never clobbered, and advance only the
  // mode-appropriate timestamp so Cram undo never touches fsrsStateUpdatedAt.
  const snap = tx.previousCardSnapshot;
  const snapContentTs = effectiveCardContentTimestamp(snap);
  const nextCards = cards.map((c) => {
    if (c.id !== tx.cardId) return c;
    const nextUpdatedAt = Math.max(nowMs, (c.updatedAt ?? 0) + 1);
    const liveContentTs = effectiveCardContentTimestamp(c);
    const hasNewerContentEdit = liveContentTs > snapContentTs;
    const frozenContentUpdatedAt =
      c.contentUpdatedAt != null && c.contentUpdatedAt > 0 ? c.contentUpdatedAt : liveContentTs;
    if (tx.mode === 'CRAM') {
      return {
        ...c,
        cramDifficulty: snap.cramDifficulty,
        cramReviewCount: snap.cramReviewCount,
        typeMetadataJson: hasNewerContentEdit
          ? mergeMcqStudentEvidencePreservingContent(c.typeMetadataJson, snap.typeMetadataJson)
          : snap.typeMetadataJson,
        contentUpdatedAt: frozenContentUpdatedAt,
        updatedAt: nextUpdatedAt,
        lastCramStudiedAt: Math.max(nowMs, (c.lastCramStudiedAt ?? 0) + 1),
      };
    }
    const cramUnchangedSinceTx =
      c.cramDifficulty === tx.updatedCardSnapshot.cramDifficulty &&
      c.cramReviewCount === tx.updatedCardSnapshot.cramReviewCount &&
      c.lastCramStudiedAt === tx.updatedCardSnapshot.lastCramStudiedAt;
    return {
      ...c,
      status: snap.status,
      difficulty: snap.difficulty,
      stability: snap.stability,
      intervalDays: snap.intervalDays,
      previousIntervalDays: snap.previousIntervalDays,
      learningStepIndex: snap.learningStepIndex,
      reviewCount: snap.reviewCount,
      correctCount: snap.correctCount,
      lapses: snap.lapses,
      lastReviewedAt: snap.lastReviewedAt,
      dueAt: snap.dueAt,
      ...(cramUnchangedSinceTx ? { cramDifficulty: snap.cramDifficulty } : {}),
      typeMetadataJson: hasNewerContentEdit
        ? mergeMcqStudentEvidencePreservingContent(c.typeMetadataJson, snap.typeMetadataJson)
        : snap.typeMetadataJson,
      contentUpdatedAt: frozenContentUpdatedAt,
      updatedAt: nextUpdatedAt,
      fsrsStateUpdatedAt: Math.max(nowMs, (c.fsrsStateUpdatedAt ?? c.lastReviewedAt ?? 0) + 1),
    };
  });

  // Always soft-delete (tombstone) the history entry created by this transaction so
  // monotonic tombstone-wins sync propagates the revert across Android and Web devices.
  let nextHistory: ReviewHistoryEntity[];
  if (tx.createdHistoryEntryId) {
    let foundCreated = false;
    nextHistory = reviewHistory.map((h) => {
      if (h.id === tx.createdHistoryEntryId) {
        foundCreated = true;
        return { ...h, deletedAt: nowMs, revertedTxId: tx.txId } as ReviewHistoryEntity;
      }
      if (tx.replacedHistoryEntryId && h.id === tx.replacedHistoryEntryId) {
        return { ...h, deletedAt: null };
      }
      return h;
    });
    if (!foundCreated && tx.createdHistoryEntry) {
      nextHistory = [
        ...nextHistory,
        { ...tx.createdHistoryEntry, deletedAt: nowMs, revertedTxId: tx.txId } as ReviewHistoryEntity,
      ];
    }
  } else {
    nextHistory = [...reviewHistory];
  }

  return {
    cards: nextCards,
    reviewHistory: nextHistory,
    alreadyReverted: false,
    restoredShowAnswer: true,
  };
}

/**
 * Re-applies a single previously reverted review transaction (Redo).
 * Restores updatedCardSnapshot with mode-appropriate monotonic timestamps, keeps any
 * previously tombstoned reviewHistory row deleted (so tombstone-wins sync stays monotonic),
 * and appends a fresh active ReviewHistoryEntity with a new UUID.
 */
export function applyReversibleReviewRedo(
  tx: ReversibleReviewTransaction,
  cards: readonly CardEntity[],
  reviewHistory: readonly ReviewHistoryEntity[],
  nowMs = Date.now(),
  nextHistoryId?: string,
): {
  cards: CardEntity[];
  reviewHistory: ReviewHistoryEntity[];
  alreadyActive: boolean;
  redoneHistoryEntryId: string | null;
  redoneHistoryEntry: ReviewHistoryEntity | null;
} {
  if (tx.revertedAt == null) {
    return {
      cards: [...cards],
      reviewHistory: [...reviewHistory],
      alreadyActive: true,
      redoneHistoryEntryId: tx.createdHistoryEntryId,
      redoneHistoryEntry: tx.createdHistoryEntry ?? null,
    };
  }

  const snap = tx.updatedCardSnapshot;
  const snapContentTs = effectiveCardContentTimestamp(snap);
  const nextCards = cards.map((c) => {
    if (c.id !== tx.cardId) return c;
    const nextUpdatedAt = Math.max(nowMs, (c.updatedAt ?? 0) + 1);
    const liveContentTs = effectiveCardContentTimestamp(c);
    const hasNewerContentEdit = liveContentTs > snapContentTs;
    const frozenContentUpdatedAt =
      c.contentUpdatedAt != null && c.contentUpdatedAt > 0 ? c.contentUpdatedAt : liveContentTs;
    if (tx.mode === 'CRAM') {
      return {
        ...c,
        cramDifficulty: snap.cramDifficulty,
        cramReviewCount: snap.cramReviewCount,
        typeMetadataJson: hasNewerContentEdit
          ? mergeMcqStudentEvidencePreservingContent(c.typeMetadataJson, snap.typeMetadataJson)
          : snap.typeMetadataJson,
        contentUpdatedAt: frozenContentUpdatedAt,
        updatedAt: nextUpdatedAt,
        lastCramStudiedAt: Math.max(nowMs, (c.lastCramStudiedAt ?? 0) + 1),
      };
    }
    const cramUnchangedSinceRollback =
      c.cramDifficulty === tx.previousCardSnapshot.cramDifficulty &&
      c.cramReviewCount === tx.previousCardSnapshot.cramReviewCount &&
      c.lastCramStudiedAt === tx.previousCardSnapshot.lastCramStudiedAt;
    return {
      ...c,
      status: snap.status,
      difficulty: snap.difficulty,
      stability: snap.stability,
      intervalDays: snap.intervalDays,
      previousIntervalDays: snap.previousIntervalDays,
      learningStepIndex: snap.learningStepIndex,
      reviewCount: snap.reviewCount,
      correctCount: snap.correctCount,
      lapses: snap.lapses,
      lastReviewedAt: snap.lastReviewedAt,
      dueAt: snap.dueAt,
      ...(cramUnchangedSinceRollback ? { cramDifficulty: snap.cramDifficulty } : {}),
      typeMetadataJson: hasNewerContentEdit
        ? mergeMcqStudentEvidencePreservingContent(c.typeMetadataJson, snap.typeMetadataJson)
        : snap.typeMetadataJson,
      contentUpdatedAt: frozenContentUpdatedAt,
      updatedAt: nextUpdatedAt,
      fsrsStateUpdatedAt: Math.max(nowMs, (c.fsrsStateUpdatedAt ?? c.lastReviewedAt ?? 0) + 1),
    };
  });

  let nextHistory: ReviewHistoryEntity[];
  let redoneHistoryEntryId: string | null = null;
  let redoneHistoryEntry: ReviewHistoryEntity | null = null;
  if (tx.createdHistoryEntryId) {
    let sourceEntry: ReviewHistoryEntity | null = tx.createdHistoryEntry ?? null;
    nextHistory = reviewHistory.map((h) => {
      if (h.id === tx.createdHistoryEntryId) {
        if (!sourceEntry) sourceEntry = h;
        // Keep the tombstoned record deleted so cross-device tombstone-wins sync converges cleanly.
        return h.deletedAt != null ? h : ({ ...h, deletedAt: nowMs } as ReviewHistoryEntity);
      }
      if (tx.replacedHistoryEntryId && h.id === tx.replacedHistoryEntryId) {
        return { ...h, deletedAt: nowMs };
      }
      return h;
    });
    if (sourceEntry) {
      const freshId = nextHistoryId ?? mintRedoneHistoryId();
      const { revertedTxId: _ignored, ...cleanSource } = sourceEntry as ReviewHistoryEntity & {
        revertedTxId?: string;
      };
      redoneHistoryEntry = {
        ...cleanSource,
        id: freshId,
        deletedAt: null,
      };
      redoneHistoryEntryId = freshId;
      nextHistory = [...nextHistory, redoneHistoryEntry];
    }
  } else {
    nextHistory = [...reviewHistory];
  }

  return {
    cards: nextCards,
    reviewHistory: nextHistory,
    alreadyActive: false,
    redoneHistoryEntryId,
    redoneHistoryEntry,
  };
}

export function loadPersistedReviewTransactions(): ReversibleReviewTransaction[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(REVIEW_TX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-MAX_REVIEW_TRANSACTIONS) : [];
  } catch {
    return [];
  }
}

export function savePersistedReviewTransactions(txs: readonly ReversibleReviewTransaction[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(REVIEW_TX_STORAGE_KEY, JSON.stringify(txs.slice(-MAX_REVIEW_TRANSACTIONS)));
  } catch {
    // ignore storage quota errors
  }
}
