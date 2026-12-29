import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_TEXT_SCALE,
  MAX_TEXT_SCALE,
  MIN_TEXT_SCALE,
  TEXT_SCALE_PRESETS,
  clampTextScale,
} from '../data/themes';

test('clampTextScale enforces [0.85, 1.35] bounds and safe defaults', () => {
  assert.equal(clampTextScale(undefined), DEFAULT_TEXT_SCALE);
  assert.equal(clampTextScale(null), DEFAULT_TEXT_SCALE);
  assert.equal(clampTextScale(Number.NaN), DEFAULT_TEXT_SCALE);
  assert.equal(clampTextScale('invalid'), DEFAULT_TEXT_SCALE);

  assert.equal(clampTextScale(0.4), MIN_TEXT_SCALE);
  assert.equal(clampTextScale(0.85), 0.85);
  assert.equal(clampTextScale(1.0), 1.0);
  assert.equal(clampTextScale(1.15), 1.15);
  assert.equal(clampTextScale(1.3000001), 1.3);
  assert.equal(clampTextScale(2.5), MAX_TEXT_SCALE);
});

test('TEXT_SCALE_PRESETS stay strictly ordered inside valid bounds', () => {
  assert.ok(TEXT_SCALE_PRESETS.length >= 4);
  for (let i = 0; i < TEXT_SCALE_PRESETS.length; i++) {
    const val = TEXT_SCALE_PRESETS[i].value;
    assert.ok(val >= MIN_TEXT_SCALE && val <= MAX_TEXT_SCALE);
    if (i > 0) {
      assert.ok(val > TEXT_SCALE_PRESETS[i - 1].value);
    }
  }
});
