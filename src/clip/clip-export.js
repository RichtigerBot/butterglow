// Clip export: records the picture of the visualizer (without menus) together with the sound as a video file.
// The picture is put together from the canvases in the stage (visualizer, a fading-out visualizer, water) into one
// canvas at the chosen resolution; the sound is taken behind the equalizer, before the volume, so a quiet or muted
// player still gives a clip at full level. Recording runs in real time with MediaRecorder.
import { fileNamePart } from '../visconf/visconf-model.js';

// Aspect ratios with their usual resolutions, smallest first. 9:16 for Reels, Shorts and TikTok.
export const CLIP_FORMATS = [
  { id: '9:16', sizes: [[720, 1280], [1080, 1920], [1440, 2560], [2160, 3840]] },
  { id: '16:9', sizes: [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]] },
  { id: '1:1', sizes: [[720, 720], [1080, 1080], [1440, 1440], [2160, 2160]] },
  { id: '4:5', sizes: [[864, 1080], [1080, 1350], [1440, 1800]] },
];

export const CLIP_DEFAULTS = { format: '9:16', size: '1440x2560', fps: 60, container: 'mp4' };

export const sizeId = ([width, height]) => `${width}x${height}`;

export function formatById(id) {
  return CLIP_FORMATS.find((format) => format.id === id) ?? CLIP_FORMATS[0];
}

// Settings from storage or the panel, checked: an unknown format or a size that does not fit the format falls back to
// the format's size closest to 1440 px on the short side.
export function normalizeClipOptions(options = {}) {
  const format = formatById(options.format);
  const sizes = format.sizes.map(sizeId);
  const fallback = format.sizes.reduce((best, size) => (Math.abs(Math.min(...size) - 1440) < Math.abs(Math.min(...best) - 1440) ? size : best));
  const size = sizes.includes(options.size) ? options.size : sizeId(fallback);
  const [width, height] = size.split('x').map(Number);
  return {
    format: format.id,
    size,
    width,
    height,
    fps: Number(options.fps) === 30 ? 30 : 60,
    container: options.container === 'webm' ? 'webm' : 'mp4',
  };
}

// The largest box with the clip's aspect ratio that fits into the window, centred, in CSS pixels.
export function fitFrame(areaWidth, areaHeight, width, height) {
  const scale = Math.min(areaWidth / width, areaHeight / height);
  const boxWidth = Math.max(1, Math.floor(width * scale));
  const boxHeight = Math.max(1, Math.floor(height * scale));
  return { left: Math.floor((areaWidth - boxWidth) / 2), top: Math.floor((areaHeight - boxHeight) / 2), width: boxWidth, height: boxHeight };
}

// MP4 with H.264 plays nearly everywhere. The sound is AAC where Chrome can encode it (Windows, macOS), otherwise
// Opus (Linux has no AAC encoder in Chrome). The encoder picks the H.264 level for the size itself. WebM (VP9 and Opus)
// is the alternative. If the wanted container is not available, the other one is used.
// `isSupported` is MediaRecorder.isTypeSupported.
const MIME_TYPES = {
  mp4: ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4'],
  webm: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'],
};

export function pickMimeType(container, isSupported) {
  const order = container === 'webm' ? ['webm', 'mp4'] : ['mp4', 'webm'];
  for (const kind of order) {
    const type = MIME_TYPES[kind].find((candidate) => isSupported(candidate));
    if (type) return { type, container: kind };
  }
  return null;
}

// Generous bit rate, so fast Milkdrop pictures do not break into blocks: about 0.12 bits per pixel and frame,
// 1440 × 2560 at 60 frames: 26 Mbit/s. Between 4 and 60 Mbit/s.
export function videoBitrate(width, height, fps) {
  return Math.round(Math.min(60e6, Math.max(4e6, width * height * fps * 0.12)));
}

