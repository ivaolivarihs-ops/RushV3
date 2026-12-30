import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock, RotateCcw, XCircle } from 'lucide-react';
import type {
  CardEntity,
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
import { DEFAULT_RECALL_SCHEDULING_SETTINGS, previewRecallCardRatings, type RecallSchedulingSettings } from '../utils/recallScheduler';
import { parseClozeSegments, resolveEffectiveCardType, resolveMcqMetadata } from '../utils/noteCodec';
import { AdaptiveFitText } from './AdaptiveFitText';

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

interface ReviewerViewProps {
  deck: DeckEntity;
  cards: CardEntity[];
  mode: 'RECALL' | 'CRAM';
  filter: StudyCardFilter;
  onRateCard: (cardId: string, rating: ReviewRating) => void;
  schedulingSettings?: RecallSchedulingSettings;
  fsrsWeights?: readonly number[];
  alreadyNewToday?: number;
  alreadyReviewsToday?: number;
  onTagCramDifficulty: (cardId: string, difficulty: CramDifficulty) => void;
  onExit: () => void;
}

export function ReviewerView({
  deck,
  cards,
  mode,
  filter,
  onRateCard,
  schedulingSettings = DEFAULT_RECALL_SCHEDULING_SETTINGS,
  fsrsWeights,
  alreadyNewToday = 0,
  alreadyReviewsToday = 0,
  onTagCramDifficulty,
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

  // Initialize queue once per deck/mode/filter session with due + minute-based learning + NEW cards;
  // day-based and week-based future cards stay locked until their actual FSRS due date.
  const queueOptions = useMemo(
    () => ({
      reviewOrder: schedulingSettings.reviewOrder ?? 'DUE_FIRST',
      newCardsPerDay: schedulingSettings.newCardsPerDay,
      maxReviewsPerDay: schedulingSettings.maxReviewsPerDay,
      learnAheadMinutes: schedulingSettings.learnAheadMinutes ?? 20,
      alreadyNewToday,
      alreadyReviewsToday,
    }),
    [schedulingSettings.reviewOrder, schedulingSettings.newCardsPerDay, schedulingSettings.maxReviewsPerDay, schedulingSettings.learnAheadMinutes, alreadyNewToday, alreadyReviewsToday],
  );
  const learnAheadCutoffMs = (nowMs: number) =>
    nowMs + Math.max(0, schedulingSettings.learnAheadMinutes ?? 20) * 60_000;

  const [queue, setQueue] = useState<CardEntity[]>(() => {
    const now = Date.now();
    return mode === 'RECALL' ? buildRecallStudyQueue(typedCards, now, queueOptions) : typedCards;
  });
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [completed, setCompleted] = useState(0);

  // Reset cleanly if user switches deck, mode, or card filter.
  useEffect(() => {
    const now = Date.now();
    setQueue(mode === 'RECALL' ? buildRecallStudyQueue(typedCards, now, queueOptions) : typedCards);
    setIndex(0);
    setRevealed(false);
    setSelectedChoice(null);
    setCompleted(0);
    setResumeVersion((v) => v + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deck.id, mode, filter]);

  const unreviewedCardIds = useMemo(() => {
    const set = new Set<string>();
    for (let i = index; i < queue.length; i++) {
      set.add(queue[i].id);
    }
    return set;
  }, [queue, index]);

  // Cards NOT currently unreviewed in the active queue that belong to this deck/filter.
  const trackedPendingSource = useMemo(
    () => (mode === 'RECALL' ? typedCards.filter((c) => !unreviewedCardIds.has(c.id)) : []),
    [mode, typedCards, unreviewedCardIds],
  );

  // Minute-based learning/relearning cards eligible inside the configured learnAheadMinutes window.
  const continuousMinuteCards = useMemo(() => {
    if (mode !== 'RECALL') return [];
    const cutoff = learnAheadCutoffMs(Date.now());
    const eligible = trackedPendingSource.filter((c) => (c.dueAt ?? Number.POSITIVE_INFINITY) <= cutoff);
    return collectContinuousMinuteCards(eligible, unreviewedCardIds);
  }, [mode, trackedPendingSource, unreviewedCardIds, schedulingSettings.learnAheadMinutes, resumeVersion]);

  // Earliest strictly day/week-based future review timestamp across this deck/filter.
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

  // Safety net: if the current batch reaches the end while any minute-based card remains,
  // append them synchronously before paint so zero waiting or completion screen ever flashes.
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

  // Recalculate day-based remaining time when returning from background.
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
  const showingEmptyDayLock =
    isCompletionScreen && mode === 'RECALL' && queue.length === 0 && earliestDayDueAtMs !== null;

  const dayCountdownTargetMs =
    isCompletionScreen && mode === 'RECALL' && earliestDayDueAtMs !== null ? earliestDayDueAtMs : null;

  const [dayRemainingSec, setDayRemainingSec] = useState<number>(() =>
    dayCountdownTargetMs !== null ? remainingSecondsUntil(dayCountdownTargetMs, Date.now()) : 0,
  );

  // Update day-based due countdown only on the completion/day-locked screen (never for minute steps).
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
  }, [isCompletionScreen, dayCountdownTargetMs, resumeVersion]);

  const ratingPreviews = useMemo(
    () => (card && mode === 'RECALL' ? previewRecallCardRatings(card, Date.now(), schedulingSettings, fsrsWeights) : null),
    [card, mode, schedulingSettings, fsrsWeights, resumeVersion],
  );

  const handleRecallRating = (ratedCard: CardEntity, rating: ReviewRating) => {
    const predicted = ratingPreviews?.[rating]?.updatedCard;
    onRateCard(ratedCard.id, rating);

    // If this was the last card in the current batch, immediately append all minute-based
    // cards (including this card if its new FSRS step is measured in minutes) in chronological
    // dueAt order so reviewing continues smoothly without any waiting screen or interruption.
    if (index + 1 >= queue.length) {
      const cutoff = learnAheadCutoffMs(Date.now());
      const candidates: CardEntity[] = continuousMinuteCards.filter((c) => c.id !== ratedCard.id);
      if (predicted && isMinuteBasedLearningCard(predicted) && (predicted.dueAt ?? Number.POSITIVE_INFINITY) <= cutoff) {
        candidates.push(predicted);
      }
      const nextBatch = collectContinuousMinuteCards(candidates, new Set());
      if (nextBatch.length > 0) {
        setQueue((prev) => [...prev, ...nextBatch]);
      }
    }

    setRevealed(false);
    setSelectedChoice(null);
    setCompleted((n) => n + 1);
    setIndex((i) => i + 1);
  };

  const advanceCram = () => {
    setRevealed(false);
    setSelectedChoice(null);
    setCompleted((n) => n + 1);
    setIndex((i) => i + 1);
  };

  if (isCompletionScreen) {
    return (
      <div className="px-4 py-16 max-w-lg mx-auto text-center space-y-5">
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
            {showingEmptyDayLock
              ? 'No cards due right now'
              : queue.length === 0
                ? 'No cards to study'
                : 'Session Complete'}
          </h1>

          {mode === 'RECALL' && earliestDayDueAtMs !== null ? (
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
                Next review due {formatScheduledDate(earliestDayDueAtMs)} ({formatCountdown(dayRemainingSec)})
              </p>
              <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                Day-based review cards remain locked until their scheduled due date.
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
                  setIndex(0);
                  setCompleted(0);
                  setRevealed(false);
                  setSelectedChoice(null);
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
    );
  }

  const effType = resolveEffectiveCardType(card);
  const mcq = effType === 'MULTIPLE_CHOICE' ? resolveMcqMetadata(card) : null;
  const clozeSegs = effType === 'CLOZE' ? parseClozeSegments(card.front) : null;
  const isCorrect = mcq && selectedChoice ? selectedChoice === mcq.correctLabel : null;

  return (
    <div className="px-4 sm:px-6 py-5 max-w-3xl mx-auto space-y-5 pb-24">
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
            {mode === 'RECALL' ? 'Recall' : 'Cram'} · {filter === 'MCQ' ? 'Multiple Choice' : 'Flashcards'} · {index + 1} / {queue.length}
          </div>
        </div>
      </div>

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
        {mcq ? (
          <div className="space-y-5">
            <h2 className="text-lg sm:text-xl font-semibold leading-snug">{mcq.question}</h2>
            <div className="space-y-2.5">
              {mcq.choices.map((ch) => {
                const chosen = selectedChoice === ch.label;
                const isAnswer = ch.label === mcq.correctLabel;
                let border = 'var(--rush-border)';
                let bg = 'var(--rush-surface)';
                if (revealed) {
                  if (isAnswer) {
                    border = '#16a34a';
                    bg = 'rgba(22, 163, 74, 0.14)';
                  } else if (chosen && !isAnswer) {
                    border = '#dc2626';
                    bg = 'rgba(220, 38, 38, 0.14)';
                  }
                }
                return (
                  <button
                    key={ch.label}
                    type="button"
                    disabled={revealed}
                    onClick={() => {
                      setSelectedChoice(ch.label);
                      setRevealed(true);
                    }}
                    className="w-full text-left p-4 rounded-2xl border flex items-start gap-3 transition-colors"
                    style={{ borderColor: border, backgroundColor: bg }}
                  >
                    <span className="font-semibold text-sm w-5 shrink-0">{ch.label}.</span>
                    <span className="text-sm leading-snug flex-1">{ch.text}</span>
                    {revealed && isAnswer && <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />}
                    {revealed && chosen && !isAnswer && <XCircle className="w-5 h-5 text-red-500 shrink-0" />}
                  </button>
                );
              })}
            </div>

            {revealed && (
              <div className="pt-4 border-t space-y-2.5" style={{ borderColor: 'var(--rush-border)' }}>
                <div className="text-sm font-semibold">
                  {isCorrect ? (
                    <span className="text-emerald-600 dark:text-emerald-400">Correct!</span>
                  ) : (
                    <span className="text-red-500">Incorrect — Correct answer: {mcq.correctLabel}</span>
                  )}
                </div>
                {mcq.rationale && (
                  <div className="text-sm leading-relaxed">
                    <span className="font-semibold">Rationale: </span>
                    {mcq.rationale}
                  </div>
                )}
                {card.notes && (
                  <div className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
                    <span className="font-semibold">Notes: </span>
                    {card.notes}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            <div className="text-lg sm:text-xl font-semibold leading-relaxed">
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

            {revealed && (
              <div className="pt-5 border-t space-y-3" style={{ borderColor: 'var(--rush-border)' }}>
                <div className="text-base leading-relaxed">{card.back}</div>
                {card.notes && (
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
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
              onClick={() => {
                onTagCramDifficulty(card.id, btn.d);
                advanceCram();
              }}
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
