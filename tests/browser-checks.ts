import { checkMaskLifecycle } from './mask-checks.js';
import { checkMaterial } from './material-checks.js';
import { createAtmosphere } from '../src/core/atmosphere.js';
import { readOverlay } from '../src/core/overlay.js';
import { resolveOptions } from '../src/core/options.js';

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
const ice = createSnowPatterns(canvas, { coverage: 'border', animate: false, thickness: 100, pixelRatio: 1, seed: 33, onComplete: () => completions++ });
try {
  await settled();
  const full = checksum();
  assert(full > 0, 'finished frame contains visible ice');
  const centre = ctx.getImageData(105, 105, canvas.width - 210, canvas.height - 210).data;
  assert(!centre.some((value, i) => i % 4 === 3 && value > 0), 'entire centre is transparent');
  const backdrop = canvas.previousElementSibling as HTMLElement;
  assert(backdrop?.hasAttribute('data-frost-backdrop') && !backdrop.hidden, 'background blur follows the crystal canvas');
  assert(getComputedStyle(backdrop).backdropFilter === 'blur(1.2px)', 'background blur defaults to 1.2 CSS pixels');
  assert(getComputedStyle(backdrop).pointerEvents === 'none', 'background blur does not intercept clicks');
  const maskImage = new Image();
  maskImage.src = backdrop.style.maskImage.slice(5, -2);
  await maskImage.decode();
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = maskImage.width;
  maskCanvas.height = maskImage.height;
  const maskContext = maskCanvas.getContext('2d')!;
  maskContext.drawImage(maskImage, 0, 0);
  const maskPixels = maskContext.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
  assert(maskPixels.some((value, i) => i % 4 === 3 && value > 0), 'blur mask contains grown crystals');
  assert(maskContext.getImageData(maskCanvas.width / 2, maskCanvas.height / 2, 1, 1).data[3] === 0, 'blur mask keeps the empty centre sharp');
  await delay(50); // The result rows above the canvas change its position in flow.
  const backdropRect = backdrop.getBoundingClientRect();
  const canvasRect = canvas.getBoundingClientRect();
  assert(Math.abs(backdropRect.left - canvasRect.left - canvas.clientLeft) < 1 && Math.abs(backdropRect.top - canvasRect.top - canvas.clientTop) < 1, 'blur follows canvas positioning after surrounding content changes');
  canvas.style.opacity = '0.5';
  canvas.style.maskImage = 'linear-gradient(black, transparent)';
  await delay(30);
  assert(backdrop.style.opacity === '0.5' && backdrop.style.maskImage.includes('linear-gradient'), 'CSS fade and melt mask apply to the blur layer too');
  canvas.style.opacity = '';
  canvas.style.maskImage = '';
  const before = frames;
  await delay(160);
  assert(frames === before, 'no animation frames after growth completes');

  ice.update({ backdropBlur: 0 });
  await settled();
  assert(backdrop.hidden, 'zero blur removes the background effect');
  ice.update({ backdropBlur: 3 });
  await settled();
  assert(!backdrop.hidden && getComputedStyle(backdrop).backdropFilter === 'blur(3px)', 'blur strength updates without a new instance');

  if (navigator.gpu && await navigator.gpu.requestAdapter()) {
    assert(canvas.dataset.renderer === 'webgpu', 'available WebGPU uses the TypeGPU material');
    const beforeLight = checksum();
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 590, clientY: 390 }));
    await delay(100);
    assert(checksum() !== beforeLight, 'view-dependent highlights change with the pointer');
    const afterLight = frames;
    await delay(160);
    assert(frames === afterLight, 'lighting rests after pointer movement stops');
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
  assert(backdrop.hidden, 'density zero also clears the blur mask');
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
  ice.update({ snow: true, fog: 0.7, animate: true, duration: 900, respectReducedMotion: false });
  ice.replay();
  await delay(240);
  const fog = document.querySelector<HTMLElement>('[data-frost-fog]')!;
  const snow = document.querySelector<HTMLCanvasElement>('[data-frost-snow]')!;
  assert(!!fog && !!snow, 'snow and whole-glass haze are opt-in decorative layers');
  const blur = Number(fog.style.backdropFilter.match(/blur\(([^p]+)/)?.[1]);
  assert(blur > 0 && blur < 3.5, 'whole-glass haze builds gradually with growth');
  const snowHash = () => {
    const data = snow.getContext('2d')!.getImageData(0, 0, snow.width, snow.height).data;
    let hash = 0;
    for (let i = 3; i < data.length; i += 4) hash = (Math.imul(hash, 33) + data[i]!) >>> 0;
    return hash;
  };
  ice.pause();
  const stoppedSnow = snowHash();
  const stoppedFog = fog.style.backdropFilter;
  await delay(200);
  assert(snowHash() === stoppedSnow && fog.style.backdropFilter === stoppedFog, 'pause freezes snow and haze');
  ice.play();
  await delay(160);
  assert(snowHash() !== stoppedSnow, 'snow resumes when the controller plays');
  await settled();
  assert(Math.abs(Number(fog.style.backdropFilter.match(/blur\(([^p]+)/)?.[1]) - 3.5) < 0.01, 'haze reaches its requested final strength');
  canvas.style.opacity = '0.4';
  canvas.style.maskImage = 'linear-gradient(black, transparent)';
  await delay(40);
  assert(fog.style.opacity === '0.4' && snow.style.opacity === '0.4' && fog.style.maskImage.includes('linear-gradient') && snow.style.maskImage.includes('linear-gradient'), 'snow and whole-glass haze follow the canvas melt and fade');
  canvas.style.opacity = '';
  canvas.style.maskImage = '';
  ice.update({ snow: false, fog: 0, animate: false });
  await settled();
  assert(!snow.isConnected && !fog.isConnected, 'turning weather off removes both layers');
  const weatherStopped = frames;
  await delay(160);
  assert(frames === weatherStopped, 'turning snow off restores idle rendering');
  ice.update({ snow: true, fog: 0.5 });
  await settled();
  ice.destroy();
  ice.destroy();
  assert(canvas.width === 1 && canvas.height === 1, 'destroy releases the backing store and is idempotent');
  assert(!backdrop.isConnected && canvas.style.position === '', 'destroy removes blur and restores canvas positioning');
  assert(!document.querySelector('[data-frost-snow], [data-frost-fog]'), 'destroy removes snow and whole-glass haze');
  const after = frames;
  await delay(150);
  assert(frames === after, 'destroy leaves no animation loop');
  const weather = createAtmosphere(canvas);
  const snowOptions = resolveOptions({ snow: true, fog: 0 });
  weather.draw(snowOptions, 0, 10, 360, 400, false);
  weather.sync(readOverlay(canvas), canvas);
  const fadeCanvas = document.querySelector<HTMLCanvasElement>('[data-frost-snow]')!;
  const snowAlpha = () => {
    const pixels = fadeCanvas.getContext('2d')!.getImageData(0, 0, fadeCanvas.width, fadeCanvas.height).data;
    let alpha = 0;
    for (let i = 3; i < pixels.length; i += 4) alpha += pixels[i]!;
    return alpha;
  };
  assert(snowAlpha() === 0, 'snow starts fully transparent');
  weather.draw(snowOptions, 0, 11.5, 360, 400, false);
  const halfSnow = snowAlpha();
  const heldSnow = fadeCanvas.toDataURL();
  weather.draw(snowOptions, 0, 11.51, 360, 400, false);
  assert(fadeCanvas.toDataURL() === heldSnow, 'snow skips raster work between 30 Hz frames');
  weather.draw(snowOptions, 0, 11.54, 360, 400, false);
  assert(fadeCanvas.toDataURL() !== heldSnow, 'snow advances on the next 30 Hz frame');
  weather.draw(snowOptions, 0, 13, 360, 400, false);
  assert(halfSnow > 0 && snowAlpha() > halfSnow * 1.5, 'snow fades in gradually over three seconds');
  weather.clear();
  weather.draw(snowOptions, 0, 50, 360, 400, false);
  weather.sync(readOverlay(canvas), canvas);
  assert(snowAlpha() === 0, 'replay restarts the snow fade');
  weather.draw(snowOptions, 0, 50, 360, 400, true);
  assert(snowAlpha() > 0, 'reduced motion shows static snow without an animated fade');
  const fogOptions = resolveOptions({ snow: true, fog: 0.65 });
  weather.draw(fogOptions, 1, 51, 360, 400, false);
  weather.sync(readOverlay(canvas), canvas);
  const stableFog = document.querySelector<HTMLElement>('[data-frost-fog]')!;
  const observer = new MutationObserver(() => {});
  observer.observe(stableFog, { attributes: true, attributeFilter: ['style'] });
  weather.draw(fogOptions, 1, 52, 360, 400, false);
  weather.draw(fogOptions, 1, 53, 360, 400, false);
  assert(observer.takeRecords().length === 0, 'finished haze keeps its styles untouched while snow continues');
  const fullFogColor = stableFog.style.backgroundColor;
  fogOptions.opacity = 0.5;
  weather.draw(fogOptions, 1, 54, 360, 400, false);
  assert(observer.takeRecords().length > 0 && stableFog.style.backgroundColor !== fullFogColor, 'changing opacity still refreshes the finished haze');
  observer.disconnect();
  weather.clear();
  weather.draw(fogOptions, 1, 55, 360, 400, false);
  weather.sync(readOverlay(canvas), canvas);
  assert(stableFog.isConnected && stableFog.style.backdropFilter.includes('3.25px'), 'cleared haze can be reactivated with its cached final style');
  weather.destroy();
  await checkMaskLifecycle(assert);
  await checkMaterial(assert);
  status.textContent = `PASS — ${list.children.length} browser checks`;
  status.setAttribute('data-result', 'pass');
} catch (error) {
  status.textContent = `FAIL — ${String(error)}`;
  status.setAttribute('data-result', 'fail');
  ice.destroy();
} finally {
  window.requestAnimationFrame = nativeRaf;
}
