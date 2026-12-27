import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EQ_PRESETS,
  MAX_BANDS,
  bandResponseDb,
  curveDb,
  curveFromBands,
  curveToBank,
  equalizerFromSaved,
  bandsFromSaved,
  gainForHandle,
  handleDb,
  formatHz,
  hzToPosition,
  neutralBands,
  normalizeBand,
  positionToHz,
  sameBands,
  shelfTypeFor,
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

test('Presets stay within the limits and use different places', () => {
  const places = new Set();
  for (const bands of Object.values(EQ_PRESETS)) {
    assert.ok(bands.length >= 2 && bands.length <= MAX_BANDS);
    assert.ok(bands.every((band) => Math.abs(band.gain) <= 12 && band.frequency >= 20));
    assert.deepEqual(bands, [...bands].sort((a, b) => a.frequency - b.frequency));
    places.add(bands.map((band) => band.frequency).join());
  }
  assert.equal(places.size, Object.keys(EQ_PRESETS).length);
});

test('Drawn response: a bell reaches its level at its frequency, a shelf half of it, far away nothing', () => {
  const bell = { type: 'peaking', frequency: 1000, gain: 6, q: 1 };
  assert.ok(Math.abs(bandResponseDb(bell, 1000) - 6) < 0.01);
  assert.ok(Math.abs(bandResponseDb(bell, 20)) < 0.1);
  const low = { type: 'lowshelf', frequency: 100, gain: -8, q: 1 };
  assert.ok(Math.abs(bandResponseDb(low, 100) - -4) < 0.05);
  assert.ok(Math.abs(bandResponseDb(low, 20) - -8) < 0.5);
  assert.ok(Math.abs(bandResponseDb(low, 5000)) < 0.1);
  const high = { type: 'highshelf', frequency: 8000, gain: 4, q: 1 };
  assert.ok(Math.abs(bandResponseDb(high, 8000) - 2) < 0.05);
  assert.equal(handleDb(low), -4);
  assert.equal(gainForHandle('lowshelf', -4), -8);
  assert.equal(handleDb(bell), 6);
});

test('Log scale and labels', () => {
  assert.equal(hzToPosition(20), 0);
  assert.equal(hzToPosition(20000), 1);
  assert.ok(Math.abs(positionToHz(hzToPosition(440)) - 440) < 1e-6);
  assert.deepEqual([50, 1000, 2500, 12000].map(formatHz), ['50', '1k', '2.5k', '12k']);
  assert.deepEqual([30, 500, 15000].map(typeForFrequency), ['lowshelf', 'peaking', 'highshelf']);
});

test('A shelf points outwards: treble shelf in the bass becomes a bass shelf, and saved ones are put right', () => {
  assert.equal(shelfTypeFor({ type: 'highshelf', frequency: 50 }), 'lowshelf');
  assert.equal(shelfTypeFor({ type: 'lowshelf', frequency: 5000 }), 'highshelf');
  assert.equal(shelfTypeFor({ type: 'lowshelf', frequency: 120 }), 'lowshelf');
  assert.equal(shelfTypeFor({ type: 'peaking', frequency: 50 }), 'peaking');
  assert.deepEqual(bandsFromSaved({ bands: [{ type: 'highshelf', frequency: 50, gain: 8, q: 1 }] })[0].type, 'lowshelf');
});

test('Simple mode: the curve runs through every point without overshooting, level beyond the ends', () => {
  const points = [{ frequency: 60, gain: 6 }, { frequency: 500, gain: -4 }, { frequency: 4000, gain: 5 }];
  for (const point of points) assert.ok(Math.abs(curveDb(points, point.frequency) - point.gain) < 1e-9);
  assert.equal(curveDb(points, 20), 6);
  assert.equal(curveDb(points, 18000), 5);
  for (let hz = 60; hz <= 500; hz *= 1.1) assert.ok(curveDb(points, hz) <= 6 && curveDb(points, hz) >= -4);
  assert.equal(curveDb([], 1000), 0);
});

test('The filter bank plays every preset curve within 1 dB', () => {
  for (const [name, preset] of Object.entries(EQ_PRESETS)) {
    const curve = curveFromBands(preset, 44100);
    const bank = curveToBank(curve, 44100);
    let worst = 0;
    for (let i = 0; i < 120; i++) {
      const hz = 20 * 900 ** (i / 119);
      const played = bank.reduce((sum, filter) => sum + bandResponseDb(filter, hz, 44100), 0);
      worst = Math.max(worst, Math.abs(played - curveDb(curve, hz)));
    }
    assert.ok(worst < 1, `${name}: ${worst.toFixed(2)} dB`);
  }
});

test('Saved state: old sliders become simple-mode points, pro points keep pro mode', () => {
  const old = equalizerFromSaved({ gains: [6, 4, 0, -3, -4, 0, 2, 3, 5, 5] });
  assert.equal(old.mode, 'curve');
  assert.deepEqual(old.curve.map((point) => point.gain), [6, 4, 0, -3, -4, 0, 2, 3, 5, 5]);
  assert.equal(equalizerFromSaved({ bands: [{ type: 'peaking', frequency: 300, gain: 2, q: 1 }] }).mode, 'pro');
  const fresh = equalizerFromSaved(undefined);
  assert.equal(fresh.mode, 'curve');
  assert.deepEqual(fresh.curve.map((point) => point.frequency), [60, 250, 1000, 4000, 12000]);
});