// "Artist_Title_2026-12-03_21-30_1440x2560.mp4"; without a song "butterglow_…".
export function clipFileName(song, { width, height, container }, date = new Date()) {
  const pad = (number) => String(number).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}`;
  const parts = [fileNamePart(song?.artist), fileNamePart(song?.title)].filter(Boolean);
  return `${(parts.length ? parts : ['butterglow']).join('_')}_${stamp}_${width}x${height}.${container}`;
}

// The visible canvases of the stage from bottom to top, with their opacity.
export function stageLayers(stage) {
  const layers = [];
  for (const [order, canvas] of [...stage.querySelectorAll('canvas')].entries()) {
    if (canvas.hidden || !canvas.width || !canvas.height) continue;
    const style = getComputedStyle(canvas);
    const opacity = Number(style.opacity);
    if (style.display === 'none' || !(opacity > 0)) continue;
    layers.push({ canvas, opacity, z: Number.parseInt(style.zIndex, 10) || 0, order });
  }
  return layers.sort((a, b) => a.z - b.z || a.order - b.order);
}

// `engine`: the AudioEngine (context and master). Call frame() right after each rendered picture, while WebGL
// pictures are still readable.
export function createClipRecorder({ stage, engine, background = '#05030f' }) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  let recording = null; // { recorder, chunks, track, audio, options, startedAt, bytes, nextFrameAt, frames }

  function frame(now = performance.now()) {
    if (!recording) return;
    // Not more pictures than the chosen frame rate. A little tolerance, so 60 frames on a 60 Hz monitor stay 60.
    const interval = 1000 / recording.options.fps;
    if (now < recording.nextFrameAt - 2) return;
    const next = recording.nextFrameAt + interval;
    recording.nextFrameAt = next < now ? now + interval : next; // after a stall, start the rhythm anew
    const { width, height } = canvas;
    context.globalAlpha = 1;
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    for (const layer of stageLayers(stage)) {
      context.globalAlpha = layer.opacity;
      context.drawImage(layer.canvas, 0, 0, width, height);
    }
    recording.track.requestFrame?.();
    recording.frames += 1;
  }

  async function start(rawOptions, { onStop } = {}) {
    if (recording) return recording.info;
    const options = normalizeClipOptions(rawOptions);
    const picked = pickMimeType(options.container, (type) => MediaRecorder.isTypeSupported(type));
    if (!picked) throw new Error('clip.unsupported');
    Object.assign(canvas, { width: options.width, height: options.height });
    const stream = canvas.captureStream(0);
    const [track] = stream.getVideoTracks();
    const audio = engine.context.createMediaStreamDestination();
    engine.master.connect(audio);
    const recorder = new MediaRecorder(new MediaStream([track, ...audio.stream.getAudioTracks()]), {
      mimeType: picked.type,
      videoBitsPerSecond: videoBitrate(options.width, options.height, options.fps),
      audioBitsPerSecond: 256000,
    });
    const chunks = [];
    const info = { ...options, container: picked.container, mimeType: picked.type };
    recording = { recorder, chunks, track, audio, options, info, startedAt: performance.now(), bytes: 0, nextFrameAt: 0, frames: 0 };
    const current = recording;
    recorder.addEventListener('dataavailable', (event) => {
      if (!event.data.size) return;
      chunks.push(event.data);
      current.bytes += event.data.size;
    });
    recorder.addEventListener('stop', () => {
      engine.master.disconnect(audio);
      track.stop();
      for (const audioTrack of audio.stream.getAudioTracks()) audioTrack.stop();
      const blob = new Blob(chunks, { type: picked.type.split(';')[0] });
      onStop?.({ blob, info, seconds: (performance.now() - current.startedAt) / 1000, frames: current.frames });
    });
    recorder.start(1000);
    return info;
  }

  function stop() {
    if (!recording) return false;
    const { recorder } = recording;
    recording = null;
    if (recorder.state !== 'inactive') recorder.stop();
    return true;
  }

  return {
    canvas,
    frame,
    start,
    stop,
    get recording() {
      return recording !== null;
    },
    // For the display: running time in seconds and file size so far.
    get progress() {
      return recording ? { seconds: (performance.now() - recording.startedAt) / 1000, bytes: recording.bytes, frames: recording.frames } : null;
    },
    // The resolution being recorded, so the visualizers draw at exactly that size.
    get size() {
      return recording ? { width: recording.options.width, height: recording.options.height } : null;
    },
  };
}
