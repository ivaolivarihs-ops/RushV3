import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clampTextScale } from '../data/themes';
import { resolveSafeFontSizeBounds } from '../utils/textFit';

export interface AdaptiveFitTextProps {
  text: string;
  maxFontSize?: number;
  minFontSize?: number;
  lineHeight?: number;
  maxLines?: number;
  /** Optional height cap (px at 100% text scale); scales proportionally with global Text Size. */
  maxHeight?: number;
  /**
   * Only show `...` truncation when explicitly opted in (e.g. long multi-paragraph notes).
   * UI labels, cards, buttons, and option titles default to `false` so words are never hidden
   * simply because the user selected a larger Text Size.
   */
  allowEllipsis?: boolean;
  /**
   * Optional upper cap (in rendered px) for synchronizing a sibling group of cards
   * (e.g. Flashcards + Multiple Choice) so neighboring labels render at identical size.
   */
  maxAllowedFontSize?: number;
  /**
   * Reports this element's natural fitted font size (before applying `maxAllowedFontSize`)
   * so parent layouts can synchronize sibling cards without oscillation.
   */
  onFittedFontSize?: (size: number) => void;
  as?: 'div' | 'span' | 'h1' | 'h2' | 'h3' | 'p';
  className?: string;
  style?: React.CSSProperties;
  title?: string;
}

function readDocumentTextScale(): number {
  if (typeof document === 'undefined') return 1;
  const fromAttr = document.documentElement.dataset.textScale;
  if (fromAttr) return clampTextScale(Number(fromAttr));
  const fromVar = getComputedStyle(document.documentElement)
    .getPropertyValue('--rush-text-scale')
    .trim();
  return fromVar ? clampTextScale(Number(fromVar)) : 1;
}

export function useDocumentTextScale(): number {
  const [scale, setScale] = useState<number>(() => readDocumentTextScale());

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const sync = () => {
      const next = readDocumentTextScale();
      setScale((prev) => (Math.abs(prev - next) >= 0.005 ? next : prev));
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-text-scale', 'style'],
    });
    return () => observer.disconnect();
  }, []);

  return scale;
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
 * Scales smoothly with the global RUSH Text Size setting while guaranteeing
 * complete, readable words:
 * 1. Wraps naturally at whole-word boundaries (`overflow-wrap: normal`).
 * 2. Allows containers to expand when `maxLines > 1`.
 * 3. If a single word or label would clip or split mid-word at a larger Text Size,
 *    gracefully steps back toward the original readable size (`minFontSize`) instead
 *    of cutting off letters or inserting ellipses (`...`).
 */
