import type { ResolvedOptions } from './options.js';
import { createAtmosphere } from './atmosphere.js';
import { readOverlay, syncOverlay, type OverlayStyle } from './overlay.js';

interface MaskJob { url?: string; image?: HTMLImageElement }

/** A masked sibling blurs the page while keeping the crystal canvas sharp. */
export function createFrostBackdrop(canvas: HTMLCanvasElement, onMaskReady: () => void = () => {}) {
  const doc = canvas.ownerDocument;
  const view = doc.defaultView!;
  const supported = view.CSS?.supports('backdrop-filter', 'blur(1px)')
    || view.CSS?.supports('-webkit-backdrop-filter', 'blur(1px)');
  const layer = doc.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.dataset.frostBackdrop = '';
  layer.hidden = true;
  const atmosphere = createAtmosphere(canvas);
  const mask = doc.createElement('canvas');
  const ctx = mask.getContext('2d', { willReadFrequently: true })!;
  const sample = doc.createElement('canvas');
  const sampleCtx = sample.getContext('2d')!;
  let source: HTMLCanvasElement | undefined;
  let options: ResolvedOptions | undefined;
  let placement: OverlayStyle | undefined;
  let image = '';
  let activeUrl: string | undefined;
  let activeImage: HTMLImageElement | undefined;
  let encoding = false;
  let job: MaskJob | undefined;
  let dirty = false;
  let finalRequested = false;
  let failed = false;
  let timer: number | undefined;
  let lastSnapshot = -Infinity;
  let originalPosition: string | undefined;
  let destroyed = false;

  function applyMask() {
    if (!placement || !options) return;
    const outer = placement.maskImage !== 'none' ? placement.maskImage : '';
    const values = {
      backdropFilter: `blur(${options.backdropBlur}px)`,
      maskImage: outer ? `${image}, ${outer}` : image,
      maskSize: outer ? `100% 100%, ${placement.maskSize}` : '100% 100%',
      maskPosition: outer ? `0 0, ${placement.maskPosition}` : '0 0',
      maskRepeat: outer ? `no-repeat, ${placement.maskRepeat}` : 'no-repeat',
      maskComposite: 'intersect',
      display: image ? placement.display : 'none',
    };
    for (const key of Object.keys(values) as (keyof typeof values)[]) {
      if (layer.style[key] !== values[key]) layer.style[key] = values[key];
    }
    if (layer.style.getPropertyValue('-webkit-backdrop-filter') !== values.backdropFilter) {
      layer.style.setProperty('-webkit-backdrop-filter', values.backdropFilter);
    }
    layer.hidden = !image;
  }

  function sync() {
    if (destroyed || !options) return;
    const style = view.getComputedStyle(canvas);
    placement = readOverlay(canvas, style);
    if (!image && !atmosphere.active) {
      layer.remove();
      atmosphere.sync(placement, layer);
      return;
    }
    if (style.position === 'static') {
      originalPosition ??= canvas.style.position;
      canvas.style.position = 'relative';
    }
    syncOverlay(layer, placement, false);
    applyMask();
    if (layer.parentNode !== canvas.parentNode) canvas.before(layer);
    atmosphere.sync(placement, layer);
  }

  function discardJob() {
    if (job?.url) view.URL.revokeObjectURL(job.url);
    if (job?.image) job.image.src = '';
    job = undefined;
  }

  function fail(current: MaskJob) {
    if (job !== current) return;
    discardJob();
    dirty = finalRequested = false;
    failed = true;
    image = '';
    if (activeUrl) view.URL.revokeObjectURL(activeUrl);
    activeUrl = undefined;
    if (activeImage) activeImage.src = '';
    activeImage = undefined;
    applyMask();
    onMaskReady();
  }

  async function accept(current: MaskJob, blob: Blob | null) {
    if (destroyed || job !== current) return;
    if (!blob) { fail(current); return; }
    try {
      current.url = view.URL.createObjectURL(blob);
      current.image = new view.Image();
      current.image.src = current.url;
      await current.image.decode();
      if (destroyed || job !== current) return;
      const previous = activeUrl;
      const previousImage = activeImage;
      activeUrl = current.url;
      activeImage = current.image;
      image = `url("${activeUrl}")`;
      job = undefined;
      // A new bitmap needs no layout read or full CSS synchronization.
      if (placement && layer.parentNode === canvas.parentNode) applyMask();
      else sync();
      if (previous) view.URL.revokeObjectURL(previous);
      if (previousImage) previousImage.src = '';
      queueSnapshot();
      onMaskReady();
    } catch { fail(current); }
  }

  function snapshot() {
    timer = undefined;
    if (destroyed || failed || encoding || job || !dirty || !source || !options) return;
    const current: MaskJob = {};
    job = current;
    dirty = finalRequested = false;
    lastSnapshot = view.performance.now();
    try {
      const scale = Math.min(1, 1024 / Math.max(source.width, source.height));
      const width = Math.max(1, Math.round(source.width * scale));
      const height = Math.max(1, Math.round(source.height * scale));
      sample.width = width; sample.height = height;
      sampleCtx.globalAlpha = options.opacity;
      sampleCtx.drawImage(source, 0, 0, width, height);
      mask.width = width; mask.height = height;
      ctx.globalAlpha = 1;
      ctx.drawImage(sample, 0, 0);
      // CSS uses alpha only. Remove unused relief RGB before PNG compression.
      ctx.globalCompositeOperation = 'source-in';
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      encoding = true;
      mask.toBlob(blob => {
        encoding = false;
        if (destroyed) return;
        if (job !== current) { queueSnapshot(); onMaskReady(); return; }
        void accept(current, blob);
      }, 'image/png');
    } catch { encoding = false; fail(current); }
  }

  function queueSnapshot() {
    if (destroyed || failed || encoding || job || !dirty) return;
    const remaining = finalRequested ? 0 : 200 - (view.performance.now() - lastSnapshot);
    if (remaining <= 0) {
      view.clearTimeout(timer);
      snapshot();
    } else if (timer === undefined) timer = view.setTimeout(snapshot, remaining);
  }

  function clearCrystals() {
    view.clearTimeout(timer);
    timer = undefined;
    discardJob();
    source = undefined;
    dirty = finalRequested = failed = false;
    image = '';
    layer.hidden = true;
    layer.style.display = 'none';
    layer.style.maskImage = '';
    if (activeUrl) view.URL.revokeObjectURL(activeUrl);
    activeUrl = undefined;
    if (activeImage) activeImage.src = '';
    activeImage = undefined;
    mask.width = mask.height = 1;
    sample.width = sample.height = 1;
    lastSnapshot = -Infinity;
  }

  function clear() { clearCrystals(); atmosphere.clear(); }
  const observer = new MutationObserver(sync);
  const layoutObserver = new ResizeObserver(sync);
  observer.observe(canvas, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
  if (canvas.parentElement) layoutObserver.observe(canvas.parentElement);
  view.addEventListener('resize', sync, { passive: true });
  view.addEventListener('scroll', sync, { capture: true, passive: true });

  return {
    get pending() { return !failed && !!source && (dirty || encoding || !!job || timer !== undefined); },
    draw(heightMap: HTMLCanvasElement, next: ResolvedOptions, complete: boolean) {
      if (!supported || destroyed) return;
      options = next;
      if (next.backdropBlur === 0 || next.opacity === 0) { clearCrystals(); return; }
      source = heightMap;
      dirty = true;
      finalRequested ||= complete;
      queueSnapshot();
    },
    atmosphere(next: ResolvedOptions, progress: number, elapsed: number, width: number, height: number, reducedMotion: boolean) {
      options = next;
      if (atmosphere.draw(next, progress, elapsed, width, height, reducedMotion)) sync();
    },
    clear, clearCrystals,
    destroy() {
      destroyed = true;
      clear();
      observer.disconnect(); layoutObserver.disconnect();
      view.removeEventListener('resize', sync);
      view.removeEventListener('scroll', sync, true);
      layer.remove(); atmosphere.destroy();
      if (originalPosition !== undefined && canvas.style.position === 'relative') canvas.style.position = originalPosition;
    },
  };
}
