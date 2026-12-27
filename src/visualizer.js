import { AudioEngine, audioSettings } from './audio/engine.js';
import { startDemoSource } from './audio/demo-source.js';
import { createSilenceWatch } from './audio/silence-watch.js';
import { createWater, waterSettings } from './effects/water.js';
import { createDemoController, createPlayer, createTabController, playerSettings } from './player/player.js';
import { createDebugPanel } from './ui/debug-panel.js';
import { createEqualizerPanel } from './ui/equalizer-panel.js';
import { autoSwitchSettingsFor, createAutoSwitch } from './ui/auto-switch.js';
import { createCrossfade, transitionSettings } from './ui/crossfade.js';
import { createCustomPresets } from './milk/custom-presets.js';
import { createCustomStore } from './milk/custom-store.js';
import { createFrameScheduler } from './ui/frame-scheduler.js';
import { createPresetBrowser } from './ui/preset-browser.js';
import { createPresetEditor } from './ui/preset-editor.js';
import { createSidePanels } from './ui/side-panels.js';
import { createVisconfPanel } from './ui/visconf-panel.js';
import { createClipPanel } from './ui/clip-panel.js';
import { createClipRecorder, fitFrame } from './clip/clip-export.js';
import { createNicknames } from './ui/preset-previews.js';
import { PresetLibrary } from './ui/preset-library.js';
import { createQuality, qualitySettings } from './ui/quality.js';
import { ACCENT_SWATCHES, applyAccent, createSettingsPanel } from './ui/settings-panel.js';
import { renderPresetPreviews, setMilkdropMeasuring } from './visualizers/milkdrop.js';
import { visualizers } from './visualizers/index.js';
import { backupFileName, createBackup, parseBackup, restoreBackup } from './backup/backup.js';
import { loadLanguage, onLanguageChange, t, translateDom } from './i18n/i18n.js';
import { createToasts } from './ui/toasts.js';
import { createCommandPalette } from './ui/command-palette.js';
import { createPictureInPicture } from './ui/picture-in-picture.js';
import { DEFAULT_PORT, createOverlayLink } from './overlay/overlay-link.js';
import { createFrameGrabber } from './overlay/overlay-frames.js';

const HUD_IDLE_MS = 3000;
const LIBRARY_KEY = 'presetLibrary';

const params = new URLSearchParams(location.search);
const stage = document.getElementById('stage');
const status = document.getElementById('status');
const toasts = createToasts(document.getElementById('toasts'));
const hudTitle = document.getElementById('hud-title');
const hudSubtitle = document.getElementById('hud-subtitle');
const hudBpm = document.getElementById('hud-bpm');
const hudSection = document.getElementById('hud-section');
const sectionLabel = (name) => t(`sections.${name}`);
let dropFlashUntil = 0;
const hudLights = {
  kick: document.getElementById('light-kick'),
  snare: document.getElementById('light-snare'),
  hat: document.getElementById('light-hat'),
};

const engine = new AudioEngine();
const clipRecorder = createClipRecorder({ stage, engine });
const instances = new Map();
let activeIndex = -1;
let active = null;
let switching = false;
let displaySettings = null;
const crossfade = createCrossfade();
const DISPLAY_SCHEMA = [...qualitySettings, ...transitionSettings];
const AUTO_SWITCH_SCHEMA = autoSwitchSettingsFor(visualizers);
// Colour of buttons, sliders and switches. The default is still being chosen; the swatches make comparing easy.
const APPEARANCE_SCHEMA = [{ id: 'accent', label: 'settings.appearance.accent', hint: 'settings.hints.accent', type: 'color', default: ACCENT_SWATCHES[0] }];
let autoSwitch = null;
let equalizer = null;
let palette = null;
let pip = null;
let settingsPanel = null;
let water = null;
let presetBrowser = null;
let presetEditor = null;
let presetReference = null;
let visconfPanel = null;
let clipPanel = null;
const nicknames = createNicknames();
nicknames.onChange(() => updateHud());
let sidePanels = null;
let player = null;
let library = null;
let customPresets = null;
let quality = null;
let debug = null;
let lastFrame = null;
let waterSettingsLive = null;

// `message`: a function, so the status follows a language switch.
let statusMessage = null;
function showStatus(message, { onClick } = {}) {
  statusMessage = message;
  status.textContent = message();
  status.hidden = false;
  status.disabled = !onClick;
  status.onclick = onClick ?? null;
}

// Dock: the tool buttons do what their keys do, and show which panels are open.
const dock = document.getElementById('dock');
const dockButtons = { 'dock-equalizer': 'e', 'dock-clip': 'r', 'dock-visconf': 't', 'dock-editor': 'm', 'dock-fullscreen': 'f', 'dock-pip': 'p' };
for (const [id, key] of Object.entries(dockButtons)) {
  document.getElementById(id).addEventListener('click', () => {
    keyActions[key]();
    updateHud();
    wake();
  });
}
function refreshDock() {
  const open = { 'dock-equalizer': equalizer?.open, 'dock-clip': clipPanel?.open, 'dock-visconf': visconfPanel?.open, 'dock-editor': presetEditor?.open, 'dock-pip': pip?.open };
  for (const [id, isOpen] of Object.entries(open)) document.getElementById(id).setAttribute('aria-pressed', String(Boolean(isOpen)));
}
// Panels keep clear of the dock: its height (plus gaps) is available as --dock-bottom or --dock-top.
function measureDock() {
  const space = dock.offsetHeight ? `${dock.offsetHeight + 32}px` : '24px';
  const atTop = dock.classList.contains('at-top');
  document.documentElement.style.setProperty('--dock-bottom', atTop ? '24px' : space);
  document.documentElement.style.setProperty('--dock-top', atTop ? space : '24px');
  sidePanels?.layout();
}
new ResizeObserver(measureDock).observe(dock);
new MutationObserver(measureDock).observe(dock, { attributes: true, attributeFilter: ['class'] });

