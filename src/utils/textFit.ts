import { clampTextScale } from '../data/themes';

export interface SafeFontSizeBounds {
  /** Desired font size at the user's selected Text Size scale (px). */
  scaledMax: number;
  /**
   * Lowest font size allowed before giving up on shrinking.
   * Never multiplied above the original unscaled size so constrained labels can
   * fall back to their original readable size rather than clipping or splitting words.
   */
  safeFloor: number;
}

const QUARTER_STEP = 4;

function roundQuarter(value: number): number {
  return Math.round(value * QUARTER_STEP) / QUARTER_STEP;
}

/**
 * Computes the target scaled font size and the safe fallback floor for a UI label.
 *
 * Priority rule:
 * - Honor the user's Text Size setting whenever the complete text fits naturally.
 * - If a single word would split mid-word or overflow at larger text sizes, allow
 *   stepping smoothly back toward the original unscaled size (down to `minFontSize`)
 *   instead of clipping letters or inserting ellipses (`...`).
 */
export function resolveSafeFontSizeBounds(params: {
  maxFontSize: number;
  minFontSize: number;
  textScale: number;
}): SafeFontSizeBounds {
  const safeScale = clampTextScale(params.textScale);
  const safeBaseMax = Math.max(8, params.maxFontSize);
  const safeBaseMin = Math.max(8, Math.min(safeBaseMax, params.minFontSize));

  const scaledMax = roundQuarter(safeBaseMax * safeScale);
  // When textScale < 1 (Smaller), floor scales down proportionally too;
  // when textScale >= 1 (Default/Larger/XL), floor stays at unscaled safeBaseMin
  // so constrained labels preserve complete, readable words instead of cutting off.
  const floorBase = safeScale < 1 ? safeBaseMin * safeScale : safeBaseMin;
  const safeFloor = Math.min(scaledMax, roundQuarter(Math.max(8, floorBase)));

  return { scaledMax, safeFloor };
}

const ALLOWED_BREAK_CHARS = new Set(['-', '/', '·', '—', '–', '•']);

/**
 * Detects whether any line wrap boundary splits an individual word mid-word
 * (e.g. "Active Day\ns" or "Flashcard\ns"), while allowing clean whole-word
 * wraps ("Multiple\nChoice") and natural punctuation breaks ("Medical-\nSurgical").
 */
export function hasMidWordLineSplit(text: string, lineEndOffsets: readonly number[]): boolean {
  if (!text || lineEndOffsets.length === 0) return false;
  for (const rawEnd of lineEndOffsets) {
    if (rawEnd <= 0 || rawEnd >= text.length) continue;
    const prev = text[rawEnd - 1];
    const next = text[rawEnd];
    if (!prev || !next) continue;
    if (/\s/.test(prev) || /\s/.test(next)) continue;
    if (ALLOWED_BREAK_CHARS.has(prev) || ALLOWED_BREAK_CHARS.has(next)) continue;
    return true;
  }
  return false;
}
