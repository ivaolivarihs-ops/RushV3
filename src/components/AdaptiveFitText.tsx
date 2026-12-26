import React, { useLayoutEffect, useRef, useState } from 'react';

export interface AdaptiveFitTextProps {
  text: string;
  maxFontSize?: number;
  minFontSize?: number;
  lineHeight?: number;
  maxLines?: number;
  /** Optional hard height cap (px) so text shrinks to fit a fixed box rather than expanding it. */
  maxHeight?: number;
  as?: 'div' | 'span' | 'h1' | 'h2' | 'h3' | 'p';
  className?: string;
  style?: React.CSSProperties;
  title?: string;
}

/**
 * Estimates a close starting font size before first paint so tiles never flash
 * oversized text while awaiting layout measurement.
 */
function estimateInitialFontSize(
  text: string,
  maxFontSize: number,
  minFontSize: number,
  maxLines: number,
): number {
  const trimmed = text.trim();
  const len = trimmed.length;
  const capacityPerLine = maxLines === 1 ? 16 : 13;
  const comfortableChars = capacityPerLine * maxLines;
  if (len <= comfortableChars) return maxFontSize;
  const ratio = comfortableChars / Math.max(len, 1);
  const scaled = maxFontSize * Math.sqrt(ratio);
  return Math.max(minFontSize, Math.min(maxFontSize, Math.round(scaled * 4) / 4));
}

/**
 * Automatically reduces font size inside fixed-size boxes, cards, and tiles so
 * long deck titles, single long words, and labels shrink smoothly to fit instead
 * of growing the box, splitting mid-word, or clipping early.
 */
export function AdaptiveFitText({
  text,
  maxFontSize = 15,
  minFontSize = 8,
  lineHeight = 1.18,
  maxLines = 2,
  maxHeight,
  as = 'div',
  className = '',
  style,
  title,
}: AdaptiveFitTextProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLElement | null>(null);
  const safeMin = Math.min(minFontSize, maxFontSize);
  const [fontSize, setFontSize] = useState<number>(() =>
    estimateInitialFontSize(text, maxFontSize, safeMin, maxLines),
  );
  const [needsHardBreak, setNeedsHardBreak] = useState<boolean>(false);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const el = textRef.current;
    if (!container || !el) return;

    let rafId = 0;
    let disposed = false;
    let lastWidth = -1;

    const fit = () => {
      if (disposed) return;
      const availWidth = container.clientWidth;
      if (availWidth <= 0) return;

      // Save visual clamping styles and measure in pure block flow with normal
      // word wrapping so long words (e.g. "Cardiovascular", "Pathophysiology")
      // trigger shrinking instead of silently splitting mid-word at full size.
      const prevDisplay = el.style.display;
      const prevClamp = el.style.webkitLineClamp;
      const prevOverflow = el.style.overflow;
      const prevOverflowWrap = el.style.overflowWrap;
      const prevWordBreak = el.style.wordBreak;
      const prevWhiteSpace = el.style.whiteSpace;

      el.style.display = 'block';
      el.style.webkitLineClamp = 'unset';
      el.style.overflow = 'visible';
      el.style.overflowWrap = 'normal';
      el.style.wordBreak = 'normal';
      el.style.whiteSpace = maxLines === 1 ? 'nowrap' : 'normal';

      const fitsAt = (size: number): boolean => {
        el.style.fontSize = `${size}px`;
        el.style.lineHeight = String(lineHeight);
        const lineBudgetHeight = Math.ceil(size * lineHeight * maxLines) + 1.5;
        const allowedHeight =
          maxHeight && maxHeight > 0
            ? Math.min(maxHeight + 0.5, lineBudgetHeight)
            : lineBudgetHeight;
        // scrollWidth > availWidth catches single long words wider than the box
        // scrollHeight > allowedHeight catches wrapping onto more than maxLines or exceeding maxHeight
        const widthOk = el.scrollWidth <= availWidth + 0.5;
        const heightOk = el.scrollHeight <= allowedHeight;
        return widthOk && heightOk;
      };

      let best = safeMin;
      let stillOverflowsAtMin = false;

      if (fitsAt(maxFontSize)) {
        best = maxFontSize;
      } else if (!fitsAt(safeMin)) {
        best = safeMin;
        stillOverflowsAtMin = true;
      } else {
        // Binary search in 0.25px steps for exact smooth fit
        let low = Math.round(safeMin * 4);
        let high = Math.round(maxFontSize * 4);
        while (low <= high) {
          const mid = Math.floor((low + high) / 2);
          const candidate = mid / 4;
          if (fitsAt(candidate)) {
            best = candidate;
            low = mid + 1;
          } else {
            high = mid - 1;
          }
        }
      }

      el.style.fontSize = `${best}px`;
      el.style.lineHeight = String(lineHeight);
      el.style.display = prevDisplay;
      el.style.webkitLineClamp = prevClamp;
      el.style.overflow = prevOverflow;
      el.style.overflowWrap = stillOverflowsAtMin ? 'anywhere' : prevOverflowWrap;
      el.style.wordBreak = prevWordBreak;
      el.style.whiteSpace = prevWhiteSpace;

      lastWidth = container.clientWidth;
      setFontSize((prev) => (Math.abs(prev - best) >= 0.2 ? best : prev));
      setNeedsHardBreak((prev) => (prev !== stillOverflowsAtMin ? stillOverflowsAtMin : prev));
    };

    fit();

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!disposed) fit();
      });
    }

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1];
        const nextWidth = entry ? Math.round(entry.contentRect.width) : container.clientWidth;
        if (Math.abs(nextWidth - lastWidth) < 1) return;
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          fit();
        });
      });
      ro.observe(container);
      return () => {
        disposed = true;
        cancelAnimationFrame(rafId);
        ro.disconnect();
      };
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
    };
  }, [text, maxFontSize, safeMin, lineHeight, maxLines, maxHeight]);

  const Tag = as;

  return (
    <div
      ref={containerRef}
      className="w-full min-w-0 overflow-hidden"
      style={maxHeight && maxHeight > 0 ? { maxHeight: `${maxHeight}px` } : undefined}
    >
      <Tag
        ref={textRef as React.RefObject<never>}
        title={title ?? text}
        data-fitted-font-size={fontSize}
        className={`w-full min-w-0 ${className}`}
        style={{
          ...style,
          fontSize: `${fontSize}px`,
          lineHeight,
          display: maxLines === 1 ? 'block' : '-webkit-box',
          WebkitBoxOrient: maxLines === 1 ? undefined : 'vertical',
          WebkitLineClamp: maxLines === 1 ? undefined : maxLines,
          whiteSpace: maxLines === 1 ? 'nowrap' : 'normal',
          textOverflow: 'ellipsis',
          overflow: 'hidden',
          overflowWrap: needsHardBreak ? 'anywhere' : 'normal',
        }}
      >
        {text}
      </Tag>
    </div>
  );
}

