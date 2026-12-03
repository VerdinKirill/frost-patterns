import { createFrostBackdrop } from '../src/core/backdrop.js';
import { resolveOptions } from '../src/core/options.js';

export async function checkMaskLifecycle(assert: (ok: boolean, message: string) => void) {
  const host = document.createElement('div');
  host.style.cssText = 'position:relative;width:200px;height:120px';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:200px;height:120px';
  host.append(canvas); document.body.append(host);
  const source = document.createElement('canvas'); source.width = 200; source.height = 120;
  const sourceCtx = source.getContext('2d')!;
  const options = resolveOptions({ backdropBlur: 1.2, opacity: 0.65 });
  const nativeEncode = HTMLCanvasElement.prototype.toBlob;
  const nativeCreate = URL.createObjectURL;
  const nativeRevoke = URL.revokeObjectURL;
  const urls = new Set<string>();
  const callbacks: (() => void)[] = [];
  const imageSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
  const decodedImages = new Set<HTMLImageElement>();
  let peakDecoded = 0;
  Object.defineProperty(HTMLImageElement.prototype, 'src', { ...imageSrc, set(this: HTMLImageElement, value: string) {
    if (String(value).startsWith('blob:')) decodedImages.add(this); else decodedImages.delete(this);
    peakDecoded = Math.max(peakDecoded, decodedImages.size);
    imageSrc.set!.call(this, value);
  } });
  let encodes = 0;
  let peakUrls = 0;
  const delay = (ms: number) => new Promise(ok => setTimeout(ok, ms));
  async function until(predicate: () => boolean) {
    for (let i = 0; i < 200; i++) { if (predicate()) return; await delay(5); }
    throw new Error('mask lifecycle timed out');
  }
  URL.createObjectURL = blob => { const url = nativeCreate(blob); urls.add(url); peakUrls = Math.max(peakUrls, urls.size); return url; };
  URL.revokeObjectURL = url => { urls.delete(url); nativeRevoke(url); };
  HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
    encodes++;
    nativeEncode.call(this, blob => { callbacks.push(() => callback(blob)); }, type, quality);
  };
  let backdrop = createFrostBackdrop(canvas);
  try {
    sourceCtx.fillStyle = 'rgba(20,140,200,0.3)'; sourceCtx.fillRect(0,0,60,90);
    backdrop.draw(source, options, false);
    // Several new frames arrive before the first encoding completes.
    sourceCtx.clearRect(0,0,200,120);
    const gradient = sourceCtx.createLinearGradient(0,0,180,0);
    gradient.addColorStop(0,'rgba(200,20,90,0)'); gradient.addColorStop(1,'rgba(10,210,35,0.9)');
    sourceCtx.fillStyle = gradient; sourceCtx.fillRect(0,0,180,100);
    backdrop.draw(source, options, false);
    backdrop.draw(source, options, true);
    assert(encodes === 1, 'mask coalesces changes while one encoding is in flight');
    await until(() => callbacks.length > 0);
    callbacks.shift()!();
    await until(() => encodes === 2 && callbacks.length > 0);
    callbacks.shift()!();
    await until(() => !backdrop.pending);
    assert(encodes === 2, 'latest complete mask is encoded without an unbounded queue');
    const layer = host.querySelector<HTMLElement>('[data-frost-backdrop]')!;
    assert(layer.style.maskImage.startsWith('url("blob:'), 'mask uses a short Blob URL');
    const image = new Image(); image.src = layer.style.maskImage.slice(5,-2); await image.decode();
    const reference = document.createElement('canvas'); reference.width = 200; reference.height = 120;
    const read = reference.getContext('2d')!;
    read.globalAlpha = options.opacity; read.drawImage(source,0,0);
    const alpha = read.getImageData(0,0,200,120).data;
    read.globalAlpha = 1; read.clearRect(0,0,200,120); read.drawImage(image,0,0);
    const actual = read.getImageData(0,0,200,120).data;
    assert(actual.every((value,i) => i % 4 !== 3 || value === alpha[i]), 'alpha-only PNG preserves every mask alpha value');
    assert(actual.every((value,i) => i % 4 === 3 || actual[i-i%4+3] === 0 || value === 255), 'mask drops unused RGB relief information');
    image.src = '';
    assert(decodedImages.size === 1 && peakDecoded <= 2, 'replaced decoded images release their source without waiting for GC');
    assert(urls.size === 1 && peakUrls <= 2, 'completed mask retains one URL and releases replaced images');
    backdrop.draw(source, options, true);
    await until(() => callbacks.length > 0);
    backdrop.clear();
    callbacks.shift()!();
    await delay(30);
    assert(urls.size === 0 && !backdrop.pending && layer.hidden, 'clear cancels an encoding and releases the active Blob URL');
    backdrop.draw(source, options, true);
    await until(() => callbacks.length > 0);
    const beforeRestart = encodes;
    backdrop.clear();
    backdrop.draw(source, options, true);
    assert(encodes === beforeRestart, 'restart waits for a cancelled native encoder instead of growing its queue');
    callbacks.shift()!();
    await until(() => callbacks.length > 0);
    callbacks.shift()!();
    await until(() => !backdrop.pending);
    assert(urls.size === 1 && decodedImages.size === 1, 'restart publishes only the latest mask');
    backdrop.draw(source, options, true);
    await until(() => callbacks.length > 0);
    callbacks.shift()!(); // Starts asynchronous decode; destroy before its microtask settles.
    backdrop.destroy();
    await delay(30);
    assert(decodedImages.size === 0, 'destroy releases all decoded mask images');
    assert(urls.size === 0 && !host.querySelector('[data-frost-backdrop]'), 'destroy during decode cannot publish a stale mask or retain a URL');
    backdrop = createFrostBackdrop(canvas);
    HTMLCanvasElement.prototype.toBlob = function (callback) { queueMicrotask(() => callback(null)); };
    backdrop.draw(source, options, true);
    await until(() => !backdrop.pending);
    assert(!host.querySelector('[data-frost-backdrop]'), 'encoding failure releases completion and leaves no unmasked blur');
  } finally {
    backdrop.destroy(); host.remove();
    HTMLCanvasElement.prototype.toBlob = nativeEncode;
    Object.defineProperty(HTMLImageElement.prototype, 'src', imageSrc);
    URL.createObjectURL = nativeCreate; URL.revokeObjectURL = nativeRevoke;
    for (const url of urls) nativeRevoke(url);
  }
}
