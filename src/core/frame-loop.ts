interface FrameHost {
  performance: Pick<Performance, 'now'>;
  requestAnimationFrame(callback: FrameRequestCallback): number;
  cancelAnimationFrame(id: number): void;
  setTimeout(callback: () => void, delay: number): number;
  clearTimeout(id: number | undefined): void;
}

/** Coalesce requests and align visual work with rAF at the requested cadence. */
export function createFrameLoop(host: FrameHost, visible: () => boolean, interval: () => number, render: FrameRequestCallback) {
  let frame = 0;
  let timer: number | undefined;
  let lastFrame = -Infinity;

  function requestFrame() {
    if (visible()) frame = host.requestAnimationFrame(run);
  }

  function request() {
    if (frame || timer !== undefined || !visible()) return;
    // Wake shortly before the deadline; the rAF guard handles faster displays.
    const delay = Math.max(0, lastFrame + interval() - host.performance.now() - 8);
    if (delay > 0) timer = host.setTimeout(() => { timer = undefined; requestFrame(); }, delay);
    else requestFrame();
  }

  function run(now: number) {
    frame = 0;
    if (!visible()) return;
    if (now - lastFrame < interval() - 0.25) { request(); return; }
    lastFrame = now;
    render(now);
  }

  return {
    request,
    cancel() {
      host.cancelAnimationFrame(frame);
      host.clearTimeout(timer);
      frame = 0;
      timer = undefined;
      lastFrame = -Infinity;
    },
  };
}
