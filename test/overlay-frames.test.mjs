import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coverCrop } from '../src/overlay/overlay-frames.js';
import { createStepClock } from '../src/ui/frame-gate.js';

test('crop: centred, same aspect ratio as the target, no bars', () => {
  assert.deepEqual(coverCrop(1920, 1080, 480, 270), { x: 0, y: 0, width: 1920, height: 1080 });
  const square = coverCrop(1920, 1080, 300, 300);
  assert.deepEqual(square, { x: 420, y: 0, width: 1080, height: 1080 });
  const tall = coverCrop(1920, 1080, 270, 480);
  assert.ok(Math.abs(tall.width / tall.height - 270 / 480) < 1e-9 && tall.height === 1080 && Math.abs(tall.x - (1920 - tall.width) / 2) < 1e-9);
});

function stepsPerSecond(clock, hz, seconds = 2) {
  let total = 0;
  for (let frame = 0; frame < hz * seconds; frame++) total += clock((frame * 1000) / hz);
  return total / seconds;
}

test('step clock: 60 steps per second on any monitor', () => {
  for (const hz of [30, 60, 75, 144, 240]) {
    const rate = stepsPerSecond(createStepClock(60, 5), hz);
    assert.ok(Math.abs(rate - 60) <= 1, `${hz} Hz: ${rate}`);
  }
});

test('step clock: catches up a short stutter, at most five steps, starts over after a long one', () => {
  const clock = createStepClock(60, 5);
  assert.equal(clock(0), 1);
  assert.equal(clock(1000 / 60), 1);
  assert.equal(clock((3 * 1000) / 60), 2); // one frame lost
  assert.equal(clock(2000), 1); // far behind: start over, no burst
  assert.equal(clock(2000 + (5 * 1000) / 60), 5);
});
