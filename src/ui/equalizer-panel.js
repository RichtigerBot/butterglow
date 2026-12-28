// Equalizer interface: a curve over the live spectrum with points to drag, exact values for the chosen point,
// presets, bass boost and persistent storage. Two modes: "simple" draws a smooth curve through the points (played by
// a fitted filter bank), "pro" makes every point a filter of its own (bell or shelf with width), like a studio EQ.
import {
  BAND_TYPES,
  DEFAULT_Q,
  EQ_PRESETS,
  MAX_BANDS,
  MAX_DB,
  MAX_Q,
  MIN_Q,
  bandResponseDb,
  curveFromBands,
  curveToBank,
  equalizerFromSaved,
  normalizeCurvePoint,
  sameCurve,
  gainForHandle,
  handleDb,
  formatDb,
  formatHz,
  hzToPosition,
  normalizeBand,
  positionToHz,
  sameBands,
  shelfTypeFor,
  sortBands,
  typeForFrequency,
} from '../audio/eq-bands.js';
import { onLanguageChange, t } from '../i18n/i18n.js';

const STORAGE_KEY = 'equalizer';
const SAVE_DELAY_MS = 300;
const CURVE_POINTS = 256;
const HIT_RADIUS = 14; // CSS pixels around a point that grab it
const PAD_Y = 14; // CSS pixels above +12 dB and below -12 dB
const GRID_HZ = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
const SEMITONE = 2 ** (1 / 12);