function updateHud() {
  hudTitle.textContent = visualizers[activeIndex]?.name ?? '';
  hudSubtitle.textContent = active?.presetName ? nicknames.display(active.presetName) : '';
  hudSubtitle.title = active?.poolFallback ? t('hud.emptyCollection') : '';
  presetBrowser?.update();
  presetEditor?.update();
  presetReference?.update();
  refreshDock();
}

// The quality level lowers the resolution of all pictures. The window scales them back up to full size.
// While a clip is recording, the pictures are drawn at exactly the clip's resolution, whatever the quality level.
function resizeActive() {
  const clipSize = clipRecorder.size;
  const pixelRatio = clipSize ? clipSize.width / stage.clientWidth : window.devicePixelRatio * (quality?.scale ?? 1);
  active?.resize(stage.clientWidth, stage.clientHeight, pixelRatio);
  water?.resize(stage.clientWidth, stage.clientHeight, pixelRatio);
}

// Clip export: while its panel is open or a clip is recording, the stage becomes the clip's frame, centred in the window.
function layoutStage() {
  const framed = Boolean(clipPanel?.framed);
  document.body.classList.toggle('clip-framed', framed);
  if (framed) {
    const { width, height } = clipPanel.options;
    const box = fitFrame(window.innerWidth, window.innerHeight, width, height);
    Object.assign(stage.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  } else for (const property of ['left', 'top', 'width', 'height']) stage.style.removeProperty(property);
  resizeActive();
}

// `durationMs`: own cross-fade, otherwise the one from Display → Cross-fade.
async function activate(index, { durationMs } = {}) {
  if (switching) return;
  switching = true;
  try {
    const { id, create, settingsSchema = [] } = visualizers[index];
    if (!instances.has(index)) {
      const settings = settingsPanel.settingsFor(id, settingsSchema);
      instances.set(index, await create({ stage, engine, settings, library, customPresets, onPresetChange: updateHud, musicStopped, fixedTempo: overlayShowing }));
    }
    const previous = active;
    const previousIndex = activeIndex;
    active = instances.get(index);
    active.canvas.hidden = false;
    activeIndex = index;
    // Cross-fade smoothly. If Milkdrop is involved, the water rests meanwhile (see renderFrame).
    const duration = durationMs ?? Number(displaySettings?.transition ?? 0);
    autoSwitch?.noteSwitch(performance.now() / 1000);
    const involvesMilkdrop = [previousIndex, index].some((i) => visualizers[i]?.id === 'milkdrop');
    crossfade.start(previous, active, duration);
    waterPaused = crossfade.running && involvesMilkdrop;
    setWaterFade(waterPaused);
    resizeActive();
    updateHud();
    settingsPanel.showVisualizer(index);
  } catch (error) {
    console.error(error);
    showStatus(() => t('status.visualizerFailed', { name: visualizers[index].name, error: error.message }));
  } finally {
    switching = false;
  }
}

function updateBeatHud(beat, section, now) {
  for (const [band, light] of Object.entries(hudLights)) light.style.opacity = 0.25 + beat[band].pulse * 0.75;
  hudBpm.textContent = beat.bpm === null ? '– BPM' : `${Math.round(beat.bpm)} BPM`;
  const label = sectionLabel(section.name);
  if (hudSection.textContent !== label) hudSection.textContent = label;
  if (hudSection.dataset.section !== section.name) hudSection.dataset.section = section.name;
  hudSection.classList.toggle('dropped', now < dropFlashUntil);
}

// Water during a transition with Milkdrop: hide it briefly and do not compute it, then show it again.
let waterPaused = false;
function setWaterFade(hidden) {
  const canvas = document.getElementById('water');
  if (canvas) canvas.style.opacity = hidden ? '0' : '';
}

// Whether the music in the tab is paused or stopped, as the media player last reported it. Unknown (player off in
// the settings, no answer from the page) counts as playing. While a preset is edited, the picture never stops.
function musicStopped() {
  const state = player?.state;
  if (presetEditor?.open || !state || state.unavailable || !settingsPanel?.settingsFor('player', playerSettings).enabled) return false;
  return state.playing === false;
}

// Backup (settings menu): everything in one file, and back. Called from clicks, so the presets folder may ask for
// access. After reading a backup the page starts again, so every part loads the restored values.
const RESTORED_KEY = 'butterglowBackupRestored';
function backupActions() {
  const store = () => customPresets?.store ?? null;
  // Access to the presets folder, if the browser has one and it is not granted yet (needs the click).
  const access = async () => {
    const current = store();
    if (current && current.state === 'prompt') await current.connect().catch(() => {});
    return current;
  };
  return {
    async exportAll() {
      const backup = await createBackup({ storage: chrome.storage.local, customStore: await access(), extensionVersion: chrome.runtime.getManifest().version });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
      link.download = backupFileName();
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      const presets = backup.presets.length;
      return backup.presetsIncluded || store()?.state === 'none' ? () => t('backup.saved', { presets }) : () => t('backup.savedWithoutPresets');
    },
    async read(file) {
      const backup = parseBackup(await file.text());
      const date = new Date(backup.created);
      return {
        summary: () => t('backup.summary', { date: Number.isNaN(date.getTime()) ? '?' : date.toLocaleString(), presets: backup.presets.length }),
        async apply() {
          let target = await access();
          // A browser with folder access, but no folder chosen yet: the presets need one.
          if (backup.presets.length && target?.state === 'none') await target.connect().catch(() => {});
          target = store();
          const result = await restoreBackup(backup, { storage: chrome.storage.local, customStore: target });
          sessionStorage.setItem(RESTORED_KEY, JSON.stringify(result));
          location.reload();
        },
      };
    },
  };
}
function reportRestoredBackup() {
  const stored = sessionStorage.getItem(RESTORED_KEY);
  if (!stored) return;
  sessionStorage.removeItem(RESTORED_KEY);
  const { presets, presetsSkipped } = JSON.parse(stored);
  toasts.show(() => (presetsSkipped ? t('backup.restoredWithoutPresets', { presets, skipped: presetsSkipped }) : t('backup.restored', { presets })), {
    kind: presetsSkipped ? 'warn' : 'ok',
    seconds: 8,
  });
}

// Smart Overlay (settings › General): a desktop overlay that shows this picture above games. ButterGlow connects to it
// on 127.0.0.1 and sends pictures, state, beats and drops while the overlay asks for them (overlay/overlay-link.js).
const OVERLAY_SCHEMA = [
  { id: 'enabled', label: 'settings.overlay.enabled', hint: 'settings.hints.overlay', type: 'toggle', default: false },
  {
    id: 'port',
    label: 'settings.overlay.port',
    type: 'select',
    default: DEFAULT_PORT,
    options: [{ value: DEFAULT_PORT, label: () => t('settings.overlay.portDefault', { port: DEFAULT_PORT }) }],
    custom: { label: 'settings.overlay.portCustom', min: 1024, max: 65535, default: DEFAULT_PORT, unit: '' },
  },
];
const OVERLAY_MESSAGES = {
  connected: { kind: 'ok', seconds: 4 },
  unapproved: { kind: 'warn', seconds: 0 },
  outdated: { kind: 'error', seconds: 0 },
  replaced: { kind: 'warn', seconds: 8 },
};
const overlayLink = createOverlayLink({
  version: globalThis.chrome?.runtime?.getManifest?.().version ?? '0',
  onStatus: (status) => {
    toasts.dismiss('overlay');
    const message = OVERLAY_MESSAGES[status];
    if (message) toasts.show(() => t(`overlay.${status}`), { id: 'overlay', ...message });
  },
});
const grabOverlayFrame = createFrameGrabber({ stage });
// While the overlay shows the picture, Milkdrop keeps a fixed pace of 60 steps per second.
function overlayShowing() {
  return overlayLink.config.frames;
}
function applyOverlaySettings() {
  const { enabled, port } = settingsPanel.settingsFor('overlay', OVERLAY_SCHEMA);
  overlayLink.set({ enabled, port });
}
// Closing the visualizer ends the link properly (code 1000).
addEventListener('pagehide', () => overlayLink.set({ enabled: false }));

function sendToOverlay(frame, now) {
  const { config } = overlayLink;
  if (config.beats) {
    if (frame.beat.kick.hit) overlayLink.beat(frame.beat.kick.strength);
    if (frame.section.drop) overlayLink.drop(frame.section.dropStrength);
  }
  if (config.state) {
    const song = player?.state;
    overlayLink.sendState({
      playing: song && !song.unavailable ? song.playing !== false : null,
      bpm: frame.beat.bpm === null ? null : Math.round(frame.beat.bpm * 10) / 10,
      section: frame.section.name ?? null,
      title: song?.title || null,
      artist: song?.artist || null,
      preset: active?.presetName ? nicknames.display(active.presetName) : null,
    });
  }
  // Only a frame that was really drawn is readable (Milkdrop skips monitor frames).
  if (active?.drewLastFrame !== false && overlayLink.frameDue(now)) overlayLink.sendFrame(() => grabOverlayFrame(config));
}

function renderFrame(now) {
  const started = performance.now();
  const frame = engine.readFrame();
  lastFrame = frame;
  // Automatic switch. If the visualizer already exists, activate() switches immediately, and the new one draws
  // this very frame, so on a drop with its drop effect.
  // A playing visconf decides the presets itself, so the visualizer stays where it is.
  visconfPanel?.frame(frame, now);
  const busy = switching || crossfade.running || presetEditor?.open || presetReference?.open || presetBrowser?.open || visconfPanel?.playing;
  const decision = autoSwitch?.update(frame, now / 1000, { current: activeIndex, busy });
  if (decision) activate(decision.index, { durationMs: decision.durationMs });
  active?.render(frame);
  const wasFading = crossfade.running;
  // The visualizer fading out gets no more drops. Otherwise Milkdrop would still change its preset while fading out.
  const fadingFrame = crossfade.running ? { ...frame, section: { ...frame.section, drop: false, dropIn: null, dropConfirmed: false } } : frame;
  const mixed = crossfade.render(fadingFrame, performance.now(), { needsMix: !waterPaused && Boolean(waterSettingsLive?.enabled) });
  if (wasFading && !crossfade.running && waterPaused) {
    waterPaused = false;
    setWaterFade(false);
  }
  // If the visualizer did not draw this time (Milkdrop at 60 frames/s on a fast monitor), the water keeps its picture.
  if (active && !waterPaused) water?.render(frame, mixed ?? (active.drewLastFrame === false ? null : active.canvas));
  // A Milkdrop that did not draw this time has no readable picture; the clip keeps its last one.
  if (active?.drewLastFrame !== false) clipRecorder.frame();
  if (overlayLink.status === 'connected') sendToOverlay(frame, now);
  equalizer?.render(frame);
  if (frame.section.drop) dropFlashUntil = now + 250;
  if (!document.body.classList.contains('idle') || settingsPanel?.pinned) updateBeatHud(frame.beat, frame.section, now);
  quality?.frame(now);
  debug?.frame(now, performance.now() - started, frame.beat);
}

// Normally at the monitor's refresh rate. The debug view can set a frame limit, even above the refresh rate.
const scheduler = createFrameScheduler(renderFrame);

// Picture in picture (key P): the stage moves into a small window above all others. Its frames then drive the loop,
// keys pressed there count here, and this window shows a note with a way back.
pip = createPictureInPicture({
  stage,
  onChange: (win) => {
    scheduler.setSource(win);
    document.body.classList.toggle('in-pip', Boolean(win));
    refreshDock();
  },
  onResize: () => resizeActive(),
  onKey: (event) =>
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: event.key, code: event.code, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey }),
    ),
});
document.getElementById('dock-pip').hidden = !pip.supported;
document.getElementById('pip-back').addEventListener('click', () => pip.close());

