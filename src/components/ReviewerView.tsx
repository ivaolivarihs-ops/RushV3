import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock, RotateCcw } from 'lucide-react';
import type {
  CardEntity,
  CardImageEntity,
  CramDifficulty,
  DeckEntity,
  ReviewRating,
  StudyCardFilter,
} from '../types/rush';
import {
  buildRecallStudyQueue,
  collectContinuousMinuteCards,
  isMinuteBasedLearningCard,
  remainingSecondsUntil,
} from '../utils/deckOrganizer';
import {
  DEFAULT_RECALL_SCHEDULING_SETTINGS,
  previewRecallCardRatings,
  type RecallSchedulingSettings,
} from '../utils/recallScheduler';
import {
  applyCardRedoToQueue,
  applyCardRevertToQueue,
  applyMcqChoiceTap,
  recordStudentJudgmentInMetadata,
  resolveAnswerIndicatorState,
} from '../utils/mcqAdaptive';
import { parseClozeSegments, resolveEffectiveCardType, resolveMcqMetadata } from '../utils/noteCodec';
import { AdaptiveFitText } from './AdaptiveFitText';
import { CardImageStrip } from './CardImageStrip';

function formatCountdown(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const days = Math.floor(s / 86400);
  const hrs = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (days > 0) return `${days}d ${hrs}h`;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatScheduledDate(epochMs: number): string {
  return new Date(epochMs).toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export interface ReviewSubmissionContext {
  cardIndex: number;
  completedCount: number;
  selectedChoices: string[];
  judgment: 'RIGHT' | 'WRONG' | null;
  preJudgmentCardSnapshot?: CardEntity;
  nextTypeMetadataJson?: string | null;
  isMultiSelect?: boolean;
  /** If student pressed Mark Right/Wrong on this same card first, merge that tx into this review tx */
  pendingEvidenceTxId?: string | null;
}

export interface McqJudgmentContext {
  cardIndex: number;
  completedCount: number;
  selectedChoices: string[];
  isMultiSelect: boolean;
  preJudgmentCardSnapshot: CardEntity;
  nextTypeMetadataJson: string;
  previousJudgment: 'RIGHT' | 'WRONG' | null;
  previousPendingTxId?: string | null;
}

export interface RevertRestoreToken {
  tokenId: string;
  direction?: 'UNDO' | 'REDO';
  advancesCard?: boolean;
  scopeDeckId?: string;
  mode?: 'RECALL' | 'CRAM';
  filter?: StudyCardFilter;
  cardId: string;
  cardIndex: number;
  completedCount: number;
  selectedChoices: string[];
  judgment: 'RIGHT' | 'WRONG' | null;
  restoredCard: CardEntity;
}

interface ReviewerViewProps {
  deck: DeckEntity;
  cards: CardEntity[];
  cardImages?: readonly CardImageEntity[];
  mode: 'RECALL' | 'CRAM';
  filter: StudyCardFilter;
  onRateCard: (cardId: string, rating: ReviewRating, ctx?: ReviewSubmissionContext) => void;
  onRecordMcqJudgment?: (
    cardId: string,
    judgment: 'RIGHT' | 'WRONG',
    ctx: McqJudgmentContext,
  ) => string | null;
  revertRestoreToken?: RevertRestoreToken | null;
  schedulingSettings?: RecallSchedulingSettings;
  fsrsWeights?: readonly number[];
  alreadyNewToday?: number;
  alreadyReviewsToday?: number;
  onTagCramDifficulty: (cardId: string, difficulty: CramDifficulty, ctx?: ReviewSubmissionContext) => void;
  onRestartCramPass?: () => void;
  onExit: () => void;
}

export function ReviewerView({
  deck,
  cards,
  cardImages = [],
  mode,
  filter,
  onRateCard,
  onRecordMcqJudgment,
  revertRestoreToken = null,
  schedulingSettings = DEFAULT_RECALL_SCHEDULING_SETTINGS,
  fsrsWeights,
  alreadyNewToday = 0,
  alreadyReviewsToday = 0,
  onTagCramDifficulty,
  onRestartCramPass,
  onExit,
}: ReviewerViewProps) {
  const [resumeVersion, setResumeVersion] = useState(0);

  const typedCards = useMemo(
    () =>
      cards.filter((c) => {
        const eff = resolveEffectiveCardType(c);
        return filter === 'MCQ' ? eff === 'MULTIPLE_CHOICE' : eff !== 'MULTIPLE_CHOICE';
      }),
    [cards, filter],
  );

  const typedCardsById = useMemo(
    () => new Map(typedCards.map((c) => [c.id, c])),
    [typedCards],
  );

  const queueOptions = useMemo(
    () => ({
      reviewOrder: schedulingSettings.reviewOrder ?? 'DUE_FIRST',
      newCardsPerDay: schedulingSettings.newCardsPerDay,
      maxReviewsPerDay: schedulingSettings.maxReviewsPerDay,
      learnAheadMinutes: schedulingSettings.learnAheadMinutes ?? 20,
      alreadyNewToday,
      alreadyReviewsToday,
    }),
    [
      schedulingSettings.reviewOrder,
      schedulingSettings.newCardsPerDay,
      schedulingSettings.maxReviewsPerDay,
      schedulingSettings.learnAheadMinutes,
      alreadyNewToday,
      alreadyReviewsToday,
    ],
  );
  const learnAheadCutoffMs = (nowMs: number) =>
    nowMs + Math.max(0, schedulingSettings.learnAheadMinutes ?? 20) * 60_000;

  const [queue, setQueue] = useState<CardEntity[]>(() => {
    const now = Date.now();
    return mode === 'RECALL' ? buildRecallStudyQueue(typedCards, now, queueOptions) : typedCards;
  });
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedChoices, setSelectedChoices] = useState<string[]>([]);
  const [cramEvaluationsByCardId, setCramEvaluationsByCardId] = useState<
    Record<string, 'RIGHT' | 'WRONG' | null>
  >({});
  const [completed, setCompleted] = useState(0);
  const lastAppliedRevertTokenRef = useRef<string | null>(null);
  const cramPassBaselineCardRef = useRef<Map<string, CardEntity>>(new Map());
  const queueRef = useRef<CardEntity[]>(queue);
  queueRef.current = queue;

  // Reset cleanly if user switches deck, mode, or card filter.
  useEffect(() => {
    const now = Date.now();
    const initialQueue =
      mode === 'RECALL' ? buildRecallStudyQueue(typedCards, now, queueOptions) : typedCards;
    queueRef.current = initialQueue;
    setQueue(initialQueue);
    setIndex(0);
    setRevealed(false);
    setSelectedChoices([]);
    setCramEvaluationsByCardId({});
    cramPassBaselineCardRef.current.clear();
    setCompleted(0);
    setResumeVersion((v) => v + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deck.id, mode, filter]);

  // Apply main-toolbar Revert (UNDO) or Redo (REDO) restore signal for a single card action.
  useEffect(() => {
    if (!revertRestoreToken) return;
    if (lastAppliedRevertTokenRef.current === revertRestoreToken.tokenId) return;
    if (revertRestoreToken.scopeDeckId && revertRestoreToken.scopeDeckId !== deck.id) return;
    if (revertRestoreToken.mode && revertRestoreToken.mode !== mode) return;
    if (revertRestoreToken.filter && revertRestoreToken.filter !== filter) return;
    if (!typedCardsById.has(revertRestoreToken.cardId)) return;

    lastAppliedRevertTokenRef.current = revertRestoreToken.tokenId;

    if (revertRestoreToken.direction === 'REDO') {
      const redone = applyCardRedoToQueue(
        queueRef.current,
        revertRestoreToken.restoredCard,
        revertRestoreToken.cardIndex,
        mode,
        Boolean(revertRestoreToken.advancesCard),
        learnAheadCutoffMs(Date.now()),
      );
      queueRef.current = redone.queue;
      setQueue(redone.queue);
      setCompleted(Math.max(0, revertRestoreToken.completedCount));
      setCramEvaluationsByCardId((prev) => ({
        ...prev,
        [revertRestoreToken.cardId]: revertRestoreToken.judgment,
      }));
      if (revertRestoreToken.advancesCard) {
        setIndex(redone.index);
        setSelectedChoices([]);
        setRevealed(false);
      } else {
        setIndex(redone.index);
        setSelectedChoices([...revertRestoreToken.selectedChoices]);
        setRevealed(true);
      }
    } else {
      const restored = applyCardRevertToQueue(
        queueRef.current,
        revertRestoreToken.restoredCard,
        revertRestoreToken.cardIndex,
        mode,
      );
      queueRef.current = restored.queue;
      setQueue(restored.queue);
      setCompleted(Math.max(0, revertRestoreToken.completedCount));
      setCramEvaluationsByCardId((prev) => ({
        ...prev,
        [revertRestoreToken.cardId]: revertRestoreToken.judgment,
      }));
      if (revertRestoreToken.judgment === null) {
        cramPassBaselineCardRef.current.delete(revertRestoreToken.cardId);
      }
      setIndex(restored.index);
      setSelectedChoices([...revertRestoreToken.selectedChoices]);
      setRevealed(true);
    }
    setResumeVersion((v) => v + 1);
  }, [revertRestoreToken, deck.id, mode, filter, typedCardsById]);

  const unreviewedCardIds = useMemo(() => {
    const set = new Set<string>();
    for (let i = index; i < queue.length; i++) {
      set.add(queue[i].id);
    }
    return set;
  }, [queue, index]);

  const trackedPendingSource = useMemo(
    () => (mode === 'RECALL' ? typedCards.filter((c) => !unreviewedCardIds.has(c.id)) : []),
    [mode, typedCards, unreviewedCardIds],
  );

  const continuousMinuteCards = useMemo(() => {
    if (mode !== 'RECALL') return [];
    const cutoff = learnAheadCutoffMs(Date.now());
    const eligible = trackedPendingSource.filter((c) => (c.dueAt ?? Number.POSITIVE_INFINITY) <= cutoff);
    return collectContinuousMinuteCards(eligible, unreviewedCardIds);
  }, [mode, trackedPendingSource, unreviewedCardIds, schedulingSettings.learnAheadMinutes, resumeVersion]);

  const earliestPendingMinuteWakeAtMs = useMemo(() => {
    if (mode !== 'RECALL') return null;
    const now = Date.now();
    const learnAheadMs = Math.max(0, schedulingSettings.learnAheadMinutes ?? 20) * 60_000;
    let minWake: number | null = null;
    for (const c of trackedPendingSource) {
      if (!isMinuteBasedLearningCard(c) || c.dueAt == null) continue;
      if (c.dueAt <= now + learnAheadMs) continue;
      const wakeAt = Math.max(now, c.dueAt - learnAheadMs);
      if (minWake === null || wakeAt < minWake) {
        minWake = wakeAt;
      }
    }
    return minWake;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, trackedPendingSource, schedulingSettings.learnAheadMinutes, resumeVersion]);

  const earliestDayDueAtMs = useMemo(() => {
    if (mode !== 'RECALL') return null;
    const now = Date.now();
    let minDue: number | null = null;
    for (const c of typedCards) {
      if (isMinuteBasedLearningCard(c)) continue;
      if (c.dueAt !== null && c.dueAt > now) {
        if (minDue === null || c.dueAt < minDue) {
          minDue = c.dueAt;
        }
      }
    }
    return minDue;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, typedCards, resumeVersion]);

  useLayoutEffect(() => {
    if (mode !== 'RECALL') return;
    if (index >= queue.length && continuousMinuteCards.length > 0) {
      setQueue((prev) => {
        const existingUnreviewed = new Set<string>();
        for (let i = index; i < prev.length; i++) {
          existingUnreviewed.add(prev[i].id);
        }
        const additions = continuousMinuteCards.filter((c) => !existingUnreviewed.has(c.id));
        if (additions.length === 0) return prev;
        return [...prev, ...additions];
      });
    }
  }, [mode, index, queue.length, continuousMinuteCards]);

  useEffect(() => {
    const syncOnResume = () => setResumeVersion((v) => v + 1);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncOnResume();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', syncOnResume);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', syncOnResume);
    };
  }, []);

  const currentEntry = queue[index];
  const card = currentEntry ? (typedCardsById.get(currentEntry.id) ?? currentEntry) : undefined;
  const isCompletionScreen = !card || index >= queue.length;
  const waitingForMinuteCard =
    isCompletionScreen &&
    mode === 'RECALL' &&
    earliestPendingMinuteWakeAtMs !== null &&
    (earliestDayDueAtMs === null || earliestPendingMinuteWakeAtMs <= earliestDayDueAtMs);
  const effectiveNextDueAtMs =
    mode === 'RECALL'
      ? waitingForMinuteCard
        ? earliestPendingMinuteWakeAtMs
        : earliestDayDueAtMs
      : null;
  const showingEmptyDayLock =
    isCompletionScreen && mode === 'RECALL' && (queue.length === 0 || waitingForMinuteCard) && effectiveNextDueAtMs !== null;

  const dayCountdownTargetMs =
    isCompletionScreen && mode === 'RECALL' && effectiveNextDueAtMs !== null ? effectiveNextDueAtMs : null;

  const [dayRemainingSec, setDayRemainingSec] = useState<number>(() =>
    dayCountdownTargetMs !== null ? remainingSecondsUntil(dayCountdownTargetMs, Date.now()) : 0,
  );

  useEffect(() => {
    if (!isCompletionScreen || dayCountdownTargetMs === null) {
      setDayRemainingSec(0);
      return;
    }

    let cancelled = false;
    let timeoutId: number | null = null;

    const tick = () => {
      if (cancelled) return;
      const now = Date.now();
      const diffMs = dayCountdownTargetMs - now;
      const secs = remainingSecondsUntil(dayCountdownTargetMs, now);
      setDayRemainingSec(secs);
      if (diffMs <= 0 || secs <= 0) {
        if (waitingForMinuteCard) {
          setResumeVersion((v) => v + 1);
        }
        return;
      }
      const msToNextSecond = Math.min(1000, Math.max(80, ((diffMs - 1) % 1000) + 1));
      timeoutId = window.setTimeout(tick, msToNextSecond);
    };

    tick();
    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [isCompletionScreen, dayCountdownTargetMs, waitingForMinuteCard, resumeVersion]);

  const ratingPreviews = useMemo(
    () =>
      card && mode === 'RECALL'
        ? previewRecallCardRatings(card, Date.now(), schedulingSettings, fsrsWeights)
        : null,
    [card, mode, schedulingSettings, fsrsWeights, resumeVersion],
  );

  const resetCardInteractionState = () => {
    setRevealed(false);
    setSelectedChoices([]);
  };

  const activeCardJudgment: 'RIGHT' | 'WRONG' | null =
    mode === 'CRAM' && card ? (cramEvaluationsByCardId[card.id] ?? null) : null;

  const cramRightCount = useMemo(
    () =>
      Object.values(cramEvaluationsByCardId).reduce((acc, v) => acc + (v === 'RIGHT' ? 1 : 0), 0),
    [cramEvaluationsByCardId],
  );
  const cramWrongCount = useMemo(
    () =>
      Object.values(cramEvaluationsByCardId).reduce((acc, v) => acc + (v === 'WRONG' ? 1 : 0), 0),
    [cramEvaluationsByCardId],
  );

  const handleMcqJudgmentClick = (
    activeCard: CardEntity,
    mcqMeta: NonNullable<ReturnType<typeof resolveMcqMetadata>>,
    judgment: 'RIGHT' | 'WRONG',
  ) => {
    if (mode !== 'CRAM') return;
    const prevJudgment = cramEvaluationsByCardId[activeCard.id] ?? null;
    if (prevJudgment === judgment) return;
    // Capture the immediate pre-action card snapshot so Revert restores one step at a time per card.
    const immediateSnapshot = { ...activeCard };
    if (prevJudgment === null) {
      cramPassBaselineCardRef.current.set(activeCard.id, immediateSnapshot);
    }
    const evidenceBaseCard =
      prevJudgment !== null
        ? (cramPassBaselineCardRef.current.get(activeCard.id) ?? immediateSnapshot)
        : immediateSnapshot;
    const nextMetadataJson = recordStudentJudgmentInMetadata(
      evidenceBaseCard,
      mcqMeta.question,
      mcqMeta.choices,
      selectedChoices,
      judgment,
      mcqMeta.isMultiSelect,
      Date.now(),
    );
    setCramEvaluationsByCardId((prev) => ({ ...prev, [activeCard.id]: judgment }));

    if (onRecordMcqJudgment) {
      onRecordMcqJudgment(activeCard.id, judgment, {
        cardIndex: index,
        completedCount: completed,
        selectedChoices: [...selectedChoices],
        isMultiSelect: mcqMeta.isMultiSelect,
        preJudgmentCardSnapshot: immediateSnapshot,
        nextTypeMetadataJson: nextMetadataJson,
        previousJudgment: prevJudgment,
        previousPendingTxId: null,
      });
    }
  };

  const handleRecallRating = (ratedCard: CardEntity, rating: ReviewRating) => {
    const predicted = ratingPreviews?.[rating]?.updatedCard;
    const eff = resolveEffectiveCardType(ratedCard);
    const mcqMeta = eff === 'MULTIPLE_CHOICE' ? resolveMcqMetadata(ratedCard) : null;

    onRateCard(ratedCard.id, rating, {
      cardIndex: index,
      completedCount: completed,
      selectedChoices: [...selectedChoices],
      judgment: null,
      preJudgmentCardSnapshot: undefined,
      nextTypeMetadataJson: ratedCard.typeMetadataJson,
      isMultiSelect: mcqMeta?.isMultiSelect,
      pendingEvidenceTxId: null,
    });

    if (index + 1 >= queue.length) {
      const cutoff = learnAheadCutoffMs(Date.now());
      const candidates: CardEntity[] = continuousMinuteCards.filter((c) => c.id !== ratedCard.id);
      if (
        predicted &&
        isMinuteBasedLearningCard(predicted) &&
        (predicted.dueAt ?? Number.POSITIVE_INFINITY) <= cutoff
      ) {
        candidates.push(predicted);
      }
      const nextBatch = collectContinuousMinuteCards(candidates, new Set());
      if (nextBatch.length > 0) {
        setQueue((prev) => [...prev, ...nextBatch]);
      }
    }

    resetCardInteractionState();
    setCompleted((n) => n + 1);
    setIndex((i) => i + 1);
  };

  const handleCramTag = (cramCard: CardEntity, difficulty: CramDifficulty) => {
    const eff = resolveEffectiveCardType(cramCard);
    const mcqMeta = eff === 'MULTIPLE_CHOICE' ? resolveMcqMetadata(cramCard) : null;
    onTagCramDifficulty(cramCard.id, difficulty, {
      cardIndex: index,
      completedCount: completed,
      selectedChoices: [...selectedChoices],
      judgment: cramEvaluationsByCardId[cramCard.id] ?? null,
      preJudgmentCardSnapshot: undefined,
      nextTypeMetadataJson: cramCard.typeMetadataJson,
      isMultiSelect: mcqMeta?.isMultiSelect,
      pendingEvidenceTxId: null,
    });
    resetCardInteractionState();
    setCompleted((n) => n + 1);
    setIndex((i) => i + 1);
  };

  const headerBar = (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={onExit}
        aria-label="Exit study session"
        className="min-h-[42px] min-w-[42px] rounded-xl flex items-center justify-center hover:opacity-80"
      >
        <ArrowLeft className="w-5 h-5" />
      </button>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold leading-snug">{deck.title}</div>
        <div className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
          {mode === 'RECALL' ? 'Recall' : 'Cram'} · {filter === 'MCQ' ? 'Multiple Choice' : 'Flashcards'}
          {!isCompletionScreen && (
            <>
              {' '}
              · {index + 1} / {queue.length}
            </>
          )}
          {mode === 'CRAM' && filter === 'MCQ' && (
            <span data-testid="cram-score-summary">
              {' '}
              · {cramRightCount}R · {cramWrongCount}W
            </span>
          )}
        </div>
      </div>
    </div>
  );

  if (isCompletionScreen) {
    return (
      <div className="px-4 sm:px-6 py-5 max-w-3xl mx-auto space-y-5 pb-24">
        {headerBar}
        <div className="py-10 max-w-lg mx-auto text-center space-y-5">
          <div
            className="rounded-2xl p-8 rush-card space-y-4"
            data-testid={showingEmptyDayLock ? 'session-day-locked' : 'session-complete'}
          >
            {showingEmptyDayLock ? (
              <Clock className="w-12 h-12 mx-auto" style={{ color: 'var(--rush-primary)' }} />
            ) : (
              <CheckCircle2 className="w-12 h-12 mx-auto text-emerald-500" />
            )}

            <h1 className="text-xl font-bold">
              {waitingForMinuteCard
                ? 'Next learning card coming up'
                : showingEmptyDayLock
                  ? 'No cards due right now'
                  : queue.length === 0
                    ? 'No cards to study'
                    : 'Session Complete'}
            </h1>

            {mode === 'RECALL' && effectiveNextDueAtMs !== null ? (
              <div className="space-y-1.5">
                {completed > 0 && (
                  <p className="text-sm tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                    Reviewed {completed} card{completed === 1 ? '' : 's'} in {deck.title}.
                  </p>
                )}
                <p
                  className="text-sm font-semibold tabular-nums"
                  style={{ color: 'var(--rush-primary)' }}
                  data-testid="next-day-review-date"
                >
                  {waitingForMinuteCard
                    ? `Resuming in ${formatCountdown(dayRemainingSec)}`
                    : `Next review due ${formatScheduledDate(effectiveNextDueAtMs)} (${formatCountdown(dayRemainingSec)})`}
                </p>
                <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                  {waitingForMinuteCard
                    ? 'A learning card is scheduled beyond your learn-ahead window and will resume automatically when ready.'
                    : 'Day-based review cards remain locked until their scheduled due date.'}
                </p>
              </div>
            ) : (
              <p className="text-sm tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                Reviewed {completed} card{completed === 1 ? '' : 's'} in {deck.title}.
              </p>
            )}

            <div className="flex flex-wrap justify-center gap-2.5 pt-2">
              {!showingEmptyDayLock && queue.length > 0 && mode === 'CRAM' && (
                <button
                  type="button"
                  onClick={() => {
                    onRestartCramPass?.();
                    setIndex(0);
                    setCompleted(0);
                    setCramEvaluationsByCardId({});
                    cramPassBaselineCardRef.current.clear();
                    resetCardInteractionState();
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium"
                  style={{ backgroundColor: 'var(--rush-surface-2)' }}
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Study Again</span>
                </button>
              )}
              <button
                type="button"
                onClick={onExit}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold"
                style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
              >
                Back to Deck
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const effType = resolveEffectiveCardType(card);
  const mcq = effType === 'MULTIPLE_CHOICE' ? resolveMcqMetadata(card) : null;
  const clozeSegs = effType === 'CLOZE' ? parseClozeSegments(card.front) : null;
  const answerText = mcq ? mcq.rationale || card.back : card.back;
  const activeFrontImages = cardImages.filter((img) => img.cardId === card.id && img.side === 'FRONT');
  const activeBackImages = cardImages.filter((img) => img.cardId === card.id && img.side === 'BACK');
  const indicatorState = resolveAnswerIndicatorState(revealed, activeCardJudgment);
  const indicatorBg =
    indicatorState === 'UNREVEALED' || indicatorState === 'RIGHT'
      ? '#16834b'
      : indicatorState === 'WRONG'
        ? '#c43e43'
        : '#ffffff';
  const indicatorBorder =
    indicatorState === 'REVEALED_UNRATED' ? '#94a3b8' : indicatorBg;

  return (
    <div className="px-4 sm:px-6 py-5 max-w-3xl mx-auto space-y-5 pb-24">
      {headerBar}

      {/* Progress bar */}
      <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--rush-surface-2)' }}>
        <div
          className="h-full rounded-full transition-transform origin-left"
          style={{
            backgroundColor: 'var(--rush-primary)',
            width: `${Math.round(((index + 1) / queue.length) * 100)}%`,
          }}
        />
      </div>

      {/* Card surface */}
      <div className="rounded-3xl p-6 sm:p-8 rush-card space-y-6" data-testid="active-study-card">
        {/* Card answer indicator bar: green before reveal, white revealed/unrated, green Right, red Wrong */}
        <div
          data-testid="answer-indicator"
          data-state={indicatorState}
          aria-label={`Answer state: ${indicatorState.toLowerCase().replace('_', ' ')}`}
          className="h-3 w-full rounded-md border"
          style={{
            backgroundColor: indicatorBg,
            borderColor: indicatorBorder,
          }}
        />
        {mcq ? (
          <div className="space-y-5">
            <div className="space-y-2">
              {mcq.isMultiSelect && (
                <div
                  data-testid="mcq-sata-badge"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold tracking-wide uppercase"
                  style={{
                    borderColor: 'var(--rush-border)',
                    backgroundColor: 'var(--rush-surface-2)',
                    color: 'var(--rush-on-surface)',
                  }}
                >
                  Select all that apply
                </div>
              )}
              <h2 className="text-lg sm:text-xl font-semibold leading-snug">{mcq.question}</h2>
              {activeFrontImages.length > 0 && (
                <CardImageStrip images={activeFrontImages} testId="reviewer-front-images" />
              )}
            </div>

            {/* MCQ Recall: white edge only. MCQ Cram: white edge before rating, GREEN when marked Right, RED when marked Wrong (no checkmarks). */}
            <div className="space-y-2.5">
              {mcq.choices.map((ch) => {
                const chosen = selectedChoices.includes(ch.label.toUpperCase());
                const cramChoiceFeedback: 'RIGHT' | 'WRONG' | null =
                  mode === 'CRAM' && chosen ? activeCardJudgment : null;
                const choiceVisualClass =
                  cramChoiceFeedback === 'RIGHT'
                    ? 'rush-mcq-choice-cram-right'
                    : cramChoiceFeedback === 'WRONG'
                      ? 'rush-mcq-choice-cram-wrong'
                      : chosen
                        ? 'rush-mcq-choice-selected'
                        : 'rush-mcq-choice';
                const badgeBg =
                  cramChoiceFeedback === 'RIGHT'
                    ? '#16834b'
                    : cramChoiceFeedback === 'WRONG'
                      ? '#c43e43'
                      : '#ffffff';
                const badgeBorder =
                  cramChoiceFeedback === 'RIGHT'
                    ? '#22c55e'
                    : cramChoiceFeedback === 'WRONG'
                      ? '#ef4444'
                      : chosen
                        ? '#0f172a'
                        : '#cbd5e1';
                const badgeText = cramChoiceFeedback ? '#ffffff' : '#0f172a';
                return (
                  <button
                    key={ch.choiceId ?? ch.label}
                    type="button"
                    data-testid={`mcq-choice-${ch.label}`}
                    data-selected={chosen ? 'true' : 'false'}
                    data-feedback={cramChoiceFeedback ?? 'NONE'}
                    data-locked={revealed ? 'true' : 'false'}
                    aria-pressed={chosen}
                    disabled={revealed}
                    onClick={() => {
                      if (revealed) return;
                      setSelectedChoices((prev) => applyMcqChoiceTap(prev, ch.label, mcq.isMultiSelect, revealed));
                    }}
                    className={`w-full text-left p-4 rounded-2xl border flex items-start gap-3 transition-[border-color,box-shadow,background-color] duration-150 disabled:cursor-default ${choiceVisualClass}`}
                  >
                    {/* Clean letter badge (circle for single-select, rounded square for SATA) — never renders checkmarks */}
                    <span
                      data-testid={`mcq-choice-badge-${ch.label}`}
                      className={`mt-0.5 w-6 h-6 shrink-0 flex items-center justify-center border text-xs font-bold transition-[border-color,background-color,color] duration-150 ${
                        mcq.isMultiSelect ? 'rounded-md' : 'rounded-full'
                      }`}
                      style={{
                        backgroundColor: badgeBg,
                        borderColor: badgeBorder,
                        color: badgeText,
                        boxShadow: 'none',
                      }}
                    >
                      {ch.label}
                    </span>
                    <span className="text-sm leading-snug flex-1 pt-0.5">
                      {mcq.isMultiSelect && <span className="font-semibold mr-1.5">{ch.label}.</span>}
                      {ch.text}
                    </span>
                  </button>
                );
              })}
            </div>

            {revealed && (
              <div
                data-testid="mcq-answer-section"
                className="pt-4 border-t space-y-3"
                style={{ borderColor: 'var(--rush-border)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="text-xs font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--rush-on-muted)' }}
                  >
                    Answer &amp; Rationale
                  </span>
                </div>

                {answerText ? (
                  <div className="text-sm leading-relaxed whitespace-pre-wrap">{answerText}</div>
                ) : (
                  <div className="text-sm italic" style={{ color: 'var(--rush-on-muted)' }}>
                    No answer text saved on this card.
                  </div>
                )}

                {activeBackImages.length > 0 && (
                  <CardImageStrip images={activeBackImages} testId="reviewer-back-images" />
                )}

                {card.notes && (
                  <div
                    className="text-xs leading-relaxed whitespace-pre-wrap pt-1"
                    style={{ color: 'var(--rush-on-muted)' }}
                  >
                    <span className="font-semibold">Notes: </span>
                    {card.notes}
                  </div>
                )}

                {/* Right / Wrong controls are exclusive to MCQ CRAM mode */}
                {mode === 'CRAM' && (
                  <div className="pt-2 space-y-2">
                    <div className="flex items-center justify-between text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                      <span>How did you do?</span>
                      {selectedChoices.length > 0 ? (
                        <span className="tabular-nums">Selected: {selectedChoices.join(', ')}</span>
                      ) : (
                        <span>No choice selected (evidence won&apos;t be recorded)</span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        data-testid="mcq-mark-wrong-btn"
                        aria-pressed={activeCardJudgment === 'WRONG'}
                        onClick={() => handleMcqJudgmentClick(card, mcq, 'WRONG')}
                        className="min-h-[42px] px-3 py-2 rounded-xl border text-sm font-semibold transition-opacity hover:opacity-90"
                        style={{
                          borderColor: activeCardJudgment === 'WRONG' ? 'var(--rush-on-surface)' : 'var(--rush-border)',
                          backgroundColor:
                            activeCardJudgment === 'WRONG' ? 'var(--rush-surface-2)' : 'var(--rush-surface)',
                          boxShadow:
                            activeCardJudgment === 'WRONG' ? 'inset 0 0 0 1px var(--rush-on-surface)' : 'none',
                        }}
                      >
                        Wrong
                      </button>
                      <button
                        type="button"
                        data-testid="mcq-mark-right-btn"
                        aria-pressed={activeCardJudgment === 'RIGHT'}
                        onClick={() => handleMcqJudgmentClick(card, mcq, 'RIGHT')}
                        className="min-h-[42px] px-3 py-2 rounded-xl border text-sm font-semibold transition-opacity hover:opacity-90"
                        style={{
                          borderColor: activeCardJudgment === 'RIGHT' ? 'var(--rush-on-surface)' : 'var(--rush-border)',
                          backgroundColor:
                            activeCardJudgment === 'RIGHT' ? 'var(--rush-surface-2)' : 'var(--rush-surface)',
                          boxShadow:
                            activeCardJudgment === 'RIGHT' ? 'inset 0 0 0 1px var(--rush-on-surface)' : 'none',
                        }}
                      >
                        Right
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            <div className="text-lg sm:text-xl font-semibold leading-relaxed whitespace-pre-wrap">
              {clozeSegs ? (
                clozeSegs.map((seg, i) =>
                  seg.isCloze ? (
                    revealed ? (
                      <span
                        key={i}
                        className="px-1.5 py-0.5 rounded-lg font-bold mx-0.5"
                        style={{
                          backgroundColor: 'var(--rush-primary-container)',
                          color: 'var(--rush-on-primary-container)',
                        }}
                      >
                        {seg.text}
                      </span>
                    ) : (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded-lg font-semibold mx-0.5"
                        style={{ backgroundColor: 'var(--rush-surface-2)', color: 'var(--rush-primary)' }}
                      >
                        [{seg.hint || '...'}]
                      </span>
                    )
                  ) : (
                    <React.Fragment key={i}>{seg.text}</React.Fragment>
                  ),
                )
              ) : (
                card.front
              )}
            </div>

            {activeFrontImages.length > 0 && (
              <CardImageStrip images={activeFrontImages} testId="reviewer-front-images" />
            )}

            {revealed && (
              <div className="pt-5 border-t space-y-3" style={{ borderColor: 'var(--rush-border)' }}>
                <div className="text-base leading-relaxed whitespace-pre-wrap">{card.back}</div>
                {activeBackImages.length > 0 && (
                  <CardImageStrip images={activeBackImages} testId="reviewer-back-images" />
                )}
                {card.notes && (
                  <p className="text-xs leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--rush-on-muted)' }}>
                    {card.notes}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Controls */}
      {!revealed ? (
        <button
          type="button"
          data-testid="show-answer-btn"
          onClick={() => setRevealed(true)}
          className="w-full min-h-[50px] rounded-2xl text-sm font-semibold"
          style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
        >
          Show Answer
        </button>
      ) : mode === 'RECALL' ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-stretch">
          {(
            [
              { r: 'AGAIN', label: 'Again', sub: ratingPreviews?.AGAIN.previewLabel ?? '1m', color: '#dc2626' },
              { r: 'HARD', label: 'Hard', sub: ratingPreviews?.HARD.previewLabel ?? '2m', color: '#d97706' },
              { r: 'GOOD', label: 'Good', sub: ratingPreviews?.GOOD.previewLabel ?? '10m', color: '#16a34a' },
              { r: 'EASY', label: 'Easy', sub: ratingPreviews?.EASY.previewLabel ?? '4d', color: '#2563eb' },
            ] as { r: ReviewRating; label: string; sub: string; color: string }[]
          ).map((btn) => (
            <button
              key={btn.r}
              type="button"
              data-testid={`rate-${btn.r.toLowerCase()}`}
              onClick={() => handleRecallRating(card, btn.r)}
              className="h-full min-h-[3.375rem] px-2 py-2 rounded-2xl border flex flex-col items-center justify-center transition-opacity hover:opacity-85 min-w-0"
              style={{ borderColor: btn.color, backgroundColor: 'var(--rush-surface)' }}
            >
              <AdaptiveFitText
                text={btn.label}
                maxFontSize={14}
                minFontSize={11}
                maxLines={1}
                allowEllipsis={false}
                className="font-semibold text-center"
                style={{ color: btn.color }}
              />
              <AdaptiveFitText
                text={btn.sub}
                maxFontSize={11}
                minFontSize={9.5}
                maxLines={1}
                allowEllipsis={false}
                className="tabular-nums text-center"
                style={{ color: 'var(--rush-on-muted)' }}
              />
            </button>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2 items-stretch">
          {(
            [
              { d: 'EASY', label: 'Easy' },
              { d: 'MODERATE', label: 'Moderate' },
              { d: 'DIFFICULT', label: 'Difficult' },
            ] as { d: CramDifficulty; label: string }[]
          ).map((btn) => (
            <button
              key={btn.d}
              type="button"
              onClick={() => handleCramTag(card, btn.d)}
              className="h-full min-h-[3rem] px-2 py-2 rounded-2xl font-semibold rush-card hover:opacity-85 flex items-center justify-center min-w-0"
            >
              <AdaptiveFitText
                text={btn.label}
                maxFontSize={14}
                minFontSize={10.5}
                maxLines={1}
                allowEllipsis={false}
                className="font-semibold text-center"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
