import type { ResolvedOptions } from './options.js';

/** A masked sibling blurs the page while keeping the crystal canvas sharp. */
export function createFrostBackdrop(canvas: HTMLCanvasElement) {
  const doc = canvas.ownerDocument;
  const view = doc.defaultView!;
  const supported = view.CSS?.supports('backdrop-filter', 'blur(1px)')
    || view.CSS?.supports('-webkit-backdrop-filter', 'blur(1px)');
  const layer = doc.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.dataset.frostBackdrop = '';
  layer.hidden = true;
  const mask = doc.createElement('canvas');
  const ctx = mask.getContext('2d')!;
  let source: HTMLCanvasElement | undefined;
  let options: ResolvedOptions | undefined;
  let image = '';
  let timer: number | undefined;
  let lastSnapshot = -Infinity;
  let originalPosition: string | undefined;
  let destroyed = false;

  function sync() {
    if (destroyed || !image || !options) return;
    if (layer.parentNode !== canvas.parentNode) canvas.before(layer);
    const style = view.getComputedStyle(canvas);
    // Positioned siblings paint in DOM order without changing the canvas's layout.
    if (style.position === 'static') {
      originalPosition ??= canvas.style.position;
      canvas.style.position = 'relative';
    }
    const outerMask = style.maskImage !== 'none' ? style.maskImage : '';
    Object.assign(layer.style, {
      position: style.position === 'fixed' ? 'fixed' : 'absolute',
      left: `${canvas.offsetLeft + canvas.clientLeft}px`,
      top: `${canvas.offsetTop + canvas.clientTop}px`,
      width: style.width,
      height: style.height,
      boxSizing: style.boxSizing,
      pointerEvents: 'none',
      zIndex: style.zIndex,
      opacity: style.opacity,
      visibility: style.visibility,
      transform: style.transform,
      transformOrigin: style.transformOrigin,
      borderRadius: style.borderRadius,
      clipPath: style.clipPath,
      filter: style.filter,
      backdropFilter: `blur(${options.backdropBlur}px)`,
      webkitBackdropFilter: `blur(${options.backdropBlur}px)`,
      maskImage: outerMask ? `${image}, ${outerMask}` : image,
      maskSize: outerMask ? `100% 100%, ${style.maskSize}` : '100% 100%',
      maskPosition: outerMask ? `0 0, ${style.maskPosition}` : '0 0',
      maskRepeat: outerMask ? `no-repeat, ${style.maskRepeat}` : 'no-repeat',
      maskComposite: 'intersect',
      display: style.display === 'none' || canvas.hidden ? 'none' : 'block',
    });
    layer.hidden = false;
  }

  function snapshot() {
    timer = undefined;
    if (destroyed || !source || !options) return;
    // A small alpha mask avoids serializing the full-resolution material each frame.
    const scale = Math.min(1, 1024 / Math.max(source.width, source.height));
    mask.width = Math.max(1, Math.round(source.width * scale));
    mask.height = Math.max(1, Math.round(source.height * scale));
    ctx.globalAlpha = options.opacity;
    ctx.drawImage(source, 0, 0, mask.width, mask.height);
    image = `url("${mask.toDataURL()}")`;
    lastSnapshot = view.performance.now();
    sync();
  }

  function clear() {
    view.clearTimeout(timer);
    timer = undefined;
    source = undefined;
    image = '';
    layer.hidden = true;
    layer.style.display = 'none';
    layer.style.maskImage = '';
    mask.width = mask.height = 1;
    lastSnapshot = -Infinity;
  }

  const observer = new MutationObserver(sync);
  const layoutObserver = new ResizeObserver(sync);
  if (supported) {
    observer.observe(canvas, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    if (canvas.parentElement) layoutObserver.observe(canvas.parentElement);
    view.addEventListener('resize', sync, { passive: true });
    view.addEventListener('scroll', sync, { capture: true, passive: true });
  }

  return {
    draw(heightMap: HTMLCanvasElement, next: ResolvedOptions, complete: boolean) {
      if (!supported || destroyed) return;
      options = next;
      if (next.backdropBlur === 0 || next.opacity === 0) { clear(); return; }
      source = heightMap;
      const remaining = 120 - (view.performance.now() - lastSnapshot);
      if (complete || remaining <= 0) {
        view.clearTimeout(timer);
        snapshot();
      } else if (timer === undefined) timer = view.setTimeout(snapshot, remaining);
    },
    clear,
    destroy() {
      destroyed = true;
      clear();
      observer.disconnect();
      layoutObserver.disconnect();
      view.removeEventListener('resize', sync);
      view.removeEventListener('scroll', sync, true);
      layer.remove();
      if (originalPosition !== undefined && canvas.style.position === 'relative') {
        canvas.style.position = originalPosition;
      }
    },
  };
}
