import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EQ_PRESETS,
  MAX_BANDS,
  bandsFromSaved,
  formatHz,
  hzToPosition,
  neutralBands,
  normalizeBand,
  positionToHz,
  sameBands,
  typeForFrequency,
} from '../src/audio/eq-bands.js';

test('Old ten-band gains become points only where a band did something, with the same filters', () => {
  const bands = bandsFromSaved({ gains: [-3, 0, 0, 0, 2, 4, 0, 0, 0, 1.5] });
  assert.deepEqual(bands, [
    { type: 'lowshelf', frequency: 31, gain: -3, q: 1.4 },
    { type: 'peaking', frequency: 500, gain: 2, q: 1.4 },
    { type: 'peaking', frequency: 1000, gain: 4, q: 1.4 },
    { type: 'highshelf', frequency: 16000, gain: 1.5, q: 1.4 },
  ]);
});

test('Flat old gains, nothing saved or garbage give the starting points', () => {
  for (const saved of [undefined, null, {}, { gains: Array(10).fill(0) }, { gains: [1, 2] }, { bands: [] }]) {
    assert.deepEqual(bandsFromSaved(saved), neutralBands());
  }
  assert.ok(sameBands(neutralBands(), EQ_PRESETS.neutral));
});

test('Saved points are cleaned, limited and sorted by frequency', () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ type: 'peaking', frequency: 20000 - i * 1000, gain: 1, q: 1 }));
  assert.equal(bandsFromSaved({ bands: many }).length, MAX_BANDS);
  const bands = bandsFromSaved({ bands: [{ type: 'notch', frequency: 99999, gain: 40, q: 0 }, { type: 'lowshelf', frequency: 5, gain: -3.26 }] });
  assert.deepEqual(bands, [
    { type: 'lowshelf', frequency: 20, gain: -3.5, q: 1 },
    { type: 'peaking', frequency: 20000, gain: 12, q: 0.3 },
  ]);
});

test('Values are rounded to what the panel shows', () => {
  assert.deepEqual(normalizeBand({ type: 'peaking', frequency: 181.6, gain: 2.74, q: 2.345 }), { type: 'peaking', frequency: 182, gain: 2.5, q: 2.35 });
});

test('Presets all have the same five points', () => {
  for (const bands of Object.values(EQ_PRESETS)) {
    assert.deepEqual(bands.map((band) => band.frequency), [80, 250, 1000, 4000, 10000]);
    assert.ok(bands.every((band) => Math.abs(band.gain) <= 12));
  }
});

test('Log scale and labels', () => {
  assert.equal(hzToPosition(20), 0);
  assert.equal(hzToPosition(20000), 1);
  assert.ok(Math.abs(positionToHz(hzToPosition(440)) - 440) < 1e-6);
  assert.deepEqual([50, 1000, 2500, 12000].map(formatHz), ['50', '1k', '2.5k', '12k']);
  assert.deepEqual([30, 500, 15000].map(typeForFrequency), ['lowshelf', 'peaking', 'highshelf']);
});
