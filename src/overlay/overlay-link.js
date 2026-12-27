// Link to Smart Overlay, a desktop overlay that shows the visualizer above games (protocol version 1).
// ButterGlow connects to a WebSocket on 127.0.0.1 and, while the overlay asks for it, sends JPEG pictures, the state
// (playing, tempo, section, title, preset) and beats and drops. The overlay admits extensions by their origin, so
// the socket has to be opened from an extension page, like this one.

export const PROTOCOL = 1;
export const DEFAULT_PORT = 27811;
const RETRY_SECONDS = [2, 5, 10, 30];
const RETRY_AFTER_INVALID_S = 30; // 4400 / 1009: our message was wrong, do not hammer
const RETRY_UNAPPROVED_S = 5; // 4403: waiting for the click in Smart Overlay
const STATE_INTERVAL_MS = 250; // at most 4 states per second
const MAX_TEXT_BYTES = 16 * 1024;

// What the overlay last asked for. Until its first config: nothing.
const NO_CONFIG = { frames: false, width: 480, height: 270, fps: 60, quality: 0.8, state: false, beats: false };

const clamp = (value, min, max, fallback) => (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);
const even = (value) => Math.round(value / 2) * 2;

// A config message as the overlay sent it, made safe (ranges from the protocol, sizes even).
export function normalizeConfig(message) {
  return {
    frames: message.frames === true,
    width: even(clamp(message.width, 64, 960, NO_CONFIG.width)),
    height: even(clamp(message.height, 64, 960, NO_CONFIG.height)),
    fps: Math.round(clamp(message.fps, 1, 60, NO_CONFIG.fps)),
    quality: clamp(message.quality, 0.1, 1, NO_CONFIG.quality),
    state: message.state === true,
    beats: message.beats === true,
  };
}

// Seconds until the next attempt after a close code, or null for "do not connect again by itself".
export function retryDelay(code, attempt) {
  if (code === 1000 || code === 4406 || code === 4409) return null;
  if (code === 4400 || code === 1009) return RETRY_AFTER_INVALID_S;
  if (code === 4403) return RETRY_UNAPPROVED_S;
  return RETRY_SECONDS[Math.min(attempt, RETRY_SECONDS.length - 1)];
}

// Status for the settings and the messages: off, connecting, connected, unapproved, outdated, replaced, waiting.
function statusFor(code) {
  if (code === 4403) return 'unapproved';
  if (code === 4406) return 'outdated';
  if (code === 4409) return 'replaced';
  return 'waiting';
}