async function togglePictureInPicture() {
  if (!pip.supported) return;
  if (pip.open) {
    pip.close();
    return;
  }
  // The clip's frame needs the stage in this window.
  clipPanel?.close();
  try {
    await pip.show();
  } catch (error) {
    toasts.show(() => t('pip.failed', { error: error.message }), { kind: 'error', seconds: 6 });
  }
}

const WATER_PRESETS = ['lively', 'ripples', 'classic'];

// Values for the debug view, queried four times per second.
function debugInfo() {
  const { context } = engine;
  const level = quality.level;
  const frame = lastFrame;
  const percent = (value) => String(Math.round((value ?? 0) * 100)).padStart(3);
  const latency = [context.baseLatency, context.outputLatency].map((value) => (value ? `${(value * 1000).toFixed(0)} ms` : '–'));
  return {
    quality: `${quality.auto ? `${t('settings.quality.auto')} → ` : ''}${t(level.label)} (${Math.round(level.scale * 100)} %)`,
    cssWidth: stage.clientWidth,
    cssHeight: stage.clientHeight,
    pixelRatio: window.devicePixelRatio,
    visualizerCanvas: active?.canvas,
    waterCanvas: document.getElementById('water'),
    visualizer: visualizers[activeIndex]?.name ?? '–',
    preset: active?.presetName ?? '',
    water: waterSettingsLive?.enabled ? (WATER_PRESETS.includes(waterSettingsLive.preset) ? t(`settings.water.${waterSettingsLive.preset}`) : waterSettingsLive.preset) : t('debug.off'),
    audio: `${params.has('streamId') ? 'Tab' : 'Demo'} · ${context.state} · ${context.sampleRate} Hz`,
    latency: t('debug.latencyValue', { processing: latency[0], output: latency[1] }),
    levels: frame ? `${percent(frame.bass)} / ${percent(frame.mid)} / ${percent(frame.treble)} %` : '–',
    bpm: frame?.beat.bpm ? `${frame.beat.bpm.toFixed(1)} BPM` : '–',
    section: frame ? sectionInfo(frame.section) : '–',
  };
}

