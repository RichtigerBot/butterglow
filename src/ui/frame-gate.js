// Decides for each monitor frame whether Milkdrop draws. Returns true for "skip this time".
// The clock is carried forward instead of restarted, so on average exactly `rate` frames/s come out.
// 1 ms of slack, because the monitor's frame times vary slightly. 0 means: draw every frame.
export function createFrameGate() {
  let next = -Infinity;
  return (now, rate) => {
    if (!(rate > 0)) {
      next = -Infinity;
      return false;
    }
    const interval = 1000 / rate;
    if (now < next - 1) return true;
    // Far behind (tab in the background, long frame): start over instead of catching up.
    next = now - next > interval ? now + interval : next + interval;
    return false;
  };
}

// A fixed pace of `rate` steps per second, independent of the monitor: returns how many steps are due now (0 = draw
// nothing). After a short stutter it catches up at most `maxCatchUp` steps; further behind, it starts over.
export function createStepClock(rate = 60, maxCatchUp = 5) {
  const interval = 1000 / rate;
  let next = null;
  return (now) => {
    if (next === null || now - next > maxCatchUp * interval) next = now;
    if (now < next - 1) return 0;
    const steps = Math.min(maxCatchUp, Math.floor((now - next + 1) / interval) + 1);
    next += steps * interval;
    return steps;
  };
}
