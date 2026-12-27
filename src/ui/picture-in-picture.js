// Picture in picture: the visualizer in a small window that stays above all other windows (Chrome's Document
// Picture-in-Picture, Chrome 116 and later). The stage with its canvases moves into that window and back; sound and
// analysis keep running here. Chrome gives the window a thin title bar of its own; it cannot be placed by code.

const DEFAULT_SIZE = { width: 480, height: 270 };

// Only what the stage needs; the main style sheet stays here.
const STAGE_STYLE = `
  html, body { margin: 0; height: 100%; overflow: hidden; background: #05030f; }
  #stage { position: relative; isolation: isolate; width: 100%; height: 100%; overflow: hidden; background: #05030f; }
  #stage canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
  #stage canvas[hidden] { display: none; }
  #water { z-index: 1; pointer-events: none; }
`;

export function createPictureInPicture({ stage, title = 'ButterGlow', onChange = () => {}, onResize = () => {}, onKey = () => {} }) {
  const supported = 'documentPictureInPicture' in window;
  let pipWindow = null;
  let marker = null; // where the stage goes back to

  function restore() {
    if (!pipWindow) return;
    marker.replaceWith(stage);
    marker = null;
    pipWindow = null;
    onChange(null);
    onResize();
  }

  // Needs a click or a key press just before (Chrome's rule for new windows).
  async function open() {
    if (!supported || pipWindow) return pipWindow;
    const win = await window.documentPictureInPicture.requestWindow(DEFAULT_SIZE);
    const style = win.document.createElement('style');
    style.textContent = STAGE_STYLE;
    win.document.head.append(style);
    win.document.title = title;
    marker = document.createComment('stage');
    stage.replaceWith(marker);
    win.document.body.append(stage);
    pipWindow = win;
    win.addEventListener('pagehide', restore, { once: true });
    win.addEventListener('resize', () => onResize());
    // Keys in the small window work like in the big one (next preset, play, …).
    win.addEventListener('keydown', (event) => {
      if (event.key === ' ') event.preventDefault();
      onKey(event);
    });
    onChange(win);
    onResize();
    return win;
  }

  function close() {
    pipWindow?.close();
    restore();
  }

  return {
    supported,
    get open() {
      return pipWindow !== null;
    },
    get window() {
      return pipWindow;
    },
    toggle: () => (pipWindow ? close() : open()),
    show: open,
    close,
  };
}