function sectionInfo(section) {
  const since = section.sinceDrop === null ? t('debug.noDrop') : t('debug.lastDrop', { seconds: section.sinceDrop.toFixed(0) });
  const unconfirmed = section.dropConfirmed ? '' : ` ${t('debug.unconfirmed')}`;
  const coming = section.dropIn === null ? '' : ` · ${t('debug.dropIn', { seconds: section.dropIn.toFixed(2) })}${unconfirmed}`;
  const mode = engine.lookahead > 0 ? ` · ${t('debug.lookahead', { seconds: engine.lookahead })}` : '';
  const strength = t('debug.strength', { percent: Math.round(section.intensity * 100) });
  return `${sectionLabel(section.name)} · ${strength} · ${since}${coming}${mode}`;
}

async function toggleFullscreen() {
  const window = await chrome.windows.getCurrent();
  const state = window.state === 'fullscreen' ? 'normal' : 'fullscreen';
  await chrome.windows.update(window.id, { state });
}

const keyActions = {
  v: () => activate((activeIndex + 1) % visualizers.length),
  e: () => equalizer?.toggle(),
  t: () => visconfPanel?.toggle(),
  r: () => clipPanel?.toggle(),
  c: () => visconfPanel?.markChange(),
  // Browser, editor and reference stand side by side as far as the window allows (side-panels.js).
  b: () => presetBrowser?.toggle(),
  m: () => presetEditor?.toggle(),
  n: () => presetReference?.toggle(),
  ' ': () => player?.toggle(),
  d: () => debug?.toggle(),
  ',': () => settingsPanel?.toggle(),
  '?': () => settingsPanel?.toggleKeys(),
  Escape: () => {
    settingsPanel?.close();
    presetBrowser?.close();
    presetEditor?.close();
    presetReference?.close();
    visconfPanel?.close();
    clipPanel?.close();
  },
  f: toggleFullscreen,
  p: togglePictureInPicture,
  ArrowRight: () => active?.nextPreset?.(),
  ArrowLeft: () => active?.previousPreset?.(),
};

