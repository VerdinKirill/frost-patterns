import type { ResolvedOptions } from './options.js';
import { createRandom } from './random.js';
import { syncOverlay, type OverlayStyle } from './overlay.js';

interface Flake { x: number; y: number; radius: number; speed: number; sway: number; phase: number; alpha: number; sprite: number }

/** Snow and full-glass haze share the frost canvas's fade, mask and lifetime. */
export function createAtmosphere(canvas: HTMLCanvasElement) {
  const doc = canvas.ownerDocument;
  const fog = doc.createElement('div');
  const snow = doc.createElement('canvas');
  fog.dataset.frostFog = '';
  snow.dataset.frostSnow = '';
  fog.setAttribute('aria-hidden', 'true');
  snow.setAttribute('aria-hidden', 'true');
  const ctx = snow.getContext('2d');
  const atlas = doc.createElement('canvas');
  const spriteSize = 32;
  const spriteColumns = 16;
  let flakes: Flake[] = [];
  let key = '';
  let fogActive = false;
  let snowActive = false;
  let snowWidth = 0;
  let snowHeight = 0;
  let snowStart: number | null = null;
  let dirty = true;
  let snowRatio = 1;
  let lastSnowDraw = -Infinity;
  let lastReducedMotion = false;
  let lastHaze = -1;
  let lastOpacity = -1;

  function paintSprite(paint: CanvasRenderingContext2D, index: number, radius: number, alpha: number, ratio: number): void {
    paint.save();
    // shadowBlur is measured in backing pixels, independent of the transform.
    paint.translate((index % spriteColumns + 0.5) * spriteSize, (Math.floor(index / spriteColumns) + 0.5) * spriteSize);
    paint.scale(ratio, ratio);
    paint.globalAlpha = alpha;
    paint.fillStyle = '#eef8ff';
    paint.shadowColor = '#e0f3ff';
    paint.shadowBlur = radius > 1.8 ? 3 : 0;
    paint.beginPath();
    paint.arc(0, 0, radius, 0, Math.PI * 2);
    paint.fill();
    paint.restore();
  }

  function sync(style: OverlayStyle, behind: HTMLElement) {
    if (fogActive) {
      if (fog.nextSibling !== behind) behind.before(fog);
      syncOverlay(fog, style);
    } else fog.remove();
    if (snowActive) {
      if (canvas.nextSibling !== snow) canvas.after(snow);
      syncOverlay(snow, style);
    } else snow.remove();
  }

  return {
    get active() { return fogActive || snowActive; },
    sync,
    draw(options: ResolvedOptions, progress: number, elapsed: number, width: number, height: number, reducedMotion: boolean) {
      const eased = progress * progress * (3 - 2 * progress);
      const haze = options.fog * eased;
      const wasFog = fogActive;
      const wasSnow = snowActive;
      fogActive = haze > 0 && options.opacity > 0 && width > 0 && height > 0;
      snowActive = options.snow && options.opacity > 0 && width > 0 && height > 0 && ctx !== null;
      if (fogActive && (haze !== lastHaze || options.opacity !== lastOpacity)) {
        fog.style.backdropFilter = `blur(${haze * 5}px) saturate(${1 - haze * 0.12})`;
        fog.style.setProperty('-webkit-backdrop-filter', fog.style.backdropFilter);
        fog.style.backgroundColor = `rgba(224, 238, 247, ${haze * 0.22 * options.opacity})`;
        lastHaze = haze;
        lastOpacity = options.opacity;
      }
      if (snowActive && ctx) {
        if (!wasSnow || snowStart === null) snowStart = elapsed;
        const appearance = reducedMotion ? 1 : Math.max(0, Math.min(1, (elapsed - snowStart) / 3));
        const fade = appearance * appearance * (3 - 2 * appearance);
        const nextKey = `${typeof options.seed}:${options.seed}:${width}:${height}:${options.opacity}`;
        let redraw = !wasSnow || reducedMotion !== lastReducedMotion;
        lastReducedMotion = reducedMotion;
        if (key !== nextKey) {
          redraw = true;
          key = nextKey;
          snowWidth = width;
          snowHeight = height;
          const ratio = snowRatio = Math.min(1, 1920 / Math.max(width, height));
          snow.width = Math.max(1, Math.round(width * ratio));
          snow.height = Math.max(1, Math.round(height * ratio));
          ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
          const random = createRandom(`${options.seed}:snow`);
          const count = Math.min(160, Math.max(16, Math.round(width * height / 15_000)));
          atlas.width = spriteColumns * spriteSize;
          atlas.height = Math.ceil(count / spriteColumns) * spriteSize;
          const paint = atlas.getContext('2d')!;
          flakes = Array.from({ length: count }, (_, index) => {
            const depth = random();
            const flake = { x: random(), y: random(), radius: 0.55 + depth * 2.2, speed: 10 + depth * 30, sway: 3 + random() * 12, phase: random() * Math.PI * 2, alpha: 0.2 + depth * 0.5 };
            paintSprite(paint, index, flake.radius, flake.alpha * options.opacity, ratio);
            return { ...flake, sprite: index };
          });
        }
        // Keep motion tied to elapsed time; skip raster work between 30 Hz frames.
        if (redraw || elapsed - lastSnowDraw >= 1 / 30 - 0.001) {
          lastSnowDraw = elapsed;
          ctx.clearRect(0, 0, snowWidth, snowHeight);
          ctx.globalAlpha = fade;
          for (const flake of flakes) {
            const y = ((flake.y * (height + 12) + elapsed * flake.speed) % (height + 12)) - 6;
            const x = ((flake.x * (width + 20) + Math.sin(elapsed * 0.45 + flake.phase) * flake.sway + elapsed * 3) % (width + 20) + width + 20) % (width + 20) - 10;
            const size = spriteSize / snowRatio;
            ctx.drawImage(atlas, flake.sprite % spriteColumns * spriteSize, Math.floor(flake.sprite / spriteColumns) * spriteSize,
              spriteSize, spriteSize, x - size / 2, y - size / 2, size, size);
          }
        }
      }
      const changed = dirty || wasFog !== fogActive || wasSnow !== snowActive;
      dirty = false;
      return changed;
    },
    clear() {
      fogActive = snowActive = false;
      snowStart = null;
      lastSnowDraw = -Infinity;
      fog.remove();
      snow.remove();
      ctx?.clearRect(0, 0, snowWidth, snowHeight);
      dirty = true;
    },
    destroy() {
      fog.remove();
      snow.remove();
      snow.width = snow.height = 1;
      atlas.width = atlas.height = 1;
      flakes = [];
    },
  };
}
