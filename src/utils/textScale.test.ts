import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampTextScale,
  DEFAULT_TEXT_SCALE,
  MAX_TEXT_SCALE,
  MIN_TEXT_SCALE,
  TEXT_SCALE_PRESETS,
} from '../data/themes';
import { hasMidWordLineSplit, resolveSafeFontSizeBounds } from './textFit';

test('clampTextScale enforces [0.85, 1.35] bounds and safe defaults', () => {
  assert.equal(clampTextScale(undefined), DEFAULT_TEXT_SCALE);
  assert.equal(clampTextScale(null), DEFAULT_TEXT_SCALE);
  assert.equal(clampTextScale(''), DEFAULT_TEXT_SCALE);
  assert.equal(clampTextScale(Number.NaN), DEFAULT_TEXT_SCALE);
  assert.equal(clampTextScale('invalid'), DEFAULT_TEXT_SCALE);
  assert.equal(clampTextScale(0.5), MIN_TEXT_SCALE);
  assert.equal(clampTextScale(2.4), MAX_TEXT_SCALE);
  assert.equal(clampTextScale(1.15), 1.15);
  assert.equal(clampTextScale(1.3), 1.3);
});

test('TEXT_SCALE_PRESETS stay strictly ordered inside valid bounds', () => {
  assert.ok(TEXT_SCALE_PRESETS.length >= 4);
  for (let i = 0; i < TEXT_SCALE_PRESETS.length; i += 1) {
    const preset = TEXT_SCALE_PRESETS[i];
    assert.ok(preset.value >= MIN_TEXT_SCALE && preset.value <= MAX_TEXT_SCALE);
    if (i > 0) {
      assert.ok(preset.value > TEXT_SCALE_PRESETS[i - 1].value);
    }
  }
});

test('resolveSafeFontSizeBounds scales target up while preserving unscaled safe floor', () => {
  const xl = resolveSafeFontSizeBounds({ maxFontSize: 14, minFontSize: 11, textScale: 1.3 });
  assert.equal(xl.scaledMax, 18.25);
  // Floor stays at unscaled 11px so constrained words can gracefully fit without clipping
  assert.equal(xl.safeFloor, 11);

  const small = resolveSafeFontSizeBounds({ maxFontSize: 14, minFontSize: 11, textScale: 0.85 });
  assert.equal(small.scaledMax, 12);
  assert.equal(small.safeFloor, 9.25);
  assert.ok(small.safeFloor <= small.scaledMax);

  const def = resolveSafeFontSizeBounds({ maxFontSize: 14, minFontSize: 11, textScale: 1.0 });
  assert.equal(def.scaledMax, 14);
  assert.equal(def.safeFloor, 11);
});

test('hasMidWordLineSplit flags broken words and allows clean whole-word or hyphen wraps', () => {
  // "Active Day" | "s" -> offset 10 splits 'y' and 's'
  assert.equal(hasMidWordLineSplit('Active Days', [10]), true);
  // "Flashcard" | "s" -> offset 9 splits 'd' and 's'
  assert.equal(hasMidWordLineSplit('Flashcards', [9]), true);
  // "Multiple " | "Choice" -> offset 9 follows whitespace
  assert.equal(hasMidWordLineSplit('Multiple Choice', [9]), false);
  // "Multiple" | " Choice" -> offset 8 precedes whitespace
  assert.equal(hasMidWordLineSplit('Multiple Choice', [8]), false);
  // "Medical-" | "Surgical" -> offset 8 follows hyphen
  assert.equal(hasMidWordLineSplit('Medical-Surgical', [8]), false);
  // End-of-string offset is not a split
  assert.equal(hasMidWordLineSplit('Flashcards', [10]), false);
});
