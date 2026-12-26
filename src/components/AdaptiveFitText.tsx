import React, { useLayoutEffect, useRef, useState } from 'react';

export interface AdaptiveFitTextProps {
  text: string;
  maxFontSize?: number;
  minFontSize?: number;
  lineHeight?: number;
  maxLines?: number;
  as?: 'div' | 'span' | 'h1' | 'h2' | 'h3' | 'p';
  className?: string;
  style?: React.CSSProperties;
  title?: string;
}

/**
 * Estimates a close starting font size before first paint so tiles never flash
 * oversized text while awaiting ResizeObserver/layout measurement.
 */
function estimateInitialFontSize(
  text: string,
  maxFontSize: number,
  minFontSize: number,
  maxLines: number,
): number {
  const len = text.trim().length;
  const capacityPerLine = maxLines === 1 ? 22 : 18;
  const comfortableChars = capacityPerLine * maxLines;
  if (len <= comfortableChars) return maxFontSize;
  const ratio = comfortableChars / Math.max(len, 1);
  const scaled = maxFontSize * Math.sqrt(ratio);
  return Math.max(minFontSize, Math.min(maxFontSize, Math.round(scaled * 2) / 2));
}

/**
 * Automatically adjusts text font size inside fixed-size boxes, cards, and tiles
 * so longer labels shrink smoothly to fit while shorter labels keep their full size.
 * Prevents clipping, horizontal overflow, and inconsistent box expansion.
 */
export function AdaptiveFitText({
  text,
  maxFontSize = 15,
  minFontSize = 10.5,
  lineHeight = 1.24,
  maxLines = 3,
  as = 'div',
  className = '',
  style,
  title,
}: AdaptiveFitTextProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLElement | null>(null);
  const [fontSize, setFontSize] = useState<number>(() =>
    estimateInitialFontSize(text, maxFontSize, minFontSize, maxLines),
  );

  useLayoutEffect(() => {
    const container = containerRef.current;
    const el = textRef.current;
    if (!container || !el) return;

    let rafId = 0;
    let disposed = false;
    let lastWidth = -1;
    let lastHeight = -1;

    const fit = () => {
      if (disposed) return;
      const availWidth = container.clientWidth;
      if (availWidth <= 0) return;
      const availHeight = container.clientHeight;

      // Temporarily disable line-clamp while measuring natural wrapped height
      const prevClamp = el.style.webkitLineClamp;
      const prevOverflow = el.style.overflow;
      el.style.webkitLineClamp = 'unset';
      el.style.overflow = 'visible';

      const fitsAt = (size: number): boolean => {
        el.style.fontSize = `${size}px`;
        el.style.lineHeight = String(lineHeight);
        const maxAllowedByLines = size * lineHeight * maxLines + 2;
        const maxAllowedHeight =
          availHeight > 4 ? Math.min(availHeight + 1, maxAllowedByLines) : maxAllowedByLines;
        const heightOk = el.scrollHeight <= maxAllowedHeight;
        const widthOk = el.scrollWidth <= availWidth + 1;
        return heightOk && widthOk;
      };

      // Fast path: short text retains full normal maxFontSize immediately
      let best = minFontSize;
      if (fitsAt(maxFontSize)) {
        best = maxFontSize;
      } else {
        // Binary search in 0.5px increments for exact smooth fit
        let low = Math.round(minFontSize * 2);
        let high = Math.round(maxFontSize * 2);
        while (low <= high) {
          const mid = Math.floor((low + high) / 2);
          const candidate = mid / 2;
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
      el.style.webkitLineClamp = prevClamp;
      el.style.overflow = prevOverflow;

      // Snapshot dimensions after applying the fitted size so ResizeObserver
      // does not re-trigger on self-induced text height adjustments.
      lastWidth = container.clientWidth;
      lastHeight = container.clientHeight;
      setFontSize((prev) => (Math.abs(prev - best) >= 0.25 ? best : prev));
    };

    fit();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1];
        const nextWidth = entry ? Math.round(entry.contentRect.width) : container.clientWidth;
        const nextHeight = entry ? Math.round(entry.contentRect.height) : container.clientHeight;
        if (Math.abs(nextWidth - lastWidth) < 1 && Math.abs(nextHeight - lastHeight) < 1) {
          return;
        }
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
  }, [text, maxFontSize, minFontSize, lineHeight, maxLines]);

  const Tag = as;

  return (
    <div ref={containerRef} className="w-full min-w-0 max-h-full overflow-hidden">
      <Tag
        ref={textRef as React.RefObject<never>}
        title={title ?? text}
        className={`w-full min-w-0 break-words ${className}`}
        style={{
          ...style,
          fontSize: `${fontSize}px`,
          lineHeight,
          display: '-webkit-box',
          WebkitBoxOrient: 'vertical',
          WebkitLineClamp: maxLines,
          overflow: 'hidden',
          overflowWrap: 'anywhere',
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
 * large counts never wrap or clip out of view.
 */
export function AdaptiveDeckCounters({
  newCards,
  learningCards,
  reviewCards,
  maxFontSize = 12,
  minFontSize = 8.5,
  className = '',
}: AdaptiveDeckCountersProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLSpanElement | null>(null);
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

      let best = minFontSize;
      if (fitsAt(maxFontSize)) {
        best = maxFontSize;
      } else {
        let low = Math.round(minFontSize * 2);
        let high = Math.round(maxFontSize * 2);
        while (low <= high) {
          const mid = Math.floor((low + high) / 2);
          const candidate = mid / 2;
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
      setFontSize((prev) => (Math.abs(prev - best) >= 0.25 ? best : prev));
    };

    fit();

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
  }, [label, maxFontSize, minFontSize]);

  return (
    <div ref={containerRef} className={`w-full min-w-0 overflow-hidden ${className}`}>
      <span
        ref={contentRef}
        data-testid="deck-status-counters"
        aria-label={`${newCards} new, ${learningCards} learning, ${reviewCards} review`}
        className="inline-flex items-center gap-1 font-bold whitespace-nowrap tabular-nums leading-tight"
        style={{ fontSize: `${fontSize}px` }}
      >
        <span className="text-sky-600 dark:text-sky-400" title="New">
          {newCards}
        </span>
        <span className="opacity-50 font-normal">/</span>
        <span className="text-amber-600 dark:text-amber-300" title="Learning">
          {learningCards}
        </span>
        <span className="opacity-50 font-normal">/</span>
        <span className="text-emerald-600 dark:text-emerald-400" title="Review">
          {reviewCards}
        </span>
      </span>
    </div>
  );
}
