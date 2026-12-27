// Pictures for Smart Overlay: the visible layers of the stage, cut to the overlay's aspect ratio from the middle
// (no stretching, no bars), scaled down and packed as JPEG. Call grab() right after a frame was drawn, while the
// WebGL pictures are still readable.
import { stageLayers } from '../clip/clip-export.js';

// The part of a source of sourceWidth × sourceHeight that fills width × height without distortion, centred.
export function coverCrop(sourceWidth, sourceHeight, width, height) {
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const cropWidth = width / scale;
  const cropHeight = height / scale;
  return { x: (sourceWidth - cropWidth) / 2, y: (sourceHeight - cropHeight) / 2, width: cropWidth, height: cropHeight };
}

export function createFrameGrabber({ stage, background = '#05030f' }) {
  let canvas = null;
  let context = null;

  // Draws now and returns a promise of the JPEG.
  return function grab({ width, height, quality }) {
    if (!canvas || canvas.width !== width || canvas.height !== height) {
      canvas = new OffscreenCanvas(width, height);
      context = canvas.getContext('2d', { alpha: false });
    }
    context.globalAlpha = 1;
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    for (const layer of stageLayers(stage)) {
      // Each layer stretches over the whole stage, so the same cut fits every layer in its own resolution.
      const crop = coverCrop(layer.canvas.width, layer.canvas.height, width, height);
      context.globalAlpha = layer.opacity;
      context.drawImage(layer.canvas, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
    }
    return canvas.convertToBlob({ type: 'image/jpeg', quality });
  };
}