export interface AdaptiveDeckCountersProps {
  newCards: number;
  learningCards: number;
  reviewCards: number;
  maxFontSize?: number;
  minFontSize?: number;
  className?: string;
}

/**
 * Always-visible single-line New / Learning / Review (0 / 0 / 0) counter
 * that automatically scales its font size down inside narrow cards so
 * large counts never wrap, expand the box, or clip out of view.
 */
export function AdaptiveDeckCounters({
  newCards,
  learningCards,
  reviewCards,
  maxFontSize = 11.5,
  minFontSize = 7.5,
  className = '',
}: AdaptiveDeckCountersProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLSpanElement | null>(null);
  const safeMin = Math.min(minFontSize, maxFontSize);
  const [fontSize, setFontSize] = useState<number>(maxFontSize);

  const label = `${newCards} / ${learningCards} / ${reviewCards}`;

  useLayoutEffect(() => {
    const container = containerRef.current;
    const el = contentRef.current;
    if (!container || !el) return;

    let rafId = 0;
    let disposed = false;
    let lastWidth = -1;

    const fit = () => {
      if (disposed) return;
      const availWidth = container.clientWidth;
      if (availWidth <= 0) return;

      const fitsAt = (size: number): boolean => {
        el.style.fontSize = `${size}px`;
        return el.scrollWidth <= availWidth + 0.5;
      };

      let best = safeMin;
      if (fitsAt(maxFontSize)) {
        best = maxFontSize;
      } else if (!fitsAt(safeMin)) {
        best = safeMin;
      } else {
        let low = Math.round(safeMin * 4);
        let high = Math.round(maxFontSize * 4);
        while (low <= high) {
          const mid = Math.floor((low + high) / 2);
          const candidate = mid / 4;
          if (fitsAt(candidate)) {
            best = candidate;
            low = mid + 1;
          } else {
            high = mid - 1;
          }
        }
      }

      el.style.fontSize = `${best}px`;
      lastWidth = container.clientWidth;
      setFontSize((prev) => (Math.abs(prev - best) >= 0.2 ? best : prev));
    };

    fit();

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!disposed) fit();
      });
    }

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1];
        const nextWidth = entry ? Math.round(entry.contentRect.width) : container.clientWidth;
        if (Math.abs(nextWidth - lastWidth) < 1) return;
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => fit());
      });
      ro.observe(container);
      return () => {
        disposed = true;
        cancelAnimationFrame(rafId);
        ro.disconnect();
      };
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
    };
  }, [label, maxFontSize, safeMin]);

  return (
    <div ref={containerRef} className={`w-full min-w-0 overflow-hidden ${className}`}>
      <span
        ref={contentRef}
        data-testid="deck-status-counters"
        data-fitted-font-size={fontSize}
        aria-label={`${newCards} new, ${learningCards} learning, ${reviewCards} review`}
        className="inline-flex items-center gap-0.5 sm:gap-1 font-bold whitespace-nowrap tabular-nums leading-tight"
        style={{ fontSize: `${fontSize}px` }}
      >
        <span className="text-blue-700 dark:text-[#7BB8FF]" title="New">
          {newCards}
        </span>
        <span className="opacity-50 font-normal">/</span>
        <span className="text-amber-600 dark:text-[#F6CE5B]" title="Learning">
          {learningCards}
        </span>
        <span className="opacity-50 font-normal">/</span>
        <span className="text-emerald-600 dark:text-[#66E2A0]" title="Review">
          {reviewCards}
        </span>
      </span>
    </div>
  );
}
