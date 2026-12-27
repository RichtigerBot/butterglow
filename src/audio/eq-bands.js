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

// The starting points: bass shelf, three bells, treble shelf.
const LAYOUT = [
  { type: 'lowshelf', frequency: 80 },
  { type: 'peaking', frequency: 250 },
  { type: 'peaking', frequency: 1000 },
  { type: 'peaking', frequency: 4000 },
  { type: 'highshelf', frequency: 10000 },
];

const layout = (gains) => LAYOUT.map((band, index) => ({ ...band, gain: gains[index], q: DEFAULT_Q }));

// Names: eq.presets.<id>.
export const EQ_PRESETS = {
  neutral: layout([0, 0, 0, 0, 0]),
  moreBass: layout([6, 2, 0, 0, 0]),
  club: layout([5, 0, -2, 2, 3]),
  warm: layout([3, 1, 0, -2, -4]),
  clear: layout([-2, 0, 0, 3, 4]),
  voice: layout([-3, -1, 4, 2, -1]),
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
    return sortBands(saved.bands.slice(0, MAX_BANDS).map(normalizeBand));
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

// Log scale between 20 Hz and 20 kHz, 0 to 1.
export function hzToPosition(hz) {
  return Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ);
}

export function positionToHz(position) {
  return MIN_HZ * (MAX_HZ / MIN_HZ) ** clamp(position, 0, 1);
}

export function formatHz(hz) {
  if (hz >= 1000) return `${Number((hz / 1000).toFixed(hz >= 10000 ? 1 : 2))}k`;
  return `${Math.round(hz)}`;
}

export function formatDb(value) {
  return `${value > 0 ? '+' : ''}${value}`;
}
