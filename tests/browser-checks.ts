// ?package exercises the shipped ESM bundle with precompiled GPU functions.
const coreUrl = new URL(location.search.includes('package') ? '../dist/core/index.js' : '../src/core/index.ts', import.meta.url);
const { createSnowPatterns }: typeof import('../src/core/index.js') = await import(/* @vite-ignore */ coreUrl.href);

const canvas = document.querySelector<HTMLCanvasElement>('#test-canvas')!;
const list = document.querySelector('#results')!;
const status = document.querySelector('#status')!;
const ctx = canvas.getContext('2d')!;
const nativeRaf = window.requestAnimationFrame.bind(window);
let frames = 0;
let completions = 0;
let lastCompletion = 0;
window.requestAnimationFrame = callback => nativeRaf(now => { frames++; callback(now); });
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const assert = (condition: boolean, message: string) => {
  const item = document.createElement('li');
  item.textContent = `${condition ? 'PASS' : 'FAIL'} ${message}`;
  list.append(item);
  if (!condition) throw new Error(message);
};
async function settled() {
  for (let i = 0; i < 120; i++) {
    await delay(80);
    if (completions > lastCompletion) { lastCompletion = completions; return; }
  }
  throw new Error('Renderer did not become idle');
}
function checksum() {
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let sum = 0;
  for (let i = 3; i < image.length; i += 4) sum += image[i]!;
  return sum;
}
const ice = createSnowPatterns(canvas, { animate: false, thickness: 100, pixelRatio: 1, seed: 33, onComplete: () => completions++ });
try {
  await settled();
  const full = checksum();
  assert(full > 0, 'finished frame contains visible ice');
  const centre = ctx.getImageData(105, 105, canvas.width - 210, canvas.height - 210).data;
  assert(!centre.some((value, i) => i % 4 === 3 && value > 0), 'entire centre is transparent');
  const before = frames;
  await delay(160);
  assert(frames === before, 'no animation frames after growth completes');

  if (navigator.gpu && await navigator.gpu.requestAdapter()) {
    assert(canvas.dataset.renderer === 'webgpu', 'available WebGPU uses the TypeGPU material');
  }

  ice.update({ coverage: 'pane' });
  await settled();
  assert(ctx.getImageData(150, 150, 200, 100).data.some((value, i) => i % 4 === 3 && value > 0), 'pane mode deposits crystals inside the glass');
  ice.update({ coverage: 'border', renderer: 'canvas' });
  await settled();
  assert(canvas.dataset.renderer === 'canvas' && checksum() > 0, 'forced Canvas fallback draws polygon crystals');
  ice.update({ renderer: 'auto' });
  await settled();

  ice.replay();
  await settled();
  const replayed = checksum();
  // Canvas rasterisers can change antialiasing after a pixel readback.
  // Exact deterministic geometry is covered by the pure TypeScript test.
  assert(replayed > 0, 'static replay draws the frame again');
  ice.update({ sides: ['bottom'] });
  await settled();
  const top = ctx.getImageData(0, 0, canvas.width, canvas.height / 2).data;
  assert(!top.some((value, i) => i % 4 === 3 && value > 0), 'bottom-only leaves top half transparent');
  assert(checksum() > 0, 'selected bottom edge has ice');

  ice.update({ density: 0 });
  await settled();
  assert(checksum() === 0, 'density zero clears the frame');
  ice.update({ density: 1, sides: [] });
  await settled();
  assert(checksum() === 0, 'empty sides clears the frame');

  ice.update({ sides: ['top', 'left', 'bottom', 'right'], animate: true, duration: 1800, respectReducedMotion: false });
  ice.replay();
  await delay(650);
  ice.pause();
  const partial = checksum();
  assert(partial > 0, 'growth creates ice before completion');
  await delay(200);
  assert(checksum() === partial, 'pause keeps pixels unchanged');
  ice.play();
  await delay(350);
  assert(checksum() > partial, 'play resumes growth');
  ice.replay();
  await delay(70);
  assert(checksum() < partial, 'replay removes old growth');

  ice.update({ animate: false });
  await settled();
  const oldWidth = canvas.width;
  canvas.style.width = '360px';
  await settled();
  assert(canvas.width !== oldWidth && checksum() > 0, 'ResizeObserver rebuilds a resized surface');
  canvas.style.display = 'none';
  await delay(200);
  canvas.style.display = 'block';
  await settled();
  assert(checksum() > 0, 'hidden surface recovers after becoming visible');
  ice.destroy();
  ice.destroy();
  assert(canvas.width === 1 && canvas.height === 1, 'destroy releases the backing store and is idempotent');
  const after = frames;
  await delay(150);
  assert(frames === after, 'destroy leaves no animation loop');
  status.textContent = `PASS — ${list.children.length} browser checks`;
  status.setAttribute('data-result', 'pass');
} catch (error) {
  status.textContent = `FAIL — ${String(error)}`;
  status.setAttribute('data-result', 'fail');
  ice.destroy();
} finally {
  window.requestAnimationFrame = nativeRaf;
}