export function AdaptiveFitText({
  text,
  maxFontSize = 15,
  minFontSize = 11,
  lineHeight = 1.24,
  maxLines = 3,
  maxHeight,
  allowEllipsis = false,
  maxAllowedFontSize,
  onFittedFontSize,
  as = 'div',
  className = '',
  style,
  title,
}: AdaptiveFitTextProps) {
  const textScale = useDocumentTextScale();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLElement | null>(null);
  const onFittedRef = useRef(onFittedFontSize);
  onFittedRef.current = onFittedFontSize;

  const { scaledMax, safeFloor } = resolveSafeFontSizeBounds({
    maxFontSize,
    minFontSize,
    textScale,
  });
  const scaledMaxHeight =
    maxHeight && maxHeight > 0 ? Math.ceil(maxHeight * Math.max(1, textScale)) : undefined;

  const [naturalFontSize, setNaturalFontSize] = useState<number>(() =>
    estimateInitialFontSize(text, scaledMax, safeFloor, maxLines),
  );
  const [needsHardBreak, setNeedsHardBreak] = useState<boolean>(false);

  const effectiveFontSize =
    maxAllowedFontSize != null && Number.isFinite(maxAllowedFontSize)
      ? Math.max(safeFloor, Math.min(naturalFontSize, maxAllowedFontSize))
      : naturalFontSize;

  useLayoutEffect(() => {
    const container = containerRef.current;
    const el = textRef.current;
    if (!container || !el) return;

    let rafId = 0;
    let disposed = false;
    let lastWidth = -1;

    const fit = () => {
      if (disposed) return;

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
      el.style.lineHeight = String(lineHeight);
      // Probe at scaledMax first so shrink-to-fit badges (inline-flex + max-w-full)
      // expand to their true available width ceiling before measuring.
      el.style.fontSize = `${scaledMax}px`;

      const availWidth = container.clientWidth;
      if (availWidth <= 0) {
        el.style.display = prevDisplay;
        el.style.webkitLineClamp = prevClamp;
        el.style.overflow = prevOverflow;
        el.style.overflowWrap = prevOverflowWrap;
        el.style.wordBreak = prevWordBreak;
        el.style.whiteSpace = prevWhiteSpace;
        return;
      }

      const fitsAt = (size: number): boolean => {
        el.style.fontSize = `${size}px`;
        el.style.lineHeight = String(lineHeight);
        const lineBudgetHeight = Math.ceil(size * lineHeight * maxLines) + 2;
        const allowedHeight =
          scaledMaxHeight && scaledMaxHeight > 0
            ? Math.min(scaledMaxHeight + 1, lineBudgetHeight)
            : lineBudgetHeight;
        // With overflow-wrap: normal, ANY unbroken word wider than availWidth increases scrollWidth!
        const widthOk = el.scrollWidth <= availWidth + 0.5;
        const heightOk = el.scrollHeight <= allowedHeight;
        return widthOk && heightOk;
      };

      let best = safeFloor;
      let stillOverflowsAtFloor = false;

      if (fitsAt(scaledMax)) {
        best = scaledMax;
      } else if (!fitsAt(safeFloor)) {
        best = safeFloor;
        stillOverflowsAtFloor = true;
      } else {
        let low = Math.round(safeFloor * 4);
        let high = Math.round(scaledMax * 4);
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

      const appliedSize =
        maxAllowedFontSize != null && Number.isFinite(maxAllowedFontSize)
          ? Math.max(safeFloor, Math.min(best, maxAllowedFontSize))
          : best;

      el.style.fontSize = `${appliedSize}px`;
      el.style.lineHeight = String(lineHeight);
      el.style.display = prevDisplay;
      el.style.webkitLineClamp = prevClamp;
      el.style.overflow = prevOverflow;
      el.style.overflowWrap = stillOverflowsAtFloor ? 'break-word' : 'normal';
      el.style.wordBreak = prevWordBreak;
      el.style.whiteSpace = prevWhiteSpace;

      lastWidth = container.clientWidth;
      setNaturalFontSize((prev) => (Math.abs(prev - best) >= 0.2 ? best : prev));
      setNeedsHardBreak((prev) => (prev !== stillOverflowsAtFloor ? stillOverflowsAtFloor : prev));
      onFittedRef.current?.(best);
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
  }, [text, scaledMax, safeFloor, lineHeight, maxLines, scaledMaxHeight, maxAllowedFontSize]);

  const Tag = as;
  const shouldClampWithEllipsis = allowEllipsis && needsHardBreak;

  return (
    <div
      ref={containerRef}
      className="w-full min-w-0"
      style={scaledMaxHeight && scaledMaxHeight > 0 ? { maxHeight: `${scaledMaxHeight}px`, overflow: 'hidden' } : undefined}
    >
      <Tag
        ref={textRef as React.RefObject<never>}
        title={title ?? text}
        data-fitted-font-size={effectiveFontSize}
        className={`w-full min-w-0 ${className}`}
        style={{
          ...style,
          fontSize: `${effectiveFontSize}px`,
          lineHeight,
          display: shouldClampWithEllipsis && maxLines > 1 ? '-webkit-box' : 'block',
          WebkitBoxOrient: shouldClampWithEllipsis && maxLines > 1 ? 'vertical' : undefined,
          WebkitLineClamp: shouldClampWithEllipsis && maxLines > 1 ? maxLines : undefined,
          whiteSpace: maxLines === 1 ? 'nowrap' : 'normal',
          textOverflow: shouldClampWithEllipsis ? 'ellipsis' : 'clip',
          overflow: shouldClampWithEllipsis ? 'hidden' : 'visible',
          overflowWrap: needsHardBreak ? 'break-word' : 'normal',
          wordBreak: 'normal',
          hyphens: 'none',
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
 * Always-visible New / Learning / Review (0 / 0 / 0) counter that respects
 * the global Text Size setting while cleanly fitting inside narrow deck tiles.
 */
export function AdaptiveDeckCounters({
  newCards,
  learningCards,
  reviewCards,
  maxFontSize = 11.5,
  minFontSize = 8.5,
  className = '',
}: AdaptiveDeckCountersProps) {
  const textScale = useDocumentTextScale();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLSpanElement | null>(null);
  const { scaledMax, safeFloor } = resolveSafeFontSizeBounds({
    maxFontSize,
    minFontSize,
    textScale,
  });
  const [fontSize, setFontSize] = useState<number>(scaledMax);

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

      let best = safeFloor;
      if (fitsAt(scaledMax)) {
        best = scaledMax;
      } else if (!fitsAt(safeFloor)) {
        best = safeFloor;
      } else {
        let low = Math.round(safeFloor * 4);
        let high = Math.round(scaledMax * 4);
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
  }, [label, scaledMax, safeFloor]);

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