// Everything the command palette (Ctrl+K) offers, built fresh on each opening.
function paletteCommands() {
  const openPanel = (panel) => () => panel && !panel.open && panel.toggle();
  const press = (key) => () => {
    keyActions[key]?.();
    updateHud();
  };
  const action = (id, run, key = null, state = null) => ({ id: `action:${id}`, group: 'actions', label: t(`palette.actions.${id}`), key, run, state });
  const commands = [
    action('browser', openPanel(presetBrowser), 'B'),
    action('equalizer', openPanel(equalizer), 'E'),
    action('settings', openPanel(settingsPanel), ','),
    action('clip', openPanel(clipPanel), 'R'),
    action('visconf', openPanel(visconfPanel), 'T'),
    action('editor', openPanel(presetEditor), 'M'),
    action('reference', openPanel(presetReference), 'N'),
    action('nextPreset', press('ArrowRight'), '→'),
    action('previousPreset', press('ArrowLeft'), '←'),
    action('nextVisualizer', press('v'), 'V'),
    action('play', press(' '), t('keys.spaceKey')),
    action('favorite', () => presetBrowser?.toggleFavorite()),
    action('fullscreen', press('f'), 'F'),
    action('pictureInPicture', () => togglePictureInPicture(), 'P', () => pip.open),
    action('pin', () => document.getElementById('hud-pin').click(), null, () => settingsPanel?.pinned),
    action('keyHints', press('?'), '?'),
    action('hide', () => setMenusHidden(true), 'Alt'),
    action('debug', press('d'), 'D'),
  ].filter((command) => (command.id !== 'action:favorite' || active?.presetNames) && (command.id !== 'action:pictureInPicture' || pip?.supported));

  for (const entry of settingsPanel?.commandEntries() ?? []) {
    commands.push({
      id: entry.id,
      group: 'settings',
      label: entry.label,
      where: entry.where,
      keywords: entry.keywords,
      state: entry.value,
      run: entry.toggle
        ? () => {
            const on = entry.toggle();
            toasts.show(() => `${entry.label}: ${t(on ? 'palette.on' : 'palette.off')}`, { id: 'setting', kind: 'ok' });
          }
        : entry.reveal,
    });
  }

  if (equalizer) {
    commands.push({
      id: 'eq:enabled',
      group: 'equalizer',
      label: t('palette.equalizerOn'),
      keywords: 'equalizer eq',
      state: () => equalizer.enabled,
      run: () => {
        equalizer.setEnabled(!equalizer.enabled);
        toasts.show(() => `${t('palette.equalizerOn')}: ${t(equalizer.enabled ? 'palette.on' : 'palette.off')}`, { id: 'setting', kind: 'ok' });
      },
    });
    for (const mode of ['curve', 'pro']) {
      commands.push({
        id: `eq:mode:${mode}`,
        group: 'equalizer',
        label: `${t('palette.equalizerMode')} ${t(`eq.modes.${mode}`)}`,
        keywords: 'equalizer eq',
        state: () => (equalizer.mode === mode ? t('palette.current') : null),
        run: () => {
          equalizer.setMode(mode);
          if (!equalizer.open) equalizer.toggle();
        },
      });
    }
    for (const name of equalizer.presetNames) {
      commands.push({
        id: `eq:${name}`,
        group: 'equalizer',
        label: `${t('palette.equalizerPreset')} ${t(`eq.presets.${name}`)}`,
        keywords: 'equalizer eq preset',
        run: () => {
          equalizer.applyPreset(name);
          toasts.show(() => t('toast.equalizerPreset', { name: t(`eq.presets.${name}`) }), { id: 'equalizer', kind: 'ok' });
        },
      });
    }
  }

  visualizers.forEach(({ id, name }, index) =>
    commands.push({
      id: `visualizer:${id}`,
      group: 'visualizers',
      label: name,
      keywords: 'visualizer',
      state: () => (index === activeIndex ? t('palette.current') : null),
      run: () => activate(index),
    }),
  );

  for (const name of active?.presetNames ?? []) {
    const nickname = nicknames?.get(name) || '';
    commands.push({
      id: `preset:${name}`,
      group: 'presets',
      label: nickname || name,
      keywords: nickname ? name : '',
      state: () => (active?.presetName === name ? t('palette.current') : null),
      run: () => {
        active.selectPreset(name);
        updateHud();
        presetBrowser?.update();
      },
    });
  }
  return commands;
}