export async function createEqualizerPanel({ root, engine, onVisibilityChange }) {
  const presetRow = root.querySelector('#eq-presets');
  const enabledInput = root.querySelector('#eq-enabled');
  const bassInput = root.querySelector('#eq-bass input');
  const bassOutput = root.querySelector('#eq-bass output');
  const canvas = root.querySelector('#eq-curve');
  const detail = root.querySelector('#eq-detail');
  const hint = root.querySelector('#eq-hint');
  const typeRow = root.querySelector('#eq-type');
  const frequencyInput = root.querySelector('#eq-frequency');
  const gainInput = root.querySelector('#eq-gain');
  const qInput = root.querySelector('#eq-q');
  const qField = qInput.closest('label');
  const removeButton = root.querySelector('#eq-remove');
  const modeRow = root.querySelector('#eq-mode');
  const context = canvas.getContext('2d');

  const { [STORAGE_KEY]: saved } = await chrome.storage.local.get(STORAGE_KEY);
  const state = equalizerFromSaved(saved);
  let mode = state.mode;
  const pointsByMode = { curve: state.curve, pro: state.bands };
  // The points of the current mode: { frequency, gain } in simple mode, { type, frequency, gain, q } in pro mode.
  let bands = pointsByMode[mode];
  const isPro = () => mode === 'pro';
  let enabled = saved?.enabled !== false;
  // Bass boost in percent, 0 to 100 (see AudioEngine.setBassBoost)
  let bassBoost = Number.isFinite(saved?.bassBoost) ? Math.max(0, Math.min(100, saved.bassBoost)) : 0;
  let selected = -1;
  let hovered = -1;
  let drag = null;
  let saveTimer;

  const curveFrequencies = Float32Array.from({ length: CURVE_POINTS }, (_, i) => positionToHz(i / (CURVE_POINTS - 1)));
  const curve = new Float32Array(CURVE_POINTS);
  // Each point's own curve, computed from the panel's values (same formulas as the browser's filters), so the drawing
  // follows the mouse at once instead of the filters gliding behind it.
  let bandCurves = [];
  let curvesFor = null;
  const sampleRate = engine.context.sampleRate;

  // In simple mode the filters are the fitted bank; it is drawn as one sum, the points have no curves of their own.
  let filters = [];
  let filtersFor = null;
  let bankCurve = new Float32Array(CURVE_POINTS);

  function engineFilters() {
    if (filtersFor !== bands) {
      filters = isPro() ? bands : curveToBank(bands, sampleRate);
      filtersFor = bands;
    }
    return filters;
  }

  function updateCurves() {
    if (curvesFor === bands) return;
    if (isPro()) {
      bandCurves = bands.map((band) => Float32Array.from(curveFrequencies, (hz) => bandResponseDb(band, hz, sampleRate)));
    } else {
      const bank = engineFilters();
      bandCurves = [];
      bankCurve = Float32Array.from(curveFrequencies, (hz) => bank.reduce((sum, filter) => sum + bandResponseDb(filter, hz, sampleRate), 0));
    }
    curvesFor = bands;
  }

  // Mode-dependent rules: how a point is cleaned, where its handle sits, what a preset looks like.
  const normalizePoint = (point) => (isPro() ? normalizeBand(point) : normalizeCurvePoint(point));
  const handleOf = (point) => (isPro() ? handleDb(point) : point.gain);
  const gainFor = (point, decibels) => (isPro() ? gainForHandle(point.type, decibels) : decibels);
  const curvePresets = Object.fromEntries(Object.entries(EQ_PRESETS).map(([name, preset]) => [name, curveFromBands(preset, sampleRate)]));
  const presetPoints = (name) => (isPro() ? EQ_PRESETS[name] : curvePresets[name]);
  const samePoints = (a, b) => (isPro() ? sameBands(a, b) : sameCurve(a, b));

  const presetButtons = Object.keys(EQ_PRESETS).map((name) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.preset = name;
    button.addEventListener('click', () => {
      selected = -1;
      setBands(presetPoints(name).map((point) => ({ ...point })));
    });
    presetRow.append(button);
    return { name, button };
  });

  const typeButtons = BAND_TYPES.map((type) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.value = type;
    button.setAttribute('role', 'radio');
    button.addEventListener('click', () => changeSelected({ type }));
    typeRow.append(button);
    return { type, button };
  });

  const modeButtons = ['curve', 'pro'].map((value) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.value = value;
    button.setAttribute('role', 'radio');
    button.addEventListener('click', () => setMode(value));
    modeRow.append(button);
    return { value, button };
  });

  // Each mode keeps its own points; switching plays and shows the other mode's.
  function setMode(next) {
    if (next === mode) return;
    pointsByMode[mode] = bands;
    mode = next;
    bands = pointsByMode[mode];
    selected = -1;
    hovered = -1;
    applyBands();
  }

  function translate() {
    for (const { value, button } of modeButtons) {
      button.textContent = t(`eq.modes.${value}`);
      button.title = t(`eq.modes.${value}Title`);
    }
    for (const { name, button } of presetButtons) button.textContent = t(`eq.presets.${name}`);
    for (const { type, button } of typeButtons) button.textContent = t(`eq.types.${type}`);
    canvas.setAttribute('aria-label', t('eq.graph'));
    updateControls();
  }
  onLanguageChange(translate);

  function save() {
    clearTimeout(saveTimer);
    pointsByMode[mode] = bands;
    saveTimer = setTimeout(
      () => chrome.storage.local.set({ [STORAGE_KEY]: { mode, curve: pointsByMode.curve, bands: pointsByMode.pro, enabled, bassBoost } }),
      SAVE_DELAY_MS,
    );
  }

  function updateControls() {
    const sorted = sortBands(bands);
    for (const { name, button } of presetButtons) button.classList.toggle('active', samePoints(presetPoints(name), sorted));
    const band = bands[selected];
    detail.hidden = !band;
    hint.hidden = Boolean(band);
    hint.textContent = bands.length >= MAX_BANDS ? t('eq.full', { max: MAX_BANDS }) : t(isPro() ? 'eq.hint' : 'eq.hintCurve');
    for (const { value, button } of modeButtons) button.setAttribute('aria-checked', String(value === mode));
    root.classList.toggle('eq-simple', !isPro());
    if (band) {
      if (isPro()) for (const { type, button } of typeButtons) button.setAttribute('aria-checked', String(type === band.type));
      // Do not overwrite a field while it is being typed in.
      if (document.activeElement !== frequencyInput) frequencyInput.value = band.frequency;
      if (document.activeElement !== gainInput) gainInput.value = band.gain;
      if (isPro()) {
        if (document.activeElement !== qInput) qInput.value = band.q;
        // Web Audio shelves have no width.
        qField.classList.toggle('disabled', band.type !== 'peaking');
        qInput.disabled = band.type !== 'peaking';
      }
    }
    bassInput.value = bassBoost;
    bassOutput.textContent = bassBoost > 0 ? `${bassBoost} %` : t('debug.off');
    enabledInput.checked = enabled;
    root.classList.toggle('bypassed', !enabled);
  }

  function applyBands() {
    engine.setEqBands(engineFilters());
    updateControls();
    save();
  }

  function setBands(next) {
    bands = sortBands(next.map(normalizePoint));
    applyBands();
  }

  function changeSelected(change) {
    if (!bands[selected]) return;
    bands = bands.map((band, index) => {
      if (index !== selected) return band;
      const next = normalizePoint({ ...band, ...change });
      if (!isPro()) return next;
      // Moved across the middle, a shelf turns round; choosing a shape by hand keeps it.
      return 'frequency' in change && !('type' in change) ? { ...next, type: shelfTypeFor(next) } : next;
    });
    applyBands();
  }

  // Keeps the points in order of frequency; the chosen point stays chosen.
  function resort() {
    const band = bands[selected];
    bands = sortBands(bands);
    selected = bands.indexOf(band);
  }

  function addBand(frequency, gain) {
    if (bands.length >= MAX_BANDS) return;
    const band = normalizePoint({ type: typeForFrequency(frequency), frequency, gain, q: DEFAULT_Q });
    bands = [...bands, band];
    selected = bands.length - 1;
    resort();
    applyBands();
  }

  function removeBand(index) {
    if (!bands[index]) return;
    bands = bands.filter((_, other) => other !== index);
    selected = -1;
    hovered = -1;
    applyBands();
  }

  const fieldChange = (input, key) =>
    input.addEventListener('change', () => {
      const value = Number(input.value);
      if (Number.isFinite(value)) changeSelected({ [key]: value });
      if (key === 'frequency') resort();
      updateControls();
    });
  fieldChange(frequencyInput, 'frequency');
  fieldChange(gainInput, 'gain');
  fieldChange(qInput, 'q');
  removeButton.addEventListener('click', () => removeBand(selected));

  enabledInput.addEventListener('change', () => {
    enabled = enabledInput.checked;
    engine.setEqEnabled(enabled);
    updateControls();
    save();
  });

  function setBassBoost(value) {
    bassBoost = value;
    engine.setBassBoost(bassBoost / 100);
    updateControls();
    save();
  }
  bassInput.addEventListener('input', () => setBassBoost(Number(bassInput.value)));
  bassInput.addEventListener('dblclick', () => setBassBoost(0));

  // Coordinates in CSS pixels of the canvas.
  const plotHeight = () => canvas.clientHeight - 2 * PAD_Y;
  const xOf = (hz) => hzToPosition(hz) * canvas.clientWidth;
  const yOf = (decibels) => PAD_Y + (1 - (decibels + MAX_DB) / (2 * MAX_DB)) * plotHeight();
  const hzAt = (x) => positionToHz(x / canvas.clientWidth);
  const dbAt = (y) => (1 - (y - PAD_Y) / plotHeight()) * 2 * MAX_DB - MAX_DB;

  function pointerPosition(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function bandAt({ x, y }) {
    let found = -1;
    let best = HIT_RADIUS;
    bands.forEach((band, index) => {
      const distance = Math.hypot(xOf(band.frequency) - x, yOf(handleOf(band)) - y);
      if (distance <= best) {
        best = distance;
        found = index;
      }
    });
    return found;
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const position = pointerPosition(event);
    selected = bandAt(position);
    if (selected >= 0) {
      const band = bands[selected];
      // Keeps the offset, so the point does not jump to the mouse.
      drag = { id: event.pointerId, dx: xOf(band.frequency) - position.x, dy: yOf(handleOf(band)) - position.y };
      canvas.setPointerCapture(event.pointerId);
    }
    canvas.focus({ preventScroll: true });
    updateControls();
  });

  canvas.addEventListener('pointermove', (event) => {
    const position = pointerPosition(event);
    if (drag?.id === event.pointerId && bands[selected]) {
      // Shift moves only up and down, for changing the level without shifting the frequency.
      const change = { gain: gainFor(bands[selected], dbAt(position.y + drag.dy)) };
      if (!event.shiftKey) change.frequency = hzAt(position.x + drag.dx);
      changeSelected(change);
      return;
    }
    hovered = bandAt(position);
    canvas.style.cursor = hovered >= 0 ? 'grab' : 'crosshair';
  });

  const endDrag = (event) => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    resort();
    updateControls();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', () => {
    hovered = -1;
  });

  canvas.addEventListener('dblclick', (event) => {
    const position = pointerPosition(event);
    const index = bandAt(position);
    if (index >= 0) removeBand(index);
    else {
      const frequency = hzAt(position.x);
      addBand(frequency, gainFor({ type: typeForFrequency(frequency) }, dbAt(position.y)));
    }
  });

  // Mouse wheel over a bell makes it narrower or wider. Elsewhere the wheel scrolls the panel as usual.
  canvas.addEventListener(
    'wheel',
    (event) => {
      const target = bandAt(pointerPosition(event));
      if (!isPro() || !bands[target] || bands[target].type !== 'peaking') return;
      event.preventDefault();
      selected = target;
      const q = bands[target].q * 1.15 ** (event.deltaY < 0 ? 1 : -1);
      changeSelected({ q: Math.max(MIN_Q, Math.min(MAX_Q, q)) });
    },
    { passive: false },
  );

  // Keyboard on the curve: arrows move the chosen point (a semitone, half a decibel), Delete removes it,
  // [ and ] step through the points.
  canvas.addEventListener('keydown', (event) => {
    const band = bands[selected];
    const steps = {
      ArrowLeft: band && { frequency: band.frequency / SEMITONE },
      ArrowRight: band && { frequency: band.frequency * SEMITONE },
      ArrowUp: band && { gain: band.gain + 0.5 },
      ArrowDown: band && { gain: band.gain - 0.5 },
    };
    if (event.key in steps) {
      event.preventDefault();
      event.stopPropagation();
      if (!band) {
        selected = bands.length ? 0 : -1;
        updateControls();
        return;
      }
      changeSelected(steps[event.key]);
      resort();
      updateControls();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && band) {
      event.preventDefault();
      event.stopPropagation();
      removeBand(selected);
    } else if ((event.key === '[' || event.key === ']') && bands.length) {
      event.stopPropagation();
      const step = event.key === ']' ? 1 : -1;
      selected = selected < 0 ? (step > 0 ? 0 : bands.length - 1) : (selected + step + bands.length) % bands.length;
      updateControls();
    }
  });

  engine.setEqBands(engineFilters());
  engine.setEqEnabled(enabled);
  engine.setBassBoost(bassBoost / 100);
  translate();

  function drawGrid(width, height, ratio) {
    context.font = `${10 * ratio}px system-ui, sans-serif`;
    context.textBaseline = 'top';
    context.fillStyle = 'rgb(255 255 255 / 38%)';
    context.lineWidth = 1;
    for (const hz of GRID_HZ) {
      const x = Math.round(xOf(hz) * ratio) + 0.5;
      context.strokeStyle = hz === 100 || hz === 1000 || hz === 10000 ? 'rgb(255 255 255 / 12%)' : 'rgb(255 255 255 / 6%)';
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x, height);
      context.stroke();
      context.fillText(formatHz(hz), x + 3 * ratio, height - 13 * ratio);
    }
    for (const decibels of [-12, -6, 0, 6, 12]) {
      const y = Math.round(yOf(decibels) * ratio) + 0.5;
      context.strokeStyle = decibels === 0 ? 'rgb(255 255 255 / 22%)' : 'rgb(255 255 255 / 7%)';
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(width, y);
      context.stroke();
      if (decibels !== 0) context.fillText(formatDb(decibels), 4 * ratio, y + 2 * ratio);
    }
  }

  function drawSpectrum(frequency, width, height) {
    const hzPerBin = engine.context.sampleRate / engine.analyser.fftSize;
    const bar = Math.max(2, Math.round(width / 96));
    context.fillStyle = 'rgb(255 255 255 / 9%)';
    for (let x = 0; x < width; x += bar) {
      const hz = positionToHz(x / width);
      const value = frequency[Math.min(frequency.length - 1, Math.round(hz / hzPerBin))] / 255;
      context.fillRect(x, height * (1 - value), bar - 1, height * value);
    }
  }

  function tracePath(values, ratio) {
    context.beginPath();
    values.forEach((decibels, i) => {
      const x = xOf(curveFrequencies[i]) * ratio;
      const y = yOf(Math.max(-MAX_DB - 1, Math.min(MAX_DB + 1, decibels))) * ratio;
      if (i === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
  }

  function drawCurve(ratio, accent) {
    updateCurves();
    curve.fill(0);
    if (enabled && isPro()) for (const values of bandCurves) for (let i = 0; i < CURVE_POINTS; i++) curve[i] += values[i];
    if (enabled && !isPro()) curve.set(bankCurve);
    engine.addBassResponse(curveFrequencies, curve);
    const zero = yOf(0) * ratio;

    // Every point's own curve as a thin line, the chosen one as a soft area: shows why the sum looks as it does.
    context.lineWidth = 1 * ratio;
    bandCurves.forEach((values, index) => {
      tracePath(values, ratio);
      if (index === selected && enabled) {
        context.strokeStyle = accent;
        context.globalAlpha = 0.7;
        context.stroke();
        context.lineTo(canvas.width, zero);
        context.lineTo(0, zero);
        context.closePath();
        context.fillStyle = accent;
        context.globalAlpha = 0.16;
        context.fill();
      } else {
        context.strokeStyle = enabled ? accent : 'rgb(255 255 255 / 50%)';
        context.globalAlpha = 0.28;
        context.stroke();
      }
      context.globalAlpha = 1;
    });

    context.strokeStyle = enabled ? accent : 'rgb(255 255 255 / 40%)';
    context.lineWidth = 2.5 * ratio;
    context.lineJoin = 'round';
    tracePath(curve, ratio);
    context.stroke();
  }

  function drawPoints(ratio, accent, ink) {
    context.font = `600 ${10 * ratio}px system-ui, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    bands.forEach((band, index) => {
      const x = xOf(band.frequency) * ratio;
      const y = yOf(handleOf(band)) * ratio;
      const active = index === selected;
      context.beginPath();
      context.arc(x, y, (active || index === hovered ? 9 : 8) * ratio, 0, Math.PI * 2);
      context.fillStyle = active ? accent : 'rgb(20 16 32 / 92%)';
      context.fill();
      context.lineWidth = 2 * ratio;
      context.strokeStyle = active ? '#fff' : enabled ? accent : 'rgb(255 255 255 / 50%)';
      context.stroke();
      context.fillStyle = active ? ink : '#fff';
      context.fillText(String(index + 1), x, y + 0.5 * ratio);
    });
    context.textAlign = 'start';
  }

  return {
    get open() {
      return !root.hidden;
    },
    get mode() {
      return mode;
    },
    get points() {
      return bands.map((point) => ({ ...point }));
    },
    get enabled() {
      return enabled;
    },
    presetNames: Object.keys(EQ_PRESETS),
    // For the command palette.
    applyPreset(name) {
      if (!EQ_PRESETS[name]) return;
      selected = -1;
      setBands(presetPoints(name).map((point) => ({ ...point })));
    },
    setMode,
    setEnabled(value) {
      enabled = value;
      engine.setEqEnabled(enabled);
      updateControls();
      save();
    },
    toggle() {
      root.hidden = !root.hidden;
      onVisibilityChange();
    },
    close() {
      if (root.hidden) return;
      root.hidden = true;
      onVisibilityChange();
    },
    render({ frequency }) {
      if (root.hidden) return;
      const ratio = window.devicePixelRatio;
      const width = Math.round(canvas.clientWidth * ratio);
      const height = Math.round(canvas.clientHeight * ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const style = getComputedStyle(canvas);
      const accent = style.getPropertyValue('--accent').trim() || '#e9e6f2';
      const ink = style.getPropertyValue('--accent-ink').trim() || '#fff';
      context.clearRect(0, 0, width, height);
      drawSpectrum(frequency, width, height);
      drawGrid(width, height, ratio);
      drawCurve(ratio, accent);
      drawPoints(ratio, accent, ink);
    },
  };
}
