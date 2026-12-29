import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReviewHistoryEntity } from '../types/rush';
import {
  buildHeatmapCounts,
  buildYearHeatmapGrid,
  computeYearlyHeatmapStats,
  formatDateKeyLabel,
  formatLocalDateKey,
  type HeatmapCellData,
} from '../utils/deckOrganizer';
import { AdaptiveFitText } from './AdaptiveFitText';

interface StudyHeatmapProps {
  reviewHistory: readonly ReviewHistoryEntity[];
  totalCardsInCollection: number;
  onTitleClick?: () => void;
  className?: string;
}

const DAY_LABELS = ['M', '', 'W', '', 'F', '', 'S'] as const;

const CELL_SIZE_PX = 12;
const CELL_GAP_PX = 3;
const CELL_STEP_PX = CELL_SIZE_PX + CELL_GAP_PX;

function getCellBackground(level: HeatmapCellData['level']): string {
  switch (level) {
    case -2:
      return 'color-mix(in srgb, var(--rush-on-surface) 4%, transparent)';
    case -1:
      return 'color-mix(in srgb, var(--rush-on-surface) 7%, transparent)';
    case 0:
      return 'color-mix(in srgb, var(--rush-on-surface) 12%, transparent)';
    case 1:
      return 'color-mix(in srgb, var(--rush-primary) 30%, var(--rush-surface-2))';
    case 2:
      return 'color-mix(in srgb, var(--rush-primary) 55%, var(--rush-surface-2))';
    case 3:
      return 'color-mix(in srgb, var(--rush-primary) 78%, var(--rush-surface-2))';
    case 4:
    default:
      return 'var(--rush-primary)';
  }
}