// `version`: ButterGlow's version for hello. `onStatus(status)` on every change. `onConfig(config)` when the overlay
// asks for something else. `WebSocketImpl`, `setTimer`, `clearTimer` and `now` are replaceable for the tests.
export function createOverlayLink({
  version,
  onStatus = () => {},
  onConfig = () => {},
  WebSocketImpl = globalThis.WebSocket,
  setTimer = (callback, ms) => setTimeout(callback, ms),
  clearTimer = (id) => clearTimeout(id),
  now = () => performance.now(),
}) {
  let wanted = false;
  let port = DEFAULT_PORT;
  let socket = null;
  let retryTimer = null;
  let attempt = 0;
  let status = 'off';
  let config = NO_CONFIG;
  let nextFrameAt = 0;
  let encoding = false;
  let lastState = null;
  let lastStateText = '';
  let lastStateAt = -Infinity;
  let stateTimer = null;

  function setStatus(next) {
    if (next === status) return;
    status = next;
    onStatus(status);
  }

  function setConfig(next) {
    const before = config;
    config = next;
    if (next.state && !before.state) lastStateText = ''; // send the state again right away
    if (next.state && lastState) sendState(lastState);
    onConfig(config);
  }

  function sendText(message) {
    if (socket?.readyState !== 1) return false;
    const text = JSON.stringify(message);
    if (text.length > MAX_TEXT_BYTES) return false;
    socket.send(text);
    return true;
  }

  function schedule(seconds) {
    clearTimer(retryTimer);
    retryTimer = setTimer(() => {
      retryTimer = null;
      connect();
    }, seconds * 1000);
  }

  function connect() {
    clearTimer(retryTimer);
    retryTimer = null;
    if (!wanted || socket) return;
    if (status === 'off') setStatus('connecting'); // later attempts keep saying why they wait
    let opened;
    try {
      opened = new WebSocketImpl(`ws://127.0.0.1:${port}/butterglow`);
    } catch {
      schedule(retryDelay(1006, attempt++));
      return;
    }
    socket = opened;
    opened.binaryType = 'arraybuffer';
    opened.onopen = () => {
      if (socket !== opened) return;
      opened.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL, app: 'butterglow', version }));
    };
    opened.onmessage = ({ data }) => {
      if (socket !== opened || typeof data !== 'string') return;
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (message?.type === 'hello') {
        attempt = 0;
        setStatus('connected');
      } else if (message?.type === 'config') setConfig(normalizeConfig(message));
      // Unknown types are ignored (protocol).
    };
    opened.onclose = ({ code }) => {
      if (socket !== opened) return;
      socket = null;
      encoding = false;
      if (config !== NO_CONFIG) setConfig(NO_CONFIG);
      if (!wanted) return setStatus('off');
      const delay = retryDelay(code, attempt);
      attempt += 1;
      setStatus(statusFor(code));
      if (delay !== null) schedule(delay);
    };
    opened.onerror = () => {}; // followed by close
  }

  function disconnect() {
    clearTimer(retryTimer);
    retryTimer = null;
    clearTimer(stateTimer);
    stateTimer = null;
    const closing = socket;
    socket = null;
    encoding = false;
    if (closing) {
      closing.onclose = null;
      try {
        closing.close(1000);
      } catch {
        // already closed
      }
    }
    if (config !== NO_CONFIG) setConfig(NO_CONFIG);
  }

  // Sends the state now or, within the 4-per-second limit, a little later. Only on changes.
  function sendState(state) {
    lastState = state;
    if (!config.state || socket?.readyState !== 1) return;
    const text = JSON.stringify(state);
    if (text === lastStateText) return;
    const wait = lastStateAt + STATE_INTERVAL_MS - now();
    if (wait > 0) {
      if (stateTimer === null)
        stateTimer = setTimer(() => {
          stateTimer = null;
          if (lastState) sendState(lastState);
        }, wait);
      return;
    }
    if (sendText({ type: 'state', ...state })) {
      lastStateText = text;
      lastStateAt = now();
    }
  }

  return {
    get status() {
      return status;
    },
    get config() {
      return config;
    },
    // On and off: the setting and whether the visualizer runs. Changing the port reconnects.
    set({ enabled, port: nextPort = DEFAULT_PORT }) {
      const portChanged = nextPort !== port;
      port = nextPort;
      if (enabled && (!wanted || portChanged || status === 'outdated' || status === 'replaced')) {
        wanted = true;
        disconnect();
        attempt = 0;
        connect();
      } else if (!enabled && wanted) {
        wanted = false;
        disconnect();
        setStatus('off');
      }
    },
    // Whether a picture is due now: the overlay wants pictures, the last one is out, and the send rate allows it.
    // The rate only thins out sending; the animation keeps its own pace.
    frameDue(time = now()) {
      if (!config.frames || encoding || socket?.readyState !== 1 || socket.bufferedAmount > 0) return false;
      const interval = 1000 / config.fps;
      if (time < nextFrameAt - 2) return false;
      nextFrameAt = time - nextFrameAt > interval ? time + interval : nextFrameAt + interval;
      return true;
    },
    // `encode()` returns a promise of the JPEG (Blob or ArrayBuffer). Nothing new starts until it is sent.
    async sendFrame(encode) {
      encoding = true;
      const sentOn = socket;
      try {
        const picture = await encode();
        if (picture && socket === sentOn && socket?.readyState === 1 && config.frames) socket.send(picture);
      } catch {
        // a lost picture: the next one follows
      } finally {
        if (socket === sentOn) encoding = false;
      }
    },
    sendState,
    beat(strength) {
      if (config.beats) sendText({ type: 'beat', strength: clamp(strength, 0, 1, 1) });
    },
    drop(strength) {
      if (config.beats) sendText({ type: 'drop', strength: clamp(strength, 0, 1, 1) });
    },
  };
}