// Alt alone hides all menus until Alt or Escape shows them again. The mouse does not bring them back.
// Open panels stay open, they are just invisible. Alt together with another key does not count.
let menusHidden = false;
let altAlone = false;
function setMenusHidden(hidden) {
  menusHidden = hidden;
  document.body.classList.toggle('menus-hidden', hidden);
  // Otherwise keys end up in the invisible search field or editor.
  if (hidden && document.activeElement !== document.body) document.activeElement?.blur?.();
}
window.addEventListener(
  'keydown',
  (event) => {
    if (event.key === 'Alt') {
      if (!event.repeat) altAlone = true;
      event.preventDefault();
      return;
    }
    altAlone = false;
    if (menusHidden && event.key === 'Escape') {
      // Escape only shows everything again, without closing the panels at the same time.
      event.stopImmediatePropagation();
      event.preventDefault();
      setMenusHidden(false);
    }
  },
  { capture: true },
);
window.addEventListener('keyup', (event) => {
  if (event.key !== 'Alt') return;
  event.preventDefault();
  if (altAlone) setMenusHidden(!menusHidden);
  altAlone = false;
});
window.addEventListener('blur', () => (altAlone = false)); // Alt+Tab: the key release arrives in the other window.

window.addEventListener('keydown', (event) => {
  // Ctrl+K (Cmd+K on a Mac) opens the command palette from anywhere, even from a text field.
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    palette?.toggle();
    return;
  }
  // Arrow keys on a slider or a select change that and not the preset.
  const isControl = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement;
  if (isControl && event.key.startsWith('Arrow')) return;
  // While typing in a text field (search, name of a collection), letters do not count as shortcuts.
  const isTyping =
    event.target instanceof HTMLTextAreaElement || (event.target instanceof HTMLInputElement && ['text', 'search', 'number'].includes(event.target.type));
  if (isTyping && event.key !== 'Escape') return;
  // On a button, the space bar already triggers the button itself.
  if (event.key === ' ' && event.target instanceof HTMLButtonElement) return;
  // Ctrl+C, Ctrl+F and the like belong to the browser (and Ctrl+Z to the visconf editor).
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === ' ') event.preventDefault();
  const action = keyActions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (!action) return;
  action();
  updateHud();
  wake();
});

let idleTimer;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  if (palette?.open || equalizer?.open || presetBrowser?.open || presetEditor?.open || presetReference?.open || visconfPanel?.open || clipPanel?.open) return;
  idleTimer = setTimeout(goIdle, HUD_IDLE_MS);
}
// An open dropdown would otherwise be left standing alone when the menu hides. So while a select has
// focus, nothing is hidden. After a selection it gives up focus (see below).
function goIdle() {
  if (document.activeElement?.tagName === 'SELECT') {
    idleTimer = setTimeout(goIdle, HUD_IDLE_MS);
    return;
  }
  document.body.classList.add('idle');
}
for (const type of ['pointermove', 'pointerdown', 'input']) window.addEventListener(type, wake);
window.addEventListener('change', (event) => {
  if (event.target.tagName === 'SELECT') event.target.blur();
  wake();
});

new ResizeObserver(resizeActive).observe(stage);
window.addEventListener('resize', layoutStage); // Also when moving to a monitor with a different scaling.

// The tab is muted while being captured. A suspended AudioContext would mean silence, so ask for a click.
function ensureAudioRunning() {
  if (engine.context.state === 'running') return;
  showStatus(() => t('status.clickToStart'), {
    onClick: async () => {
      await engine.context.resume();
      status.hidden = true;
    },
  });
}

// The tab reports playback, but only silence arrives: usually the music plays in an app or on another device
// (Spotify Connect), sometimes copy protection. Say so instead of leaving the user in front of 0 %. The hint goes away by itself when sound arrives.
function watchForSilence(controller) {
  const watch = createSilenceWatch({
    readPeak: () => engine.inputPeak(),
    readTab: () => controller.send('state'),
    onSilent: (service) => {
      // Stays until sound arrives or it is closed.
      toasts.show(() => (service ? t('status.silentService', { service }) : t('status.silentTab')), { id: 'silent', kind: 'warn', seconds: 0 });
    },
    onSound: () => toasts.dismiss('silent'),
  });
  setInterval(() => {
    if (engine.context.state === 'running') watch.check(performance.now() / 1000);
  }, 1000);
}

// Language switch at runtime: static texts, the status line and the overlay. The panels listen themselves.
onLanguageChange(() => {
  translateDom();
  if (statusMessage && !status.hidden) status.textContent = statusMessage();
  updateHud();
});

