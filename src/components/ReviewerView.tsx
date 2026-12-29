import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  collectNewlyDueMinuteCards,
  isMinuteBasedLearningCard,
  remainingSecondsUntil,
} from '../utils/deckOrganizer';
import { previewRecallCardRatings } from '../utils/recallScheduler';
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

function formatScheduledTime(epochMs: number): string {
  const target = new Date(epochMs);
  const now = new Date();
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  const timeStr = target.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return timeStr;
  const dateStr = target.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${dateStr}, ${timeStr}`;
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
  onTagCramDifficulty: (cardId: string, difficulty: CramDifficulty) => void;
  onExit: () => void;
}

export function ReviewerView({
  deck,
  cards,
  mode,
  filter,
  onRateCard,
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

  // Initialize queue once per deck/mode/filter session with strictly due + NEW cards;
  // future minute-based cards stay pending and are promoted automatically when dueAt arrives.
  const [queue, setQueue] = useState<CardEntity[]>(() => {
    const now = Date.now();
    return mode === 'RECALL' ? buildRecallStudyQueue(typedCards, now) : typedCards;
  });
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [completed, setCompleted] = useState(0);

  // Reset cleanly if user switches deck, mode, or card filter.
  useEffect(() => {
    const now = Date.now();
    setQueue(mode === 'RECALL' ? buildRecallStudyQueue(typedCards, now) : typedCards);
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

  // Pending minute-based cards sorted chronologically by dueAt (stable across 1s display ticks).
  const pendingMinuteCards = useMemo(() => {
    if (mode !== 'RECALL') return [] as CardEntity[];
    const result: CardEntity[] = [];
    for (const c of trackedPendingSource) {
      if (isMinuteBasedLearningCard(c) && c.dueAt !== null) {
        result.push(c);
      }
    }
    result.sort((a, b) => {
      const diff = (a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.dueAt ?? Number.MAX_SAFE_INTEGER);
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });
    return result;
  }, [mode, trackedPendingSource]);

  const earliestMinuteDueAtMs = pendingMinuteCards.length > 0 ? pendingMinuteCards[0].dueAt : null;

  // Earliest strictly day-based future review timestamp across this deck/filter.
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
    // Re-evaluate whenever cards change or app resumes from background.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, typedCards, resumeVersion]);

  const indexRef = useRef(index);
  indexRef.current = index;
  const trackedPendingRef = useRef(trackedPendingSource);
  trackedPendingRef.current = trackedPendingSource;
  const unreviewedIdsRef = useRef(unreviewedCardIds);
  unreviewedIdsRef.current = unreviewedCardIds;

  const promoteDueMinuteCards = useCallback(() => {
    if (mode !== 'RECALL') return;
    const now = Date.now();
    const newlyDue = collectNewlyDueMinuteCards(
      trackedPendingRef.current,
      unreviewedIdsRef.current,
      now,
    );
    if (newlyDue.length === 0) return;
    setQueue((prev) => {
      const startIdx = indexRef.current;
      const existingUnreviewed = new Set<string>();
      for (let i = startIdx; i < prev.length; i++) {
        existingUnreviewed.add(prev[i].id);
      }
      const freshAdditions: CardEntity[] = [];
      const addedIds = new Set<string>();
      for (const c of newlyDue) {
        if (!existingUnreviewed.has(c.id) && !addedIds.has(c.id)) {
          addedIds.add(c.id);
          freshAdditions.push(c);
        }
      }
      if (freshAdditions.length === 0) return prev;
      return [...prev, ...freshAdditions];
    });
  }, [mode]);

  // Single targeted wakeup at the exact earliest minute dueAt timestamp (zero 1s timer teardown).
  useEffect(() => {
    if (mode !== 'RECALL' || earliestMinuteDueAtMs === null) return;
    const waitMs = earliestMinuteDueAtMs - Date.now();
    if (waitMs <= 0) {
      promoteDueMinuteCards();
      return;
    }
    const timerId = window.setTimeout(() => {
      promoteDueMinuteCards();
    }, waitMs + 20);
    return () => window.clearTimeout(timerId);
  }, [mode, earliestMinuteDueAtMs, promoteDueMinuteCards, resumeVersion]);

  // Recalculate remaining time and catch up any elapsed minute-based cards on visibility/focus restore.
  useEffect(() => {
    const syncOnResume = () => {
      promoteDueMinuteCards();
      setResumeVersion((v) => v + 1);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncOnResume();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', syncOnResume);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', syncOnResume);
    };
  }, [promoteDueMinuteCards]);

  const currentEntry = queue[index];
  const card = currentEntry ? (typedCardsById.get(currentEntry.id) ?? currentEntry) : undefined;
  const isWaitingScreen = !card || index >= queue.length;
  const waitingOnMinuteCards = isWaitingScreen && mode === 'RECALL' && pendingMinuteCards.length > 0 && earliestMinuteDueAtMs !== null;
  const showingEmptyDayLock =
    isWaitingScreen && !waitingOnMinuteCards && mode === 'RECALL' && queue.length === 0 && earliestDayDueAtMs !== null;

  const activeCountdownTargetMs = waitingOnMinuteCards
    ? earliestMinuteDueAtMs
    : isWaitingScreen && mode === 'RECALL' && earliestDayDueAtMs !== null
      ? earliestDayDueAtMs
      : null;

  const [remainingSec, setRemainingSec] = useState<number>(() =>
    activeCountdownTargetMs !== null ? remainingSecondsUntil(activeCountdownTargetMs, Date.now()) : 0,
  );

  // Clean whole-second-aligned display countdown ONLY while waiting or viewing a day-locked due date.
  useEffect(() => {
    if (!isWaitingScreen || activeCountdownTargetMs === null) {
      setRemainingSec(0);
      return;
    }

    let cancelled = false;
    let timeoutId: number | null = null;

    const tick = () => {
      if (cancelled) return;
      const now = Date.now();
      const diffMs = activeCountdownTargetMs - now;
      const secs = remainingSecondsUntil(activeCountdownTargetMs, now);
      setRemainingSec(secs);
      if (diffMs <= 0 || secs <= 0) {
        if (waitingOnMinuteCards) {
          promoteDueMinuteCards();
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
  }, [isWaitingScreen, activeCountdownTargetMs, waitingOnMinuteCards, promoteDueMinuteCards, resumeVersion]);

  const ratingPreviews = useMemo(
    () => (card && mode === 'RECALL' ? previewRecallCardRatings(card) : null),
    [card, mode],
  );

  const advance = () => {
    setRevealed(false);
    setSelectedChoice(null);
    setCompleted((n) => n + 1);
    setIndex((i) => i + 1);
  };

  if (isWaitingScreen) {
    if (waitingOnMinuteCards && earliestMinuteDueAtMs !== null) {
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
                Recall · {filter === 'MCQ' ? 'Multiple Choice' : 'Flashcards'} · {pendingMinuteCards.length} waiting
              </div>
            </div>
          </div>

          <div
            className="rounded-3xl p-8 sm:p-10 rush-card max-w-lg mx-auto text-center space-y-4 mt-8"
            data-testid="session-waiting-minute"
          >
            <Clock className="w-12 h-12 mx-auto" style={{ color: 'var(--rush-primary)' }} />
            <h1 className="text-xl font-bold">Next review coming up</h1>
            <p
              className="text-2xl font-bold tabular-nums"
              style={{ color: 'var(--rush-primary)' }}
              data-testid="next-card-countdown"
            >
              Next card in {formatCountdown(remainingSec)}
            </p>
            <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }} data-testid="waiting-card-count">
              {pendingMinuteCards.length} card{pendingMinuteCards.length === 1 ? '' : 's'} queued · Ready at{' '}
              {formatScheduledTime(earliestMinuteDueAtMs)}
            </p>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
              Your Recall session will continue automatically as soon as the card is due.
            </p>
          </div>
        </div>
      );
    }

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
                Next review due {formatScheduledDate(earliestDayDueAtMs)} ({formatCountdown(remainingSec)})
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
            {mode === 'RECALL' && pendingMinuteCards.length > 0
              ? ` · ${pendingMinuteCards.length} waiting`
              : ''}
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
              { r: 'HARD', label: 'Hard', sub: ratingPreviews?.HARD.previewLabel ?? '6m', color: '#d97706' },
              { r: 'GOOD', label: 'Good', sub: ratingPreviews?.GOOD.previewLabel ?? '10m', color: '#16a34a' },
              { r: 'EASY', label: 'Easy', sub: ratingPreviews?.EASY.previewLabel ?? '4d', color: '#2563eb' },
            ] as { r: ReviewRating; label: string; sub: string; color: string }[]
          ).map((btn) => (
            <button
              key={btn.r}
              type="button"
              data-testid={`rate-${btn.r.toLowerCase()}`}
              onClick={() => {
                onRateCard(card.id, btn.r);
                advance();
              }}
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
                advance();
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
