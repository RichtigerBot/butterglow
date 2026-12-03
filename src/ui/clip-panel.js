// Panel for the clip export (R key): format, resolution, frame rate and file type, a record button with running time.
// While the panel is open or a clip is recording, the stage shrinks to the clip's frame, so what is seen is exactly
// what ends up in the clip. Closing the panel does not stop a recording; a small badge shows it is still running.
import { onLanguageChange, t } from '../i18n/i18n.js';
import { CLIP_DEFAULTS, CLIP_FORMATS, clipFileName, formatById, normalizeClipOptions, sizeId } from '../clip/clip-export.js';
import { downloadBlob } from './download.js';
import { setIcon } from './icons.js';

const STORAGE_KEY = 'clipExport';

function formatTime(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function formatBytes(bytes) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

// `recorder`: from createClipRecorder. `getSong()`: { artist, title } for the file name.
// `onFrameChange()`: the frame appeared, disappeared or the recording size changed; the stage is laid out anew.
export function createClipPanel({ root, badge, recorder, getSong = () => null, onFrameChange = () => {}, onChange = () => {} }) {
  const formats = root.querySelector('.clip-formats');
  const sizeSelect = root.querySelector('.clip-size');
  const fpsSelect = root.querySelector('.clip-fps');
  const containerSelect = root.querySelector('.clip-container');
  const recordButton = root.querySelector('.clip-record');
  const progress = root.querySelector('.clip-progress');
  const message = root.querySelector('.clip-message');

  let options = normalizeClipOptions(CLIP_DEFAULTS);
  let open = false;
  let timer = null;
  let lastClip = null; // { name, seconds, frames, bytes, type } of the last saved clip, for tests

  const formatButtons = CLIP_FORMATS.map((format) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'clip-format', textContent: format.id });
    button.dataset.format = format.id;
    button.setAttribute('role', 'radio');
    button.addEventListener('click', () => {
      if (recorder.recording) return;
      setOptions({ ...options, format: format.id, size: '' });
    });
    formats.append(button);
    return button;
  });

  function showMessage(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  function render() {
    const recording = recorder.recording;
    for (const button of formatButtons) {
      const selected = button.dataset.format === options.format;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-checked', String(selected));
      button.disabled = recording && !selected;
    }
    const sizes = formatById(options.format).sizes.map(sizeId);
    if ([...sizeSelect.options].map((option) => option.value).join() !== sizes.join()) {
      sizeSelect.replaceChildren(...sizes.map((size) => new Option(size.replace('x', ' × '), size)));
    }
    sizeSelect.value = options.size;
    fpsSelect.value = String(options.fps);
    containerSelect.value = options.container;
    for (const select of [sizeSelect, fpsSelect, containerSelect]) select.disabled = recording;
    setIcon(recordButton, recording ? 'stop' : 'record', t(recording ? 'clip.stop' : 'clip.record'));
    recordButton.classList.toggle('is-recording', recording);
    root.classList.toggle('is-recording', recording);
    const running = recorder.progress;
    progress.textContent = running ? `${formatTime(running.seconds)} · ${formatBytes(running.bytes)}` : '';
    badge.hidden = !(recording && !open);
    badge.textContent = running ? `${t('clip.badge')} ${formatTime(running.seconds)}` : '';
  }

  function setOptions(next) {
    options = normalizeClipOptions(next);
    chrome.storage.local.set({ [STORAGE_KEY]: { format: options.format, size: options.size, fps: options.fps, container: options.container } });
    render();
    onFrameChange();
  }

  sizeSelect.addEventListener('change', () => setOptions({ ...options, size: sizeSelect.value }));
  fpsSelect.addEventListener('change', () => setOptions({ ...options, fps: Number(fpsSelect.value) }));
  containerSelect.addEventListener('change', () => setOptions({ ...options, container: containerSelect.value }));

  function saved({ blob, info, seconds, frames }) {
    const name = clipFileName(getSong(), info);
    downloadBlob(name, blob);
    lastClip = { name, seconds, frames, bytes: blob.size, type: blob.type };
    showMessage(t('clip.saved', { name, time: formatTime(seconds), size: formatBytes(blob.size) }));
    render();
    onFrameChange();
    onChange();
  }

  async function startRecording() {
    if (recorder.recording) return;
    showMessage('');
    try {
      const info = await recorder.start(options, { onStop: saved });
      if (info.container !== options.container) showMessage(t('clip.otherContainer', { container: info.container.toUpperCase() }));
    } catch (error) {
      console.error(error);
      showMessage(t(error.message === 'clip.unsupported' ? 'clip.unsupported' : 'clip.failed', { error: error.message }));
      return;
    }
    clearInterval(timer);
    timer = setInterval(render, 250);
    render();
    onFrameChange();
    onChange();
  }

  function stopRecording() {
    if (!recorder.stop()) return;
    clearInterval(timer);
    timer = null;
    render();
    onFrameChange();
  }

  recordButton.addEventListener('click', () => (recorder.recording ? stopRecording() : startRecording()));
  root.querySelector('.clip-close').addEventListener('click', () => close());
  badge.addEventListener('click', () => show());

  chrome.storage.local.get(STORAGE_KEY).then(({ [STORAGE_KEY]: stored }) => {
    if (stored && !recorder.recording) {
      options = normalizeClipOptions({ ...CLIP_DEFAULTS, ...stored });
      render();
      onFrameChange();
    }
  });
  onLanguageChange(render);
  render();

  function show() {
    open = true;
    root.hidden = false;
    render();
    onFrameChange();
    onChange();
  }

  function close() {
    open = false;
    root.hidden = true;
    render();
    onFrameChange();
    onChange();
  }

  return {
    get open() {
      return open;
    },
    get options() {
      return options;
    },
    // The frame is shown while the panel is open or a clip is being recorded.
    get framed() {
      return open || recorder.recording;
    },
    get lastClip() {
      return lastClip;
    },
    toggle: () => (open ? close() : show()),
    show,
    close,
    start: startRecording,
    stop: stopRecording,
    setOptions,
  };
}