async function start() {
  await loadLanguage();
  translateDom();
  if (params.has('error')) {
    showStatus(() => t('status.cannotCapture', { error: params.get('error') }));
    return;
  }

  try {
    if (params.has('streamId')) {
      await engine.captureTab(params.get('streamId'));
      engine.onStreamEnded(() => showStatus(() => t('status.streamEnded')));
    } else if (params.has('demo')) {
      startDemoSource(engine.context, engine.input, { bpm: Number(params.get('bpm')) || undefined, dense: params.has('dense'), voice: params.get('voice') });
    } else {
      showStatus(() => t('status.startFromIcon'));
      return;
    }
  } catch (error) {
    console.error(error);
    showStatus(() => t('status.captureFailed', { error: error.message }));
    return;
  }

  const { [LIBRARY_KEY]: storedLibrary } = await chrome.storage.local.get(LIBRARY_KEY);
  library = new PresetLibrary(storedLibrary, { save: (data) => chrome.storage.local.set({ [LIBRARY_KEY]: data }) });

  // Own presets from the presets folder. The remembered folder is read without asking; otherwise the list stays empty
  // until a folder is connected in the preset browser or when saving.
  customPresets = createCustomPresets(createCustomStore());
  customPresets.onChange(() => {
    const map = customPresets.presetMap();
    for (const instance of instances.values()) instance.addPresets?.(map);
    library.setOwn(customPresets.names);
    presetBrowser?.refreshFolder();
  });
  // Own presets must never hold up the start: after 3 seconds it continues without them; they arrive later.
  const restoring = customPresets.restore().catch((error) => console.warn('Custom presets not available:', error));
  await Promise.race([restoring, new Promise((done) => setTimeout(done, 3000))]);
  presetBrowser = createPresetBrowser({
    hud: document.getElementById('hud'),
    library,
    customPresets,
    nicknames,
    getVisualizer: () => active,
    onFavorite: (name, favorite) =>
      toasts.show(() => t(favorite ? 'toast.favoriteAdded' : 'toast.favoriteRemoved', { name: nicknames?.get(name) || name }), { id: 'favorite', kind: favorite ? 'ok' : 'info' }),
    onChange: () => {
      sidePanels?.layout();
      updateHud();
      wake();
    },
  });
  // The second window for reference is a copy of the editor, made before it builds its tabs.
  const editorRoot = document.getElementById('preset-editor');
  const referenceRoot = editorRoot.cloneNode(true);
  referenceRoot.id = 'preset-reference';
  referenceRoot.dataset.i18nAriaLabel = 'editor.referenceLabel';
  referenceRoot.setAttribute('aria-label', t('editor.referenceLabel'));
  referenceRoot.querySelector('.pe-compare').remove();
  editorRoot.after(referenceRoot);
  const panelChanged = () => {
    sidePanels?.layout();
    refreshDock();
    wake();
  };
  presetEditor = createPresetEditor({
    root: editorRoot,
    getMilkdrop: () => (active?.currentPreset ? active : null),
    customPresets,
    onChange: panelChanged,
  });
  presetReference = createPresetEditor({
    root: referenceRoot,
    getMilkdrop: () => (active?.currentPreset ? active : null),
    onChange: panelChanged,
    reference: true,
  });
  editorRoot.querySelector('.pe-compare').addEventListener('click', () => presetReference.toggle());
  const panelOf = (element, panel) => ({ element, isOpen: () => panel.open, close: () => panel.close() });
  const browserPanel = panelOf(document.getElementById('preset-browser'), presetBrowser);
  const editorPanel = panelOf(editorRoot, presetEditor);
  const referencePanel = panelOf(referenceRoot, presetReference);

  settingsPanel = await createSettingsPanel({
    hud: document.getElementById('hud'),
    visualizers,
    sections: [
      { id: 'audio', tab: 'sound', card: 'audio', schema: audioSettings, onChange: (settings) => engine.applySettings(settings) },
      { id: 'player', tab: 'player', card: 'player', schema: playerSettings, onChange: () => player?.applySettings() },
      { id: 'water', tab: 'water', card: 'water', schema: waterSettings },
      { id: 'autoSwitch', tab: 'switching', card: 'visualizers', schema: AUTO_SWITCH_SCHEMA },
      { id: 'display', tab: 'picture', card: 'performance', schema: DISPLAY_SCHEMA, onChange: () => quality?.applySettings() },
      { id: 'appearance', tab: 'general', card: 'appearance', schema: APPEARANCE_SCHEMA, onChange: (settings) => applyAccent(settings.accent) },
      { id: 'overlay', tab: 'general', card: 'overlay', schema: OVERLAY_SCHEMA, onChange: applyOverlaySettings },
    ],
    actions: [
      { tab: 'sound', card: 'audio', label: 'settings.audio.equalizer', hint: 'settings.hints.equalizer', button: 'settings.audio.openEqualizer', run: () => equalizer?.open || equalizer?.toggle() },
    ],
    onSelectVisualizer: (index) => activate(index),
    onPinChange: wake,
    onOpenChange: () => {
      // Settings and the clip panel share the top left corner: the one opened last stays.
      if (settingsPanel?.open && clipPanel?.open) clipPanel.close();
      sidePanels?.layout();
      refreshDock();
    },
    backup: backupActions(),
  });
  reportRestoredBackup();
  applyOverlaySettings();
  applyAccent(settingsPanel.settingsFor('appearance', APPEARANCE_SCHEMA).accent);

  engine.applySettings(settingsPanel.settingsFor('audio', audioSettings));
  displaySettings = settingsPanel.settingsFor('display', DISPLAY_SCHEMA);
  autoSwitch = createAutoSwitch({
    visualizers,
    settings: settingsPanel.settingsFor('autoSwitch', AUTO_SWITCH_SCHEMA),
    transitionMs: () => Number(displaySettings.transition ?? 0),
  });
  quality = createQuality({ settings: displaySettings, onScaleChange: resizeActive });
  debug = await createDebugPanel({
    root: document.getElementById('debug'),
    getInfo: debugInfo,
    onLimitChange: (limit, open) => {
      scheduler.setLimit(limit);
      setMilkdropMeasuring(open);
      quality.setTarget(limit);
    },
  });

  // The player controls the captured tab, in demo mode the demo beat.
  const tabId = Number(params.get('tab'));
  const controller = params.has('streamId') && tabId ? createTabController(tabId) : createDemoController(engine.context);
  player = createPlayer({
    root: document.getElementById('player'),
    controller,
    settings: settingsPanel.settingsFor('player', playerSettings),
    volume: {
      get: () => settingsPanel.settingsFor('audio', audioSettings).volume,
      set: (percent) => settingsPanel.setValue('audio', 'volume', percent),
      watch: (listener) => settingsPanel.watch('audio', listener),
    },
    // Hidden in the menu, the player still asks the tab for title and position if a visconf needs them.
    needsState: () => Boolean(visconfPanel?.needsPlayerState),
  });
  if (params.has('streamId')) watchForSilence(controller);

  visconfPanel = createVisconfPanel({
    root: document.getElementById('visconf'),
    badge: document.getElementById('visconf-badge'),
    getMilkdrop: () => (active?.selectPreset ? active : null),
    getPlayerState: () => player.state,
    seek: (fraction) => player.seek(fraction),
    control: player,
    library,
    nicknames,
    getLookahead: () => engine.lookahead,
    getInputPeak: () => engine.inputPeak(),
    onChange: wake,
  });

  clipPanel = createClipPanel({
    root: document.getElementById('clip'),
    badge: document.getElementById('clip-badge'),
    recorder: clipRecorder,
    getSong: () => {
      const state = player.state;
      return state && !state.unavailable ? { artist: state.artist, title: state.title } : null;
    },
    onFrameChange: layoutStage,
    onChange: () => {
      // The clip panel sits top left, where the settings are.
      if (clipPanel?.open) settingsPanel.close();
      refreshDock();
      wake();
    },
  });

  // The water is a bonus: if WebGL 2 is missing, the rest keeps running without it.
  try {
    waterSettingsLive = settingsPanel.settingsFor('water', waterSettings);
    // "Show water" belongs to each visualizer: Milkdrop starts without water, Neon Ring with it.
    Object.defineProperty(waterSettingsLive, 'enabled', {
      get: () => {
        const { id, settingsSchema = [] } = visualizers[activeIndex] ?? {};
        return id ? Boolean(settingsPanel.settingsFor(id, settingsSchema).water) : false;
      },
    });
    water = createWater({ stage, settings: waterSettingsLive });
    resizeActive();
  } catch (error) {
    console.warn('Water not available:', error);
  }

  equalizer = await createEqualizerPanel({
    root: document.getElementById('equalizer'),
    engine,
    onVisibilityChange: () => {
      sidePanels?.layout();
      refreshDock();
      wake();
    },
  });
  document.getElementById('eq-close').addEventListener('click', () => equalizer.toggle());

  palette = await createCommandPalette({
    root: document.getElementById('palette'),
    getCommands: paletteCommands,
    onOpenChange: (open) => {
      document.getElementById('dock-palette').setAttribute('aria-expanded', String(open));
      wake();
    },
  });
  document.getElementById('dock-palette').addEventListener('click', () => palette.show());

  // Settings, equalizer, editor, reference and preset browser stand side by side on the right, from right to left.
  const settingsSheet = { element: document.getElementById('hud-menu'), isOpen: () => settingsPanel.open, close: () => settingsPanel.close() };
  const equalizerSheet = panelOf(document.getElementById('equalizer'), equalizer);
  sidePanels = createSidePanels({
    panels: [equalizerSheet, editorPanel, referencePanel, browserPanel],
    leftPanels: [settingsSheet],
    closeOrder: [browserPanel, referencePanel, editorPanel, equalizerSheet, settingsSheet],
  });
  sidePanels.layout();
  refreshDock();

  ensureAudioRunning();
  wake();
  scheduler.start();
  await activate(0);
}

