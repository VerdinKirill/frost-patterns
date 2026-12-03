import { depositCrystal, paintCrystal } from './crystal.js';
import { generateGeometry, type IceSegment } from './geometry.js';
import { resolveOptions, type SnowPatternsOptions } from './options.js';
import { createIceMaterial, type IceMaterial } from './ice-material.js';
import { createFrameLoop } from './frame-loop.js';
import { createFrostBackdrop } from './backdrop.js';

export interface SnowPatternsController {
  /** Resume growth from the current point. */
  play(): void;
  pause(): void;
  /** Grow again using the same seed. */
  replay(): void;
  /** Merge options; rebuild geometry without resetting growth progress. */
  update(options: SnowPatternsOptions): void;
  /** Disconnect observers and release the backing store. Safe to call twice. */
  destroy(): void;
}

/** Attach to a canvas whose CSS dimensions are already set by its owner. */
export function createSnowPatterns(canvas: HTMLCanvasElement, initial: SnowPatternsOptions = {}): SnowPatternsController {
  const context = canvas.getContext('2d', { alpha: true });
  if (!context) throw new Error('frost-patterns: Canvas 2D is not available.');
  const ctx = context;
  const doc = canvas.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new Error('frost-patterns: the canvas must belong to a browser document.');
  const view = win;
  const heightMap = doc.createElement('canvas');
  const relief = heightMap.getContext('2d')!;
  const backdrop = createFrostBackdrop(canvas, () => { if (!paused) schedule(); });
  let material: IceMaterial | null = null;
  let gpuFailed = false;
  let gpuPending = false;
  let needsPresent = false;
  let mapDirty = true;
  let lightX = 0;
  let lightY = 0;
  canvas.dataset.renderer = 'canvas';
  let input = { ...initial };
  let options = resolveOptions(input);
  let destroyed = false;
  let paused = false;
  let inView = true;
  let lastTime: number | null = null;
  let lastWeatherTime: number | null = null;
  let weatherElapsed = 0;
  let progress = 0;
  let painted = 0;
  let width = 0;
  let height = 0;
  let ratio = 1;
  let resizePending = true;
  let completed = false;
  let segments: IceSegment[] = [];
  let clip = new Path2D();
  const motion = view.matchMedia('(prefers-reduced-motion: reduce)');
  const staticMode = () => !options.animate || options.duration === 0 || (options.respectReducedMotion && motion.matches);
  const visible = () => !doc.hidden && inView;
  const snowMoving = () => options.snow && width > 0 && height > 0 && !paused && !(options.respectReducedMotion && motion.matches);
  const growing = () => progress < 1 && (segments.length > 0 || options.fog > 0);

  const loop = createFrameLoop(view, () => !destroyed && visible(),
    () => !staticMode() || (completed && snowMoving()) ? 1000 / 30 : 0, tick);

  function failGPU(): void {
    material?.destroy();
    material = null;
    gpuFailed = true;
    canvas.dataset.renderer = 'canvas';
    resizePending = true;
    schedule();
  }

  function initGPU(): void {
    if (gpuPending || material || gpuFailed || options.renderer === 'canvas') return;
    gpuPending = true;
    createIceMaterial(ctx, failGPU).then(result => {
      gpuPending = false;
      if (destroyed) { result?.destroy(); return; }
      if (options.renderer === 'canvas') { result?.destroy(); schedule(); return; }
      material = result;
      gpuFailed = !result;
      canvas.dataset.renderer = result ? 'webgpu' : 'canvas';
      needsPresent = true;
      schedule();
    }).catch(() => { gpuPending = false; if (!destroyed) failGPU(); });
  }

  function cancel(): void {
    loop.cancel();
    lastTime = null;
    lastWeatherTime = null;
  }

  function schedule(): void {
    loop.request();
  }

  function rebuild(): void {
    backdrop.clear();
    const rect = canvas.getBoundingClientRect();
    width = Math.max(0, rect.width);
    height = Math.max(0, rect.height);
    ratio = Math.min(view.devicePixelRatio || 1, options.pixelRatio, 8192 / Math.max(width, height, 1), Math.sqrt(6_000_000 / Math.max(width * height, 1)));
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    heightMap.width = canvas.width;
    heightMap.height = canvas.height;
    relief.setTransform(ratio, 0, 0, ratio, 0, 0);
    relief.globalCompositeOperation = 'lighten';
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineCap = 'round';
    const geometry = generateGeometry(width, height, options);
    segments = geometry.segments;
    clip = new Path2D();
    const t = geometry.thickness;
    if (options.coverage === 'pane' && options.sides.length) clip.rect(0, 0, width, height);
    else for (const side of options.sides) {
      if (side === 'top') clip.rect(0, 0, width, t);
      if (side === 'bottom') clip.rect(0, height - t, width, t);
      if (side === 'left') clip.rect(0, 0, t, height);
      if (side === 'right') clip.rect(width - t, 0, t, height);
    }
    painted = 0;
    completed = false;
    resizePending = false;
    needsPresent = true;
    mapDirty = true;
    initGPU();
  }

  function paint(target: number): boolean {
    if (painted >= segments.length || segments[painted]!.birth > target) return false;
    const started = view.performance.now();
    if (!material) {
      ctx.save();
      ctx.clip(clip);
    }
    relief.save();
    relief.clip(clip);
    while (painted < segments.length) {
      const segment = segments[painted]!;
      if (segment.birth > target) break;
      depositCrystal(relief, segment, options.lineWidth);
      mapDirty = true;
      needsPresent = true;
      if (!material) paintCrystal(ctx, segment, options.lineWidth, options.opacity, options.glass, options.color);
      painted++;
      // Static renders and catch-up work also yield to the browser.
      if (painted % 96 === 0 && view.performance.now() - started > 6) break;
    }
    if (!material) ctx.restore();
    relief.restore();
    return painted < segments.length && segments[painted]!.birth <= target;
  }

  function tick(now: number): void {
    if (destroyed || !visible()) { lastTime = null; return; }
    if (resizePending) rebuild();
    if (!paused && !(options.respectReducedMotion && motion.matches) && lastWeatherTime !== null) weatherElapsed += Math.min(0.1, (now - lastWeatherTime) / 1000);
    lastWeatherTime = now;
    if (staticMode()) progress = 1;
    else if (!paused && width > 0 && height > 0) {
      if (lastTime !== null) progress = Math.min(1, progress + (now - lastTime) / options.duration);
      lastTime = now;
    }
    const backlog = paint(progress);
    if (needsPresent) {
      needsPresent = false;
      const geometryChanged = mapDirty;
      if (material) {
        try { material.draw(heightMap, options, ratio, { x: lightX, y: lightY, time: options.respectReducedMotion && motion.matches ? 0 : now / 1000 }, mapDirty); mapDirty = false; }
        catch { failGPU(); return; }
      }
      if (painted === 0) backdrop.clearCrystals();
      else if (geometryChanged) backdrop.draw(heightMap, options, !backlog && progress >= 1);
    }
    backdrop.atmosphere(options, progress, weatherElapsed, width, height, options.respectReducedMotion && motion.matches);
    // Let GPU initialization finish before announcing a finished image.
    // No browser support: init resolves to null and the 2D image stays put.
    if (!backlog && !gpuPending && !completed && width > 0 && height > 0 && !growing() && !backdrop.pending) {
      completed = true;
      options.onComplete?.();
    }
    if (backlog || (!paused && growing()) || snowMoving()) schedule();
    else { lastTime = null; lastWeatherTime = null; }
  }

  function onResize(): void { resizePending = true; schedule(); }
  function onVisibility(): void {
    cancel();
    if (visible() && (resizePending || needsPresent || !completed || painted < segments.length || growing() || snowMoving())) schedule();
  }
  function onMotion(): void { cancel(); needsPresent = true; schedule(); }
  function onPointer(event: PointerEvent): void {
    if (!material || destroyed || !visible() || (options.respectReducedMotion && motion.matches)) return;
    const rect = canvas.getBoundingClientRect();
    lightX = Math.max(-1, Math.min(1, (event.clientX - rect.left) / Math.max(rect.width, 1) * 2 - 1));
    lightY = Math.max(-1, Math.min(1, (event.clientY - rect.top) / Math.max(rect.height, 1) * 2 - 1));
    needsPresent = true;
    schedule();
  }
  const resizeObserver = new ResizeObserver(onResize);
  resizeObserver.observe(canvas);
  const intersectionObserver = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    inView = entries[0]?.isIntersecting ?? true;
    onVisibility();
  });
  intersectionObserver?.observe(canvas);
  doc.addEventListener('visibilitychange', onVisibility);
  view.addEventListener('resize', onResize, { passive: true });
  view.addEventListener('pointermove', onPointer, { passive: true });
  motion.addEventListener('change', onMotion);
  schedule();

  return {
    play() { if (destroyed) return; paused = false; lastTime = null; lastWeatherTime = null; schedule(); },
    pause() { if (destroyed) return; paused = true; cancel(); },
    replay() {
      if (destroyed) return;
      cancel();
      progress = 0;
      weatherElapsed = 0;
      painted = 0;
      completed = false;
      ctx.clearRect(0, 0, width, height);
      relief.clearRect(0, 0, width, height);
      backdrop.clear();
      mapDirty = true;
      needsPresent = true;
      paused = false;
      schedule();
    },
    update(next) {
      if (destroyed) return;
      const wasCanvas = options.renderer === 'canvas';
      input = { ...input, ...next };
      options = resolveOptions(input);
      if (wasCanvas && options.renderer === 'auto') gpuFailed = false;
      if (options.renderer === 'canvas') {
        material?.destroy();
        material = null;
        canvas.dataset.renderer = 'canvas';
      }
      resizePending = true;
      lastTime = null;
      schedule();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancel();
      resizeObserver.disconnect();
      intersectionObserver?.disconnect();
      doc.removeEventListener('visibilitychange', onVisibility);
      view.removeEventListener('resize', onResize);
      view.removeEventListener('pointermove', onPointer);
      motion.removeEventListener('change', onMotion);
      segments = [];
      backdrop.destroy();
      material?.destroy();
      material = null;
      heightMap.width = heightMap.height = 1;
      canvas.width = 1;
      canvas.height = 1;
    },
  };
}