export const StudyHeatmap = React.memo(function StudyHeatmap({
  reviewHistory,
  totalCardsInCollection,
  onTitleClick,
  className = '',
}: StudyHeatmapProps) {
  const today = useMemo(() => new Date(), []);
  const currentYear = today.getFullYear();
  const todayKey = useMemo(() => formatLocalDateKey(today), [today]);

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedDateKey, setSelectedDateKey] = useState<string>(todayKey);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledYearRef = useRef<number | null>(null);

  const dailyCounts = useMemo(
    () => buildHeatmapCounts(reviewHistory),
    [reviewHistory],
  );

  const earliestYear = useMemo(() => {
    let minYear = currentYear;
    for (const key of dailyCounts.keys()) {
      const y = Number.parseInt(key.slice(0, 4), 10);
      if (Number.isFinite(y) && y < minYear) minYear = y;
    }
    return Math.min(minYear, currentYear);
  }, [dailyCounts, currentYear]);

  const yearStats = useMemo(
    () =>
      computeYearlyHeatmapStats(
        dailyCounts,
        selectedYear,
        totalCardsInCollection,
        today,
      ),
    [dailyCounts, selectedYear, totalCardsInCollection, today],
  );

  const gridData = useMemo(
    () => buildYearHeatmapGrid(dailyCounts, selectedYear, today),
    [dailyCounts, selectedYear, today],
  );

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const alignScroll = () => {
      if (selectedYear === currentYear) {
        el.scrollLeft = el.scrollWidth;
      } else {
        el.scrollLeft = 0;
      }
    };
    alignScroll();
    lastScrolledYearRef.current = selectedYear;

    if (typeof ResizeObserver === 'undefined') return;
    let prevWidth = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== prevWidth) {
        prevWidth = el.clientWidth;
        if (selectedYear === currentYear) {
          el.scrollLeft = el.scrollWidth;
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [selectedYear, currentYear, gridData.weekCount]);

  const selectedCount =
    selectedDateKey > todayKey ? 0 : (dailyCounts.get(selectedDateKey) ?? 0);

  const gridWidthPx =
    gridData.weekCount <= 0
      ? 0
      : gridData.weekCount * CELL_SIZE_PX + (gridData.weekCount - 1) * CELL_GAP_PX;

  const canPrevYear = selectedYear > earliestYear - 5;
  const canNextYear = selectedYear < currentYear;

  const handleSelectPrevYear = () => {
    if (!canPrevYear) return;
    const nextYear = selectedYear - 1;
    setSelectedYear(nextYear);
    setSelectedDateKey(`${nextYear}-01-01`);
  };

  const handleSelectNextYear = () => {
    if (!canNextYear) return;
    const nextYear = selectedYear + 1;
    setSelectedYear(nextYear);
    setSelectedDateKey(nextYear === currentYear ? todayKey : `${nextYear}-01-01`);
  };

  return (
    <section
      aria-label="Study Activity Heatmap"
      data-testid="study-heatmap"
      className={`rounded-2xl p-3.5 sm:p-4 rush-card space-y-3 ${className}`}
    >
      {/* Title + Year Selector */}
      <div className="flex items-center justify-between gap-2">
        {onTitleClick ? (
          <button
            type="button"
            onClick={onTitleClick}
            data-testid="home-quick-statistics"
            className="text-sm sm:text-base font-bold tracking-tight hover:opacity-80 transition-opacity text-left"
          >
            Study Activity
          </button>
        ) : (
          <h2 className="text-sm sm:text-base font-bold tracking-tight">
            Study Activity
          </h2>
        )}

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleSelectPrevYear}
            disabled={!canPrevYear}
            aria-label="Previous Year"
            className="w-7 h-7 rounded-lg flex items-center justify-center transition-opacity hover:opacity-80 disabled:opacity-35"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span
            className="text-sm font-bold tabular-nums min-w-[44px] text-center"
            style={{ color: 'var(--rush-primary)' }}
          >
            {selectedYear}
          </span>
          <button
            type="button"
            onClick={handleSelectNextYear}
            disabled={!canNextYear}
            aria-label="Next Year"
            className="w-7 h-7 rounded-lg flex items-center justify-center transition-opacity hover:opacity-80 disabled:opacity-35"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 5 Summary Stat Tiles — responsive grid with matched equal-height tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 sm:gap-2">
        <HeatmapStatTile label="Year" value={String(yearStats.year)} />
        <HeatmapStatTile label="Cards" value={String(yearStats.totalCardsInCollection)} />
        <HeatmapStatTile label="Active Days" value={String(yearStats.activeStudyDays)} />
        <HeatmapStatTile label="Streak" value={`${yearStats.currentStreak}d`} />
        <HeatmapStatTile label="Studied" value={String(yearStats.cardsStudiedInYear)} className="col-span-2 sm:col-span-1" />
      </div>

      {/* Weekly Calendar Grid */}
      <div className="flex items-start w-full">
        {/* Day labels column (M, W, F, S) */}
        <div
          className="flex flex-col shrink-0 pr-1.5 select-none"
          style={{ paddingTop: '18px', gap: `${CELL_GAP_PX}px` }}
          aria-hidden="true"
        >
          {DAY_LABELS.map((label, idx) => (
            <div
              key={idx}
              className="flex items-center justify-end text-[10px] leading-none font-medium"
              style={{
                height: `${CELL_SIZE_PX}px`,
                width: '12px',
                color: 'var(--rush-on-muted)',
              }}
            >
              {label}
            </div>
          ))}
        </div>

        {/* Scrollable month labels + 53x7 grid */}
        <div
          ref={scrollContainerRef}
          className="flex-1 min-w-0 overflow-x-auto pb-1"
        >
          <div style={{ width: `${gridWidthPx}px` }}>
            {/* Month labels row */}
            <div
              className="relative select-none"
              style={{ height: '15px', marginBottom: `${CELL_GAP_PX}px` }}
              aria-hidden="true"
            >
              {gridData.monthLabels.map((m) => (
                <span
                  key={`${m.weekIndex}-${m.label}`}
                  className="absolute top-0 text-[10px] leading-none font-medium whitespace-nowrap"
                  style={{
                    left: `${m.weekIndex * CELL_STEP_PX}px`,
                    color: 'var(--rush-on-muted)',
                  }}
                >
                  {m.label}
                </span>
              ))}
            </div>

            {/* Weeks x 7 days grid */}
            <div
              className="flex"
              style={{ gap: `${CELL_GAP_PX}px`, contain: 'layout style paint' }}
              role="grid"
              aria-label={`Study activity heatmap for ${selectedYear}`}
            >
              {Array.from({ length: gridData.weekCount }, (_, col) => {
                const colStart = col * 7;
                return (
                  <div
                    key={col}
                    className="flex flex-col shrink-0"
                    style={{ gap: `${CELL_GAP_PX}px` }}
                  >
                    {Array.from({ length: 7 }, (_, row) => {
                      const cell = gridData.cells[colStart + row];
                      const selectable = cell.inSelectedYear && !cell.isFuture;
                      const isSelected =
                        cell.inSelectedYear && cell.dateKey === selectedDateKey;
                      const title = cell.inSelectedYear
                        ? `${formatDateKeyLabel(cell.dateKey)}: ${cell.count} card${cell.count === 1 ? '' : 's'} studied`
                        : undefined;

                      return (
                        <button
                          key={cell.dateKey}
                          type="button"
                          disabled={!selectable}
                          onClick={() => {
                            if (selectable) setSelectedDateKey(cell.dateKey);
                          }}
                          title={title}
                          aria-label={title}
                          className="block p-0 border-0 rounded-[3px] focus:outline-none"
                          style={{
                            width: `${CELL_SIZE_PX}px`,
                            height: `${CELL_SIZE_PX}px`,
                            backgroundColor: getCellBackground(cell.level),
                            boxShadow: isSelected
                              ? 'inset 0 0 0 1.5px var(--rush-on-surface)'
                              : undefined,
                            cursor: selectable ? 'pointer' : 'default',
                          }}
                        />
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom status + intensity legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <span
          className="text-xs font-medium tabular-nums"
          style={{ color: 'var(--rush-primary)' }}
          data-testid="heatmap-selected-summary"
        >
          {formatDateKeyLabel(selectedDateKey)}: {selectedCount} card
          {selectedCount === 1 ? '' : 's'} studied
        </span>

        <div className="flex items-center gap-1 text-[0.6875rem]" style={{ color: 'var(--rush-on-muted)' }}>
          <span>Less</span>
          {([0, 1, 2, 3, 4] as const).map((lvl) => (
            <span
              key={lvl}
              className="inline-block w-[9px] h-[9px] rounded-[2px]"
              style={{ backgroundColor: getCellBackground(lvl) }}
            />
          ))}
          <span>More</span>
        </div>
      </div>
    </section>
  );
});

function HeatmapStatTile({
  label,
  value,
  className = '',
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div
      data-testid={`heatmap-stat-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
      className={`rounded-[10px] px-2 py-2 min-h-[3.5rem] h-full w-full flex flex-col items-center justify-center text-center rush-subsurface min-w-0 ${className}`}
    >
      <AdaptiveFitText
        text={value}
        maxFontSize={14}
        minFontSize={10.5}
        maxLines={1}
        allowEllipsis={false}
        className="font-bold tabular-nums text-center"
        style={{ color: 'var(--rush-primary)' }}
      />
      <AdaptiveFitText
        text={label}
        maxFontSize={11}
        minFontSize={9.5}
        maxLines={2}
        allowEllipsis={false}
        className="text-center tracking-tight mt-0.5"
        style={{ color: 'var(--rush-on-muted)' }}
      />
    </div>
  );
}