// Access for the smoke test and for trying things out in DevTools.
globalThis.app = {
  engine,
  visualizers,
  activate,
  keyActions,
  renderPresetPreviews,
  get crossfade() {
    return crossfade;
  },
  get autoSwitch() {
    return autoSwitch;
  },
  get waterPaused() {
    return waterPaused;
  },
  get scheduler() {
    return scheduler;
  },
  get active() {
    return active;
  },
  get library() {
    return library;
  },
  get customPresets() {
    return customPresets;
  },
  get presetBrowser() {
    return presetBrowser;
  },
  get presetEditor() {
    return presetEditor;
  },
  get presetReference() {
    return presetReference;
  },
  get nicknames() {
    return nicknames;
  },
  get visconfPanel() {
    return visconfPanel;
  },
  get clipPanel() {
    return clipPanel;
  },
  clipRecorder,
  get toasts() {
    return toasts;
  },
  get palette() {
    return palette;
  },
  get pip() {
    return pip;
  },
  get overlayLink() {
    return overlayLink;
  },
  get settingsPanel() {
    return settingsPanel;
  },
  get equalizer() {
    return equalizer;
  },
  get player() {
    return player;
  },
  get water() {
    return water;
  },
  get quality() {
    return quality;
  },
  get debug() {
    return debug;
  },
  get menusHidden() {
    return menusHidden;
  },
};

// All modules have loaded once this line runs, so the notice for a failed start is not needed.
document.getElementById('startup-failed')?.remove();
start().catch((error) => {
  console.error(error);
  showStatus(() => t('status.startFailed', { error: error.message }));
});
