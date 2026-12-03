import { createIceMaterial } from '../src/core/ice-material.js';
import { resolveOptions } from '../src/core/options.js';

/** Synthetic relief isolates empty glass and cast shadows from procedural geometry. */
export async function checkMaterial(assert: (ok: boolean, message: string) => void) {
  if (!navigator.gpu || !await navigator.gpu.requestAdapter()) return;
  const output = document.createElement('canvas');
  const heightMap = document.createElement('canvas');
  output.width = heightMap.width = output.height = heightMap.height = 64;
  const ctx = output.getContext('2d', { willReadFrequently: true })!;
  const relief = heightMap.getContext('2d')!;
  relief.fillStyle = '#c080c0';
  relief.fillRect(20, 0, 8, 64);
  let lost = false;
  const material = await createIceMaterial(ctx, () => { lost = true; });
  assert(material !== null, 'material initializes for the shadow pixel checks');
  if (!material) return;
  const nativeRead = CanvasRenderingContext2D.prototype.getImageData;
  let colorReads = 0;
  CanvasRenderingContext2D.prototype.getImageData = function (...args: Parameters<typeof nativeRead>) {
    if (this.canvas.width === 1 && this.canvas.height === 1) colorReads++;
    return nativeRead.apply(this, args);
  };
  try {
    const options = resolveOptions({ color: '#b8dafa', opacity: 0.9 });
    const light = { x: 0, y: 0, time: 0 };
    const pixels = () => ctx.getImageData(0, 0, 64, 64).data;
    const pixel = (x: number) => Array.from(ctx.getImageData(x, 32, 1, 1).data);
    material.draw(heightMap, options, 1, light, true);
    const shadow = pixel(29);
    assert(pixel(45).every(value => value === 0), 'empty glass stays fully transparent');
    assert(Math.abs(shadow[3]! - 30) <= 1 && shadow[2]! > shadow[1]! && shadow[1]! > shadow[0]!, 'transparent glass beside ice retains its blue cast shadow');
    const original = pixels();
    material.draw(heightMap, options, 1, { x: 0.8, y: -0.5, time: 3 }, false);
    assert(pixels().some((value, i) => value !== original[i]), 'occupied ice retains view-dependent lighting');
    assert(pixel(29).every((value, i) => value === shadow[i]), 'cast shadows are unchanged by the lighting shortcut');
    assert(colorReads === 1, 'a fixed tint is parsed once across lighting updates');

    options.color = 'red';
    material.draw(heightMap, options, 1, light, false);
    const red = pixels();
    material.draw(heightMap, options, 1, light, false);
    options.color = '#ff0000';
    material.draw(heightMap, options, 1, light, false);
    assert(colorReads === 2 && pixels().every((value, i) => value === red[i]), 'named and equivalent hex colours reuse the resolved tint');
    options.color = 'rgba(0, 0, 255, 0.5)';
    material.draw(heightMap, options, 1, light, false);
    const blue = pixels();
    material.draw(heightMap, options, 1, light, false);
    assert(colorReads === 3 && blue.some((value, i) => value !== red[i]), 'changing a CSS colour refreshes the tint without repeated readbacks');
    options.opacity = 0;
    material.draw(heightMap, options, 1, light, false);
    assert(pixels().every(value => value === 0), 'zero opacity hides both ice and its shadows');
    assert(!lost, 'material checks finish without GPU errors');
  } finally {
    CanvasRenderingContext2D.prototype.getImageData = nativeRead;
    material.destroy();
  }
}
