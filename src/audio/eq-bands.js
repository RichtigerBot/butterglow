// Parametric equalizer model: a list of points (bands), each a filter with type, frequency, gain and width (Q).
// Shared by the audio engine and the equalizer panel; no browser APIs, so it can be tested on its own.

export const MAX_BANDS = 10;
export const MIN_HZ = 20;
export const MAX_HZ = 20000;
export const MAX_DB = 12;
export const MIN_Q = 0.3;
export const MAX_Q = 10;
export const DEFAULT_Q = 1;
export const BAND_TYPES = ['lowshelf', 'peaking', 'highshelf'];

// The ten fixed bands of earlier versions; saved gains are converted to points at these places.
const LEGACY_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const LEGACY_Q = 1.4;

// The starting points: bass shelf, three bells, treble shelf, all flat.
const band = (type, frequency, gain = 0, q = DEFAULT_Q) => ({ type, frequency, gain, q });

// Names: eq.presets.<id>. Each uses only the points it needs, where a sound engineer would put them. In the simple
// curve mode the same presets become points the curve runs through (see curveFromBands).
export const EQ_PRESETS = {
  neutral: [band('lowshelf', 80), band('peaking', 250), band('peaking', 1000), band('peaking', 4000), band('highshelf', 10000)],
  moreBass: [band('lowshelf', 110, 6), band('peaking', 320, -1.5, 0.9)],
  lessBass: [band('lowshelf', 160, -5), band('peaking', 3000, 1, 0.7)],
  electronic: [band('lowshelf', 70, 5), band('peaking', 450, -2.5, 0.8), band('peaking', 3000, 1.5), band('highshelf', 10000, 4)],
  hipHop: [band('lowshelf', 80, 6), band('peaking', 250, -1), band('peaking', 1200, -1.5), band('highshelf', 9000, 2)],
  rock: [band('lowshelf', 100, 3), band('peaking', 400, -2), band('peaking', 2500, 3, 0.9), band('highshelf', 10000, 2)],
  acoustic: [band('lowshelf', 120, 1.5), band('peaking', 300, -1), band('peaking', 3000, 2, 0.8), band('highshelf', 12000, 2.5)],
  club: [band('lowshelf', 90, 5), band('peaking', 420, -2.5, 0.8), band('peaking', 3500, 2, 0.9), band('highshelf', 9000, 3)],
  warm: [band('lowshelf', 180, 3), band('peaking', 2500, -1, 0.7), band('highshelf', 6000, -4)],
  clear: [band('lowshelf', 120, -2), band('peaking', 3000, 3, 0.8), band('highshelf', 10000, 4)],
  voice: [band('lowshelf', 150, -4), band('peaking', 350, -2, 1.2), band('peaking', 2500, 4, 0.9), band('highshelf', 9000, -1)],
  quiet: [band('lowshelf', 100, 5), band('highshelf', 8000, 4)],
  laptop: [band('lowshelf', 60, -6), band('peaking', 170, 3), band('peaking', 2500, -1.5, 0.8), band('highshelf', 9000, 1.5)],
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// Rounds to what the panel shows: whole hertz, half decibels, two decimals of Q.
export function normalizeBand(band) {
  const type = BAND_TYPES.includes(band?.type) ? band.type : 'peaking';
  const frequency = Number.isFinite(band?.frequency) ? Math.round(clamp(band.frequency, MIN_HZ, MAX_HZ)) : 1000;
  const gain = Number.isFinite(band?.gain) ? Math.round(clamp(band.gain, -MAX_DB, MAX_DB) * 2) / 2 : 0;
  const q = Number.isFinite(band?.q) ? Math.round(clamp(band.q, MIN_Q, MAX_Q) * 100) / 100 : DEFAULT_Q;
  return { type, frequency, gain, q };
}

export function sortBands(bands) {
  return [...bands].sort((a, b) => a.frequency - b.frequency);
}

export function neutralBands() {
  return EQ_PRESETS.neutral.map((band) => ({ ...band }));
}

// Reads what was saved: new points, or the ten gains of earlier versions (only bands that do something become
// points, so the sound stays exactly the same). Anything unreadable gives the starting points.
export function bandsFromSaved(saved) {
  if (Array.isArray(saved?.bands) && saved.bands.length > 0) {
    return sortBands(saved.bands.slice(0, MAX_BANDS).map((band) => normalizeBand(band)).map((band) => ({ ...band, type: shelfTypeFor(band) })));
  }
  if (Array.isArray(saved?.gains) && saved.gains.length === LEGACY_FREQUENCIES.length) {
    const bands = saved.gains.flatMap((gain, index) =>
      Number.isFinite(gain) && gain !== 0
        ? [{ type: index === 0 ? 'lowshelf' : index === LEGACY_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking', frequency: LEGACY_FREQUENCIES[index], gain, q: LEGACY_Q }]
        : [],
    );
    if (bands.length > 0) return bands.map(normalizeBand);
  }
  return neutralBands();
}

export function sameBands(a, b) {
  return (
    a.length === b.length &&
    a.every((band, index) => {
      const other = b[index];
      return band.type === other.type && band.frequency === other.frequency && band.gain === other.gain && band.q === other.q;
    })
  );
}

// Which shape a new point gets: shelves at the edges, bells in between.
export function typeForFrequency(frequency) {
  if (frequency < 60) return 'lowshelf';
  if (frequency > 12000) return 'highshelf';
  return 'peaking';
}

// A shelf always points outwards: below the middle of the range (about 630 Hz) it lifts or cuts the bass, above
// it the treble. Otherwise a treble shelf dragged into the bass would lift or cut nearly everything.
export const SHELF_MIDDLE_HZ = Math.sqrt(MIN_HZ * MAX_HZ);

export function shelfTypeFor(band) {
  if (band.type === 'peaking') return band.type;
  return band.frequency < SHELF_MIDDLE_HZ ? 'lowshelf' : 'highshelf';
}

// Log scale between 20 Hz and 20 kHz, 0 to 1.
export function hzToPosition(hz) {
  return Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ);
}

export function positionToHz(position) {
  return MIN_HZ * (MAX_HZ / MIN_HZ) ** clamp(position, 0, 1);
}

// Response of one point in dB at a frequency, with the same formulas as the browser's BiquadFilterNode (Web Audio
// spec, after Robert Bristow-Johnson's cookbook; shelves have a fixed slope). The panel draws with it, so the curve
// shows exactly what is heard and follows the mouse without delay.
export function bandResponseDb(band, hz, sampleRate = 48000) {
  const A = 10 ** (band.gain / 40);
  const w0 = (2 * Math.PI * Math.min(band.frequency, sampleRate / 2 - 1)) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  let b0, b1, b2, a0, a1, a2;
  if (band.type === 'peaking') {
    const alpha = sin / (2 * band.q);
    [b0, b1, b2, a0, a1, a2] = [1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A];
  } else {
    const root = 2 * Math.sqrt(A) * (sin / 2) * Math.SQRT2;
    if (band.type === 'lowshelf') {
      b0 = A * (A + 1 - (A - 1) * cos + root);
      b1 = 2 * A * (A - 1 - (A + 1) * cos);
      b2 = A * (A + 1 - (A - 1) * cos - root);
      a0 = A + 1 + (A - 1) * cos + root;
      a1 = -2 * (A - 1 + (A + 1) * cos);
      a2 = A + 1 + (A - 1) * cos - root;
    } else {
      b0 = A * (A + 1 + (A - 1) * cos + root);
      b1 = -2 * A * (A - 1 + (A + 1) * cos);
      b2 = A * (A + 1 + (A - 1) * cos - root);
      a0 = A + 1 - (A - 1) * cos + root;
      a1 = 2 * (A - 1 - (A + 1) * cos);
      a2 = A + 1 - (A - 1) * cos - root;
    }
  }
  // |H(e^jw)|² with z = e^jw.
  const w = (2 * Math.PI * hz) / sampleRate;
  const [c1, s1, c2, s2] = [Math.cos(w), Math.sin(w), Math.cos(2 * w), Math.sin(2 * w)];
  const numerator = (b0 + b1 * c1 + b2 * c2) ** 2 + (b1 * s1 + b2 * s2) ** 2;
  const denominator = (a0 + a1 * c1 + a2 * c2) ** 2 + (a1 * s1 + a2 * s2) ** 2;
  return 10 * Math.log10(numerator / denominator);
}

// Where a point's handle sits: on its own curve. A bell reaches its full level at its frequency, a shelf half of it
// (its full level lies beyond, on the flat part).
export function handleDb(band) {
  return band.type === 'peaking' ? band.gain : band.gain / 2;
}

export function gainForHandle(type, decibels) {
  return type === 'peaking' ? decibels : decibels * 2;
}

export function formatHz(hz) {
  if (hz >= 1000) return `${Number((hz / 1000).toFixed(hz >= 10000 ? 1 : 2))}k`;
  return `${Math.round(hz)}`;
}

export function formatDb(value) {
  return `${value > 0 ? '+' : ''}${value}`;
}

// ---- Simple mode: a smooth curve through the points ----

// Monotone cubic interpolation (Fritsch-Carlson) over the log frequency: a clean wave through every point that never
// overshoots between two of them. Beyond the outer points the curve stays level.
export function curveDb(points, hz) {
  const n = points.length;
  if (n === 0) return 0;
  const xs = points.map((point) => Math.log(point.frequency));
  const ys = points.map((point) => point.gain);
  const x = Math.log(hz);
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  const slopes = [];
  for (let i = 0; i < n - 1; i++) slopes.push(xs[i + 1] > xs[i] ? (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) : 0);
  const tangents = ys.map((_, i) => {
    if (i === 0 || i === n - 1) return 0;
    return slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2;
  });
  for (let i = 0; i < n - 1; i++) {
    if (slopes[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }
    const a = tangents[i] / slopes[i];
    const b = tangents[i + 1] / slopes[i];
    const length = a * a + b * b;
    if (length > 9) {
      const scale = 3 / Math.sqrt(length);
      tangents[i] = scale * a * slopes[i];
      tangents[i + 1] = scale * b * slopes[i];
    }
  }
  let i = 0;
  while (x > xs[i + 1]) i++;
  const width = xs[i + 1] - xs[i];
  if (width <= 0) return ys[i + 1];
  const t = (x - xs[i]) / width;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * width * tangents[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * width * tangents[i + 1];
}

// The curve is played by a fixed bank of filters: a bass shelf, bells a third of an octave apart and a treble shelf.
// Their levels are fitted so that together they follow the curve, about 1 dB exact for curves a person would draw.
const BANK_PEAKS = [25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000];
const BANK_Q = 2;
const BANK = [{ type: 'lowshelf', frequency: 25, q: 1 }, ...BANK_PEAKS.map((frequency) => ({ type: 'peaking', frequency, q: BANK_Q })), { type: 'highshelf', frequency: 12500, q: 1 }];
const BANK_SAMPLES = [20, ...BANK_PEAKS, 16000];
const BANK_LIMIT_DB = 24;
export const MAX_FILTERS = BANK.length;

const jacobians = new Map();

// Response of each filter at each sample place for 1 dB; nearly linear in the level, so a few Gauss-Newton steps fit.
function jacobianFor(sampleRate) {
  if (!jacobians.has(sampleRate)) {
    jacobians.set(sampleRate, BANK_SAMPLES.map((hz) => BANK.map((filter) => bandResponseDb({ ...filter, gain: 1 }, hz, sampleRate))));
  }
  return jacobians.get(sampleRate);
}

function solve(matrix, values) {
  const n = values.length;
  const rows = matrix.map((row, i) => [...row, values[i]]);
  for (let column = 0; column < n; column++) {
    let pivot = column;
    for (let row = column + 1; row < n; row++) if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    for (let row = 0; row < n; row++) {
      if (row === column) continue;
      const factor = rows[row][column] / rows[column][column];
      for (let k = column; k <= n; k++) rows[row][k] -= factor * rows[column][k];
    }
  }
  return rows.map((row, i) => row[n] / row[i]);
}

export function curveToBank(points, sampleRate = 48000) {
  const sorted = sortBands(points);
  const target = BANK_SAMPLES.map((hz) => curveDb(sorted, hz));
  const jacobian = jacobianFor(sampleRate);
  const gains = BANK.map(() => 0);
  if (target.every((decibels) => decibels === 0)) return BANK.map((filter) => ({ ...filter, gain: 0 }));
  for (let step = 0; step < 4; step++) {
    const actual = BANK_SAMPLES.map((hz) => BANK.reduce((sum, filter, j) => sum + bandResponseDb({ ...filter, gain: gains[j] }, hz, sampleRate), 0));
    const change = solve(jacobian, target.map((decibels, i) => decibels - actual[i]));
    change.forEach((value, j) => {
      gains[j] = clamp(gains[j] + value, -BANK_LIMIT_DB, BANK_LIMIT_DB);
    });
  }
  return BANK.map((filter, j) => ({ ...filter, gain: Math.round(gains[j] * 1000) / 1000 }));
}

// A preset (bells and shelves) as points for the curve: each bell where it is, each shelf at its corner and on its
// flat part. The flat starting curve gets five evenly spread points instead.
const FLAT_CURVE = [60, 250, 1000, 4000, 12000].map((frequency) => ({ frequency, gain: 0 }));

export function curveFromBands(bands, sampleRate = 48000) {
  if (bands.every((entry) => entry.gain === 0)) return FLAT_CURVE.map((point) => ({ ...point }));
  const places = bands.flatMap((entry) => {
    if (entry.type === 'lowshelf') return [Math.max(MIN_HZ, entry.frequency / 3), entry.frequency];
    if (entry.type === 'highshelf') return [entry.frequency, Math.min(18000, entry.frequency * 1.8)];
    return [entry.frequency];
  });
  return sortBands(
    places.slice(0, MAX_BANDS).map((frequency) =>
      normalizeCurvePoint({ frequency, gain: bands.reduce((sum, entry) => sum + bandResponseDb(entry, frequency, sampleRate), 0) }),
    ),
  );
}

export function normalizeCurvePoint(point) {
  const { frequency, gain } = normalizeBand({ type: 'peaking', frequency: point?.frequency, gain: point?.gain });
  return { frequency, gain };
}

export function sameCurve(a, b) {
  return a.length === b.length && a.every((point, index) => point.frequency === b[index].frequency && point.gain === b[index].gain);
}

// Reads the saved state: mode, the points of both modes. Earlier versions saved ten slider gains; they become curve
// points at the same places, which is what those sliders meant.
export function equalizerFromSaved(saved) {
  const legacy = Array.isArray(saved?.gains) && saved.gains.length === LEGACY_FREQUENCIES.length;
  const curve = Array.isArray(saved?.curve)
    ? sortBands(saved.curve.slice(0, MAX_BANDS).map(normalizeCurvePoint))
    : legacy
      ? LEGACY_FREQUENCIES.map((frequency, index) => normalizeCurvePoint({ frequency, gain: saved.gains[index] }))
      : curveFromBands(EQ_PRESETS.neutral);
  const mode = saved?.mode === 'pro' || saved?.mode === 'curve' ? saved.mode : Array.isArray(saved?.bands) ? 'pro' : 'curve';
  return { mode, curve, bands: bandsFromSaved(saved) };
}
