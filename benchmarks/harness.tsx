import { createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { SnowPatterns, type SnowPatternsController, type SnowPatternsOptions } from '../dist/index.js';

interface Phase { name: string; start: number; intervals: number[]; callbacks: number[] }
let phase: Phase | null = null;
let lastProbe = 0;
let longTasks: PerformanceEntry[] = [];
const pending = new Set<number>();
const nativeRaf = window.requestAnimationFrame.bind(window);
const nativeCancel = window.cancelAnimationFrame.bind(window);
window.requestAnimationFrame = callback => {
  const id = nativeRaf(time => {
    pending.delete(id);
    const measured = phase;
    const start = performance.now();
    try { callback(time); }
    finally { measured?.callbacks.push(performance.now() - start); }
  });
  pending.add(id);
  return id;
};
window.cancelAnimationFrame = id => { pending.delete(id); nativeCancel(id); };
function probe(time: number) {
  if (phase && lastProbe) phase.intervals.push(time - lastProbe);
  lastProbe = time;
  nativeRaf(probe); // Probe cost is included in the baseline, not engine callback timing.
}
nativeRaf(probe);
const observer = PerformanceObserver.supportedEntryTypes.includes('longtask')
  ? new PerformanceObserver(list => { longTasks.push(...list.getEntries()); }) : null;
observer?.observe({ type: 'longtask', buffered: true });

function percentile(values: number[], fraction: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)]!;
}
let mountTiming: { start: number; firstCanvasWriteMs: number | null; gpuReadyMs: number | null } | null = null;
const originals = { fill: CanvasRenderingContext2D.prototype.fill, drawImage: CanvasRenderingContext2D.prototype.drawImage };
function restoreCanvasHooks() {
  for (const key of ['fill', 'drawImage'] as const) Object.defineProperty(CanvasRenderingContext2D.prototype, key, { value: originals[key] });
}
function installCanvasHooks() {
  for (const name of ['fill', 'drawImage'] as const) {
    const original = originals[name];
    Object.defineProperty(CanvasRenderingContext2D.prototype, name, {
      value: function(this: CanvasRenderingContext2D, ...args: unknown[]) {
        if (mountTiming && mountTiming.firstCanvasWriteMs === null && this.canvas.classList.contains('bench-frost')) {
          mountTiming.firstCanvasWriteMs = performance.now() - mountTiming.start;
          restoreCanvasHooks();
        }
        return Reflect.apply(original, this, args);
      },
    });
  }
}
const root = createRoot(document.querySelector('#overlay-root')!);
const controller = createRef<SnowPatternsController>();
const gpuObserver = new MutationObserver(() => {
  if (mountTiming && mountTiming.gpuReadyMs === null && document.querySelector('.bench-frost')?.getAttribute('data-renderer') === 'webgpu') {
    mountTiming.gpuReadyMs = performance.now() - mountTiming.start;
  }
});
gpuObserver.observe(document.querySelector('#overlay-root')!, { subtree: true, attributes: true, attributeFilter: ['data-renderer'] });

const bench = {
  begin(name: string) {
    observer?.takeRecords();
    longTasks = [];
    phase = { name, start: performance.now(), intervals: [], callbacks: [] };
  },
  finish() {
    if (!phase) throw new Error('No active benchmark phase');
    longTasks.push(...(observer?.takeRecords() ?? []));
    const measured = phase;
    phase = null;
    const elapsedMs = performance.now() - measured.start;
    const tasks = longTasks.filter(t => t.startTime >= measured.start);
    return {
      name: measured.name, elapsedMs,
      rafFps: measured.intervals.length ? measured.intervals.length * 1000 / measured.intervals.reduce((a, b) => a + b, 0) : 0,
      frameGapP50Ms: percentile(measured.intervals, 0.5), frameGapP95Ms: percentile(measured.intervals, 0.95),
      frameGapMaxMs: measured.intervals.length ? Math.max(...measured.intervals) : 0,
      frameGapsOver33ms: measured.intervals.filter(ms => ms > 33.4).length,
      engineCallbacks: measured.callbacks.length,
      engineCallbackTotalMs: measured.callbacks.reduce((a, b) => a + b, 0),
      engineCallbackP95Ms: percentile(measured.callbacks, 0.95),
      engineCallbackMaxMs: measured.callbacks.length ? Math.max(...measured.callbacks) : 0,
      longTasks: tasks.map(t => ({ startTime: t.startTime - measured.start, duration: t.duration })),
      blockingMs: tasks.reduce((sum, t) => sum + Math.max(0, t.duration - 50), 0),
    };
  },
  async mount(options: SnowPatternsOptions) {
    mountTiming = { start: performance.now(), firstCanvasWriteMs: null, gpuReadyMs: null };
    installCanvasHooks();
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Component onComplete timed out')), (options.duration ?? 0) + 60_000);
      flushSync(() => root.render(<SnowPatterns {...options} ref={controller} position="fixed" className="bench-frost" style={{ zIndex: 100 }} onComplete={() => { clearTimeout(timeout); resolve(); }} />));
    });
    const canvas = document.querySelector<HTMLCanvasElement>('.bench-frost')!;
    return { completionMs: performance.now() - mountTiming.start, ...mountTiming,
      actualRenderer: canvas.dataset.renderer, backingWidth: canvas.width, backingHeight: canvas.height };
  },
  pause() { controller.current?.pause(); },
  unmount() {
    flushSync(() => root.render(null));
    mountTiming = null;
    restoreCanvasHooks();
  },
  async melt(duration: number) {
    controller.current?.pause();
    const canvas = document.querySelector<HTMLCanvasElement>('.bench-frost')!;
    const radius = Math.hypot(innerWidth, innerHeight) + 240;
    const start = performance.now();
    await new Promise<void>(resolve => {
      function frame(now: number) {
        const t = Math.min(1, (now - start) / duration);
        const eased = t * t * (3 - 2 * t);
        const edge = radius * eased;
        canvas.style.opacity = String(1 - eased);
        canvas.style.filter = `blur(${eased * 4.5}px)`;
        canvas.style.maskImage = `radial-gradient(circle at 30% 40%, transparent ${Math.max(0, edge - 240)}px, #000 ${edge}px)`;
        if (t < 1) nativeRaf(frame);
        else resolve();
      }
      nativeRaf(frame);
    });
  },
  diagnostics() {
    return { pendingEngineFrames: pending.size, overlayNodes: document.querySelectorAll('.bench-frost,[data-frost-backdrop],[data-frost-fog],[data-frost-snow]').length, visibility: document.visibilityState };
  },
  async environment() {
    const adapter = await navigator.gpu?.requestAdapter();
    const info = adapter?.info;
    return { userAgent: navigator.userAgent, hardwareConcurrency: navigator.hardwareConcurrency,
      devicePixelRatio, webgpu: !!adapter,
      adapter: info ? { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description } : null,
      longTasksSupported: !!observer };
  },
};
Object.assign(window, { bench });
