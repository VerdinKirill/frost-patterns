import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import { generateGeometry } from '../src/core/geometry.ts';
import { resolveOptions } from '../src/core/options.ts';
import { distribution } from './stats.mjs';

export async function benchmarkGeometry(samples = 9) {
  if (!global.gc) throw new Error('Run with node --expose-gc to measure retained geometry heap.');
  const cases = [
    [390, 844, 1.8], [1440, 900, 1.25], [1440, 900, 1.8], [1440, 900, 2],
    [1920, 1080, 1.8], [3840, 2160, 1.8],
  ];
  const results = [];
  for (const [width, height, density] of cases) {
    const options = resolveOptions({ coverage: 'pane', thickness: 220, density, lineWidth: 6.8, seed: 'aurum-window' });
    for (let i = 0; i < 2; i++) generateGeometry(width, height, options);
    const runs = [];
    for (let i = 0; i < samples; i++) {
      delete globalThis.__frostBenchmarkGeometry;
      // Unwind the previous call stack before GC: dead local slots can otherwise
      // retain the preceding sample and incorrectly cancel out its heap delta.
      await setImmediate();
      global.gc();
      const before = process.memoryUsage().heapUsed;
      const start = performance.now();
      globalThis.__frostBenchmarkGeometry = generateGeometry(width, height, options);
      const elapsedMs = performance.now() - start;
      global.gc();
      const retainedMB = (process.memoryUsage().heapUsed - before) / 1024 ** 2;
      runs.push({ elapsedMs, retainedMB, segments: globalThis.__frostBenchmarkGeometry.segments.length });
    }
    delete globalThis.__frostBenchmarkGeometry;
    await setImmediate();
    global.gc();
    const result = { width, height, density, seed: options.seed, runs, elapsedMs: distribution(runs.map(r => r.elapsedMs)), retainedMB: distribution(runs.map(r => r.retainedMB)), segments: runs[0].segments };
    console.log(`geometry ${width}x${height} density=${density}: ${result.elapsedMs.median.toFixed(1)} ms, ${result.segments} segments, ${result.retainedMB.median.toFixed(1)} MiB retained`);
    results.push(result);
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await benchmarkGeometry(), null, 2));
}
