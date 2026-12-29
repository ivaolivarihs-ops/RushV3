import React, { useEffect, useMemo, useState } from 'react';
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
  computeRecallSessionStatus,
  isMinuteBasedLearningCard,
  remainingSecondsUntil,
} from '../utils/deckOrganizer';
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
  const [tickNow, setTickNow] = useState(() => Date.now());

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

  // Initialize queue once per deck/mode/filter session; later updates only append newly due cards
  // so rating cards never shifts active indices or resets in-progress reviews.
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
    setTickNow(now);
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

  const recallStatus = useMemo(
    () => computeRecallSessionStatus(trackedPendingSource, tickNow),
    [trackedPendingSource, tickNow],
  );

  // Recalculate true remaining time whenever the tab regains visibility or focus.
  useEffect(() => {
    const syncNow = () => setTickNow(Date.now());
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncNow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', syncNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', syncNow);
    };
  }, []);

  const promoteCardsIntoQueue = (cardsToAdd: readonly CardEntity[]) => {
    if (cardsToAdd.length === 0) return;
    setQueue((prev) => {
      const existingUnreviewed = new Set<string>();
      for (let i = index; i < prev.length; i++) {
        existingUnreviewed.add(prev[i].id);
      }
      const freshAdditions: CardEntity[] = [];
      const addedIds = new Set<string>();
      for (const c of cardsToAdd) {
        if (!existingUnreviewed.has(c.id) && !addedIds.has(c.id)) {
          addedIds.add(c.id);
          freshAdditions.push(c);
        }
      }
      if (freshAdditions.length === 0) return prev;
      return [...prev, ...freshAdditions];
    });
  };

  // Automatically promote minute-based learning/relearning cards the moment their dueAt arrives.
  useEffect(() => {
    if (mode !== 'RECALL') return;
    const newlyDue = collectNewlyDueMinuteCards(trackedPendingSource, unreviewedCardIds, tickNow);
    if (newlyDue.length > 0) {
      promoteCardsIntoQueue(newlyDue);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, trackedPendingSource, unreviewedCardIds, tickNow]);

  // Schedule a targeted timer for mid-session wakeup, or a 1s countdown while waiting or showing early badge.
  const currentEntry = queue[index];
  const card = currentEntry ? (typedCardsById.get(currentEntry.id) ?? currentEntry) : undefined;
  const isWaitingScreen = !card || index >= queue.length;
  const waitingOnMinuteCards = isWaitingScreen && mode === 'RECALL' && recallStatus.pendingMinuteCount > 0;
  const earliestDayDueAt =
    mode === 'RECALL' ? computeRecallSessionStatus(typedCards, tickNow).nextDayDueAtMs : null;

  useEffect(() => {
    if (mode !== 'RECALL') return;
    const hasEarlyBadge = Boolean(
      card && isMinuteBasedLearningCard(card) && card.dueAt !== null && card.dueAt > tickNow,
    );
    const hasCountdown =
      hasEarlyBadge ||
      waitingOnMinuteCards ||
      Boolean(isWaitingScreen && earliestDayDueAt !== null && earliestDayDueAt > tickNow);

    if (hasCountdown) {
      const id = window.setInterval(() => setTickNow(Date.now()), 1000);
      return () => window.clearInterval(id);
    }

    if (recallStatus.nextMinuteDueAtMs !== null && recallStatus.nextMinuteDueAtMs > tickNow) {
      const waitMs = Math.max(50, recallStatus.nextMinuteDueAtMs - Date.now() + 60);
      const id = window.setTimeout(() => setTickNow(Date.now()), waitMs);
      return () => window.clearTimeout(id);
    }
  }, [
    mode,
    card,
    isWaitingScreen,
    waitingOnMinuteCards,
    earliestDayDueAt,
    recallStatus.nextMinuteDueAtMs,
    tickNow,
  ]);

  const advance = () => {
    setRevealed(false);
    setSelectedChoice(null);
    setCompleted((n) => n + 1);
    setIndex((i) => i + 1);
    setTickNow(Date.now());
  };

  if (isWaitingScreen) {
    const nextMinuteDueAt = recallStatus.nextMinuteDueAtMs;
    const minuteRemainingSec =
      waitingOnMinuteCards && nextMinuteDueAt !== null
        ? remainingSecondsUntil(nextMinuteDueAt, tickNow)
        : 0;
    const dayRemainingSec =
      earliestDayDueAt !== null ? remainingSecondsUntil(earliestDayDueAt, tickNow) : 0;
    const showingEmptyDayLock =
      !waitingOnMinuteCards && mode === 'RECALL' && queue.length === 0 && earliestDayDueAt !== null;

    return (
      <div className="px-4 py-16 max-w-lg mx-auto text-center space-y-5">
        <div
          className="rounded-2xl p-8 rush-card space-y-4"
          data-testid={
            waitingOnMinuteCards
              ? 'session-waiting-minute'
              : showingEmptyDayLock
                ? 'session-day-locked'
                : 'session-complete'
          }
        >
          {waitingOnMinuteCards || showingEmptyDayLock ? (
            <Clock className="w-12 h-12 mx-auto" style={{ color: 'var(--rush-primary)' }} />
          ) : (
            <CheckCircle2 className="w-12 h-12 mx-auto text-emerald-500" />
          )}

          <h1 className="text-xl font-bold">
            {waitingOnMinuteCards
              ? 'Available cards completed'
              : showingEmptyDayLock
                ? 'No cards due right now'
                : queue.length === 0
                  ? 'No cards to study'
                  : 'Session Complete'}
          </h1>

          {waitingOnMinuteCards && nextMinuteDueAt !== null ? (
            <div className="space-y-2">
              <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }} data-testid="waiting-card-count">
                {recallStatus.pendingMinuteCount} card{recallStatus.pendingMinuteCount === 1 ? '' : 's'} waiting for next review
              </p>
              <p
                className="text-base font-semibold tabular-nums"
                style={{ color: 'var(--rush-primary)' }}
                data-testid="next-card-countdown"
              >
                Next card in {formatCountdown(minuteRemainingSec)}
              </p>
              <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                Available at {formatScheduledTime(nextMinuteDueAt)} · Session stays active automatically.
              </p>
            </div>
          ) : mode === 'RECALL' && earliestDayDueAt !== null ? (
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
                Next review due {formatScheduledDate(earliestDayDueAt)} ({formatCountdown(dayRemainingSec)})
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
            {waitingOnMinuteCards && (
              <button
                type="button"
                data-testid="review-early-btn"
                onClick={() => {
                  promoteCardsIntoQueue(recallStatus.upcomingMinuteCards);
                  setTickNow(Date.now());
                }}
                className="px-4 py-2.5 rounded-xl text-sm font-medium border"
                style={{
                  backgroundColor: 'var(--rush-surface-2)',
                  borderColor: 'var(--rush-border)',
                }}
              >
                Review Early
              </button>
            )}
            {!waitingOnMinuteCards && !showingEmptyDayLock && queue.length > 0 && mode === 'CRAM' && (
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
  const earlyRemainingSec =
    mode === 'RECALL' && isMinuteBasedLearningCard(card) && card.dueAt !== null && card.dueAt > tickNow
      ? remainingSecondsUntil(card.dueAt, tickNow)
      : 0;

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
          <div className="text-sm font-semibold truncate">{deck.title}</div>
          <div className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
            {mode === 'RECALL' ? 'Recall' : 'Cram'} · {filter === 'MCQ' ? 'Multiple Choice' : 'Flashcards'} · {index + 1} / {queue.length}
            {mode === 'RECALL' && recallStatus.pendingMinuteCount > 0
              ? ` · ${recallStatus.pendingMinuteCount} waiting`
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
      <div className="rounded-3xl p-6 sm:p-8 rush-card space-y-6">
        {earlyRemainingSec > 0 && (
          <div
            data-testid="early-learning-badge"
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border text-xs font-medium tabular-nums"
            style={{
              backgroundColor: 'var(--rush-primary-container)',
              color: 'var(--rush-on-primary-container)',
              borderColor: 'var(--rush-border)',
            }}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>Due in {formatCountdown(earlyRemainingSec)} · Early review allowed</span>
          </div>
        )}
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
              { r: 'AGAIN', label: 'Again', sub: '10m', color: '#dc2626' },
              { r: 'HARD', label: 'Hard', sub: '1d', color: '#d97706' },
              { r: 'GOOD', label: 'Good', sub: '4d', color: '#16a34a' },
              { r: 'EASY', label: 'Easy', sub: '9d', color: '#2563eb' },
            ] as { r: ReviewRating; label: string; sub: string; color: string }[]
          ).map((btn) => (
            <button
              key={btn.r}
              type="button"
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
