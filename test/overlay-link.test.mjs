import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOverlayLink, normalizeConfig, retryDelay } from '../src/overlay/overlay-link.js';

// A WebSocket that records what is sent; the test plays the overlay.
function harness() {
  const sockets = [];
  const timers = [];
  let clock = 0;
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.bufferedAmount = 0;
      this.sent = [];
      this.closedWith = null;
      sockets.push(this);
    }
    send(data) {
      this.sent.push(data);
    }
    close(code) {
      this.closedWith = code;
      this.readyState = 3;
    }
    // overlay side
    open() {
      this.readyState = 1;
      this.onopen?.();
    }
    receive(message) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
    drop(code) {
      this.readyState = 3;
      this.onclose?.({ code });
    }
    texts() {
      return this.sent.filter((data) => typeof data === 'string').map((data) => JSON.parse(data));
    }
  }
  const statuses = [];
  const link = createOverlayLink({
    version: '0.1.4',
    onStatus: (status) => statuses.push(status),
    WebSocketImpl: FakeSocket,
    setTimer: (callback, ms) => timers.push({ callback, ms }) - 1,
    clearTimer: (id) => {
      if (id !== null && id !== undefined && timers[id]) timers[id].cancelled = true;
    },
    now: () => clock,
  });
  const runTimers = () => {
    const due = timers.filter((timer) => !timer.cancelled && !timer.ran);
    for (const timer of due) {
      timer.ran = true;
      timer.callback();
    }
    return due.map((timer) => timer.ms);
  };
  return { sockets, timers, statuses, link, runTimers, tick: (ms) => (clock += ms), get clock() { return clock; } };
}

function connected(h, config = { frames: true, width: 480, height: 270, fps: 60, quality: 0.8, state: true, beats: true }) {
  h.link.set({ enabled: true });
  const socket = h.sockets.at(-1);
  socket.open();
  socket.receive({ type: 'hello', protocol: 1, app: 'smart-overlay', version: '0.1.0' });
  socket.receive({ type: 'config', ...config });
  return socket;
}

test('connects to 127.0.0.1 and says hello first, nothing else before the config', () => {
  const h = harness();
  h.link.set({ enabled: true, port: 27811 });
  const [socket] = h.sockets;
  assert.equal(socket.url, 'ws://127.0.0.1:27811/butterglow');
  socket.open();
  h.link.sendState({ playing: true });
  h.link.beat(1);
  assert.equal(h.link.frameDue(0), false);
  assert.deepEqual(socket.texts(), [{ type: 'hello', protocol: 1, app: 'butterglow', version: '0.1.4' }]);
  socket.receive({ type: 'hello', protocol: 1 });
  assert.equal(h.link.status, 'connected');
});

test('config: ranges are kept, sizes even, unknown fields ignored', () => {
  assert.deepEqual(normalizeConfig({ type: 'config', frames: true, width: 5000, height: 271, fps: 200, quality: 0, state: 1, beats: true, extra: 1 }), {
    frames: true,
    width: 960,
    height: 272,
    fps: 60,
    quality: 0.1,
    state: false,
    beats: true,
  });
});

test('pictures: only with frames:true, never while one is out, thinned to the wanted rate', async () => {
  const h = harness();
  const socket = connected(h, { frames: true, width: 480, height: 270, fps: 30, quality: 0.8, state: false, beats: false });
  let sent = 0;
  for (let frame = 0; frame < 60; frame++) {
    if (h.link.frameDue(frame * (1000 / 60))) {
      sent++;
      await h.link.sendFrame(async () => new Uint8Array([frame]));
    }
  }
  assert.ok(sent >= 29 && sent <= 31, `sent ${sent}`);
  // Still encoding: no new picture.
  let release;
  const pending = h.link.sendFrame(() => new Promise((done) => (release = done)));
  assert.equal(h.link.frameDue(10000), false);
  release(new Uint8Array([1]));
  await pending;
  // Socket still busy sending: no new picture.
  socket.bufferedAmount = 1000;
  assert.equal(h.link.frameDue(20000), false);
  socket.bufferedAmount = 0;
  assert.equal(h.link.frameDue(20000), true);
  // Invisible module: stop at once.
  socket.receive({ type: 'config', frames: false });
  assert.equal(h.link.frameDue(30000), false);
});

test('state: right after it is wanted, only on changes, at most four per second', () => {
  const h = harness();
  const socket = connected(h);
  const state = { playing: true, bpm: 128, section: 'drop', title: 'A', artist: 'B', preset: 'C' };
  h.link.sendState(state);
  h.link.sendState({ ...state });
  h.tick(100);
  h.link.sendState({ ...state, bpm: 129 });
  assert.equal(socket.texts().filter((m) => m.type === 'state').length, 1);
  h.tick(200);
  h.runTimers();
  const states = socket.texts().filter((m) => m.type === 'state');
  assert.equal(states.length, 2);
  assert.equal(states[1].bpm, 129);
});

test('beats and drops only when the overlay wants them', () => {
  const h = harness();
  const socket = connected(h, { frames: false, state: false, beats: false });
  h.link.beat(0.5);
  socket.receive({ type: 'config', frames: false, beats: true });
  h.link.beat(0.5);
  h.link.drop(2);
  assert.deepEqual(socket.texts().slice(1), [{ type: 'beat', strength: 0.5 }, { type: 'drop', strength: 1 }]);
});

test('close codes: retry rhythm, approval, outdated and replaced', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map((attempt) => retryDelay(1006, attempt)), [2, 5, 10, 30, 30]);
  assert.equal(retryDelay(1001, 0), 2);
  assert.equal(retryDelay(4400, 0), 30);
  assert.equal(retryDelay(1009, 0), 30);
  assert.equal(retryDelay(4403, 7), 5);
  assert.equal(retryDelay(4406, 0), null);
  assert.equal(retryDelay(4409, 0), null);

  const h = harness();
  h.link.set({ enabled: true });
  h.sockets[0].drop(4403);
  assert.equal(h.link.status, 'unapproved');
  assert.deepEqual(h.runTimers(), [5000]);
  h.sockets[1].drop(4409);
  assert.equal(h.link.status, 'replaced');
  assert.deepEqual(h.runTimers(), []);
  // Switching on again (or a new start of the visualizer) tries again.
  h.link.set({ enabled: true });
  assert.equal(h.sockets.length, 3);
});

test('switching off closes with 1000 and does not come back', () => {
  const h = harness();
  const socket = connected(h);
  h.link.set({ enabled: false });
  assert.equal(socket.closedWith, 1000);
  assert.equal(h.link.status, 'off');
  assert.equal(h.link.config.frames, false);
  assert.deepEqual(h.runTimers(), []);
  assert.equal(h.sockets.length, 1);
});
