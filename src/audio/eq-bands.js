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

// Names: eq.presets.<id>. Each uses only the points it needs, where a sound engineer would put them.
export const EQ_PRESETS = {
  neutral: [band('lowshelf', 80), band('peaking', 250), band('peaking', 1000), band('peaking', 4000), band('highshelf', 10000)],
  moreBass: [band('lowshelf', 110, 6), band('peaking', 320, -1.5, 0.9)],
  club: [band('lowshelf', 90, 5), band('peaking', 420, -2.5, 0.8), band('peaking', 3500, 2, 0.9), band('highshelf', 9000, 3)],
  warm: [band('lowshelf', 180, 3), band('peaking', 2500, -1, 0.7), band('highshelf', 6000, -4)],
  clear: [band('lowshelf', 120, -2), band('peaking', 3000, 3, 0.8), band('highshelf', 10000, 4)],
  voice: [band('lowshelf', 150, -4), band('peaking', 350, -2, 1.2), band('peaking', 2500, 4, 0.9), band('highshelf', 9000, -1)],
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
