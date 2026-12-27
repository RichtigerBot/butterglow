import assert from 'node:assert/strict';
import test from 'node:test';
import { CLIP_FORMATS, clipFileName, fitFrame, normalizeClipOptions, pickMimeType, videoBitrate } from '../src/clip/clip-export.js';

test('Every clip resolution has exactly the aspect ratio of its format', () => {
  for (const format of CLIP_FORMATS) {
    const [a, b] = format.id.split(':').map(Number);
    for (const [width, height] of format.sizes) {
      assert.equal(width * b, height * a, `${format.id} ${width}x${height}`);
      assert.equal(width % 2, 0, 'video encoders need even sizes');
      assert.equal(height % 2, 0, 'video encoders need even sizes');
    }
  }
});

test('Clip options: defaults, the named examples, and a size that does not fit the format', () => {
  assert.deepEqual(normalizeClipOptions({}), { format: '9:16', size: '1440x2560', width: 1440, height: 2560, fps: 60, container: 'mp4' });
  assert.deepEqual(normalizeClipOptions({ format: '16:9', size: '2560x1440', fps: 30, container: 'webm' }), {
    format: '16:9',
    size: '2560x1440',
    width: 2560,
    height: 1440,
    fps: 30,
    container: 'webm',
  });
  // Switching from 9:16 to 16:9 keeps no portrait size; the closest to 1440 px on the short side is taken.
  assert.equal(normalizeClipOptions({ format: '16:9', size: '1440x2560' }).size, '2560x1440');
  assert.equal(normalizeClipOptions({ format: '4:5', size: '' }).size, '1440x1800');
  assert.equal(normalizeClipOptions({ format: 'nonsense', fps: 25, container: 'avi' }).format, '9:16');
  assert.equal(normalizeClipOptions({ fps: 25 }).fps, 60);
  assert.equal(normalizeClipOptions({ container: 'avi' }).container, 'mp4');
});

test('The frame is the largest box with the clip aspect ratio, centred in the window', () => {
  assert.deepEqual(fitFrame(1920, 1080, 1440, 2560), { left: 656, top: 0, width: 607, height: 1080 });
  assert.deepEqual(fitFrame(1920, 1080, 2560, 1440), { left: 0, top: 0, width: 1920, height: 1080 });
  assert.deepEqual(fitFrame(1000, 1000, 2560, 1440), { left: 0, top: 219, width: 1000, height: 562 });
});

test('MP4 first, WebM as fallback, and the other container when the wanted one is missing', () => {
  const only = (prefix) => (type) => type.startsWith(prefix);
  assert.deepEqual(pickMimeType('mp4', () => true), { type: 'video/mp4;codecs=avc1,mp4a.40.2', container: 'mp4' });
  // Chrome on Linux: H.264 without AAC, so with Opus.
  assert.deepEqual(pickMimeType('mp4', (type) => type !== 'video/mp4;codecs=avc1,mp4a.40.2'), { type: 'video/mp4;codecs=avc1,opus', container: 'mp4' });
  assert.deepEqual(pickMimeType('webm', () => true), { type: 'video/webm;codecs=vp9,opus', container: 'webm' });
  assert.equal(pickMimeType('mp4', only('video/webm')).container, 'webm');
  assert.equal(pickMimeType('webm', only('video/mp4')).container, 'mp4');
  assert.equal(pickMimeType('mp4', () => false), null);
});

test('Bit rate grows with resolution and frame rate, within limits', () => {
  assert.equal(videoBitrate(1440, 2560, 60), 26542080);
  assert.ok(videoBitrate(1440, 2560, 30) < videoBitrate(1440, 2560, 60));
  assert.equal(videoBitrate(720, 720, 30), 4e6);
  assert.equal(videoBitrate(3840, 2160, 60), 59719680);
  assert.equal(videoBitrate(4000, 4000, 60), 60e6);
});

test('Clip file name: artist, title, date and time, resolution', () => {
  const date = new Date(2026, 11, 3, 21, 5);
  assert.equal(clipFileName({ artist: 'Daft Punk', title: 'One More Time' }, { width: 1440, height: 2560, container: 'mp4' }, date), 'Daft-Punk_One-More-Time_2026-12-03_21-05_1440x2560.mp4');
  assert.equal(clipFileName(null, { width: 2560, height: 1440, container: 'webm' }, date), 'butterglow_2026-12-03_21-05_2560x1440.webm');
  assert.equal(clipFileName({ artist: '', title: 'A/B: C?' }, { width: 1080, height: 1080, container: 'mp4' }, date), 'A-B-C_2026-12-03_21-05_1080x1080.mp4');
});
