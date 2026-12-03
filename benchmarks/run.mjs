import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir, cpus, totalmem, platform, release, arch } from 'node:os';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import http from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { benchmarkGeometry } from './geometry.mjs';
import { writeReport } from './report.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { values } = parseArgs({ options: {
  quick: { type: 'boolean', default: false }, samples: { type: 'string' }, output: { type: 'string' },
  channel: { type: 'string' }, 'cpu-throttle': { type: 'string', default: '1' },
} });
const samples = values.samples === undefined ? values.quick ? 1 : 3 : Number(values.samples);
const throttle = Number(values['cpu-throttle']);
if (!Number.isInteger(samples) || samples < 1 || samples > 20 || !Number.isFinite(throttle) || throttle < 1) throw new Error('Invalid samples or cpu-throttle');
const output = resolve(values.output ?? join(root, 'benchmark-results', new Date().toISOString().replaceAll(':', '-')));
await mkdir(output, { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), 'frost-bench-'));
const config = { quick: values.quick, samples, geometrySamples: values.quick ? 3 : 9,
  growthMs: values.quick ? 3000 : 20_000, steadyMs: values.quick ? 800 : 2000,
  baselineMs: values.quick ? 300 : 500, idleMs: values.quick ? 250 : 500, cpuThrottle: throttle,
  channel: values.channel ?? process.env.PLAYWRIGHT_CHANNEL ?? null };
let commit;
try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
catch { commit = (await readFile(join(root, 'base-head.txt'), 'utf8').catch(() => '')).trim() || null; }
const bundle = await readFile(join(root, 'dist/index.js'));
const data = { bundle: { bytes: bundle.length, gzipBytes: gzipSync(bundle).length, sha256: createHash('sha256').update(bundle).digest('hex') }, startedAt: new Date().toISOString(), commit, config,
  host: { os: `${platform()} ${release()} ${arch()}`, node: process.version, cpu: cpus()[0]?.model, logicalCpus: cpus().length, ramGiB: totalmem() / 1024 ** 3 },
  geometry: await benchmarkGeometry(config.geometrySamples), browser: null, cases: [], errors: [] };
const save = async () => { await writeFile(join(output, 'results.json'), JSON.stringify(data, null, 2)); await writeReport(data, output); };
await save();
await build({ absWorkingDir: root, entryPoints: ['benchmarks/harness.tsx'], outfile: join(scratch, 'harness.js'), bundle: true, minify: true,
  jsx: 'automatic', format: 'esm', target: 'es2022', define: { 'process.env.NODE_ENV': '"production"' } });
const cards = Array.from({ length: 180 }, (_, i) => `<div><small>Показатель ${i + 1}</small><strong>${(i * 7919 % 100000).toLocaleString('ru-RU')}</strong><span>───────────────</span></div>`).join('');
const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;overflow:hidden;background:#151c26;color:#c5d0df;font:14px system-ui}main{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;padding:24px}main div{background:#202a38;border:1px solid #354258;border-radius:8px;padding:12px;min-width:0}small,strong,span{display:block;white-space:nowrap;overflow:hidden}strong{font-size:24px;line-height:1.6}span{color:#6388af}@media(max-width:600px){main{grid-template-columns:repeat(2,1fr);padding:10px}}</style><main>${cards}</main><div id="overlay-root"></div><script type="module" src="/harness.js"></script>`;
const server = http.createServer(async (req, res) => {
  if (req.url === '/' || req.url === '/index.html') { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(html); }
  else if (req.url === '/harness.js') { res.setHeader('content-type', 'text/javascript'); res.end(await readFile(join(scratch, 'harness.js'))); }
  else res.writeHead(404).end();
});
await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
let browserCdp;
const profile = { coverage: 'pane', thickness: 220, density: 1.8, lineWidth: 6.8, glass: 0.95,
  backdropBlur: 1.2, snow: true, fog: 0.65, color: '#b8dafa', seed: 'aurum-window', pixelRatio: 1.5, respectReducedMotion: true };
const sizes = [{ name: 'mobile-viewport', width: 390, height: 844, dpr: 2 }, { name: 'desktop', width: 1440, height: 900, dpr: 1.5 },
  ...values.quick ? [] : [{ name: '4k', width: 3840, height: 2160, dpr: 1 }]];
const cases = sizes.flatMap(size => ['canvas', 'auto'].map(renderer => ({ id: `static-${size.name}-${renderer}`, mode: 'static', size, renderer, options: profile })));
if (!values.quick) {
  for (const [name, patch] of [['frost-only', { snow: false, fog: 0 }], ['frost-no-blur', { snow: false, fog: 0, backdropBlur: 0 }]]) {
    cases.push({ id: `static-desktop-auto-${name}`, mode: 'static', size: sizes[1], renderer: 'auto', options: { ...profile, ...patch } });
  }
}
for (const renderer of ['canvas', 'auto']) cases.push({ id: `growth-desktop-${renderer}`, mode: 'growth', size: sizes[1], renderer, options: profile });

async function metrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(metrics.map(m => [m.name, m.value]));
}
function mainThread(before, after) {
  const seconds = after.Timestamp - before.Timestamp;
  return { mainThreadBusyPct: seconds > 0 ? (after.TaskDuration - before.TaskDuration) / seconds * 100 : null,
    scriptMs: (after.ScriptDuration - before.ScriptDuration) * 1000,
    layoutMs: (after.LayoutDuration - before.LayoutDuration) * 1000,
    styleMs: (after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000 };
}
async function processSnapshot() {
  const { processInfo } = await browserCdp.send('SystemInfo.getProcessInfo');
  return { time: performance.now(), processes: processInfo.filter(p => p.type === 'renderer' || p.type === 'GPU') };
}
function processCpu(before, after, type) {
  const previous = before.processes.filter(p => p.type === type);
  const current = after.processes.filter(p => p.type === type);
  if (!current.length || previous.length !== current.length || current.some(p => !previous.some(old => old.id === p.id))) return null;
  return current.reduce((sum, p) => sum + p.cpuTime - previous.find(old => old.id === p.id).cpuTime, 0) / ((after.time - before.time) / 1000) * 100;
}
async function rendererRss(snapshot) {
  const ids = snapshot.processes.filter(p => p.type === 'renderer').map(p => p.id);
  if (!ids.length || !['darwin', 'linux'].includes(platform())) return null;
  try {
    const { stdout } = await execFileAsync('ps', ['-o', 'rss=', '-p', ids.join(',')]);
    return stdout.trim().split(/\s+/).reduce((sum, value) => sum + Number(value), 0) / 1024;
  } catch { return null; }
}
async function phase(page, cdp, name, action) {
  const processesBefore = await processSnapshot();
  const before = await metrics(cdp);
  await page.evaluate(name => window.bench.begin(name), name);
  const value = await action();
  const timing = await page.evaluate(() => window.bench.finish());
  const after = await metrics(cdp);
  const processesAfter = await processSnapshot();
  return { ...timing, ...mainThread(before, after),
    rendererCpuPct: processCpu(processesBefore, processesAfter, 'renderer'),
    gpuProcessCpuPct: processCpu(processesBefore, processesAfter, 'GPU'),
    rendererRssMB: await rendererRss(processesAfter), value };
}
async function runCase(test, sample) {
  const page = await browser.newPage({ viewport: { width: test.size.width, height: test.size.height }, deviceScaleFactor: test.size.dpr });
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  try {
    await page.goto(origin);
    await page.waitForFunction(() => !!window.bench);
    await page.bringToFront();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    if (throttle !== 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
    if (!data.browser) data.browser = { version: browser.version(), ...await page.evaluate(() => window.bench.environment()) };
    await cdp.send('HeapProfiler.collectGarbage');
    const baseline = await phase(page, cdp, 'baseline', () => page.waitForTimeout(config.baselineMs));
    const before = await metrics(cdp);
    const options = { ...test.options, renderer: test.renderer, animate: test.mode === 'growth', duration: test.mode === 'growth' ? config.growthMs : 0 };
    const render = await phase(page, cdp, test.mode, () => page.evaluate(options => window.bench.mount(options), options));
    if (test.mode === 'static' && options.snow) await page.waitForTimeout(values.quick ? 100 : 3200);
    await cdp.send('HeapProfiler.collectGarbage');
    const retained = await metrics(cdp);
    const steady = await phase(page, cdp, 'steady', () => page.waitForTimeout(config.steadyMs));
    const melt = test.mode === 'growth' ? await phase(page, cdp, 'melt', () => page.evaluate(() => window.bench.melt(2600))) : null;
    await page.evaluate(() => window.bench.unmount());
    await cdp.send('HeapProfiler.collectGarbage');
    const cleanup = await phase(page, cdp, 'after-unmount', () => page.waitForTimeout(config.idleMs));
    const after = await metrics(cdp);
    const diagnostics = await page.evaluate(() => window.bench.diagnostics());
    const result = { id: test.id, mode: test.mode, sample, viewport: test.size, options, baseline, render, steady, melt, cleanup, diagnostics,
      retainedJsHeapMB: (retained.JSHeapUsedSize - before.JSHeapUsedSize) / 1024 ** 2,
      afterCleanupJsHeapDeltaMB: (after.JSHeapUsedSize - before.JSHeapUsedSize) / 1024 ** 2,
      afterCleanupListenerDelta: after.JSEventListeners - before.JSEventListeners, pageErrors };
    if (pageErrors.length || diagnostics.pendingEngineFrames || diagnostics.overlayNodes || cleanup.engineCallbacks || diagnostics.visibility !== 'visible') {
      data.errors.push({ id: test.id, sample, reason: 'cleanup, visibility or browser error', diagnostics, pageErrors });
    }
    return result;
  } finally { await page.close(); }
}

try {
  browser = await chromium.launch({ headless: true, ...config.channel ? { channel: config.channel } : {} });
  browserCdp = await browser.newBrowserCDPSession();
  console.log(`Browser ${browser.version()}; ${cases.length} profiles x ${samples} samples. Output: ${output}`);
  // Warm the graphics driver for each renderer; first-mount JS remains cold in each measured page.
  for (const renderer of ['canvas', 'auto']) await runCase({ id: 'warmup', mode: 'static', size: { width: 640, height: 360, dpr: 1 }, renderer, options: { ...profile, snow: false, fog: 0 } }, 0);
  for (let sample = 1; sample <= samples; sample++) {
    const ordered = sample % 2 ? cases : [...cases].reverse();
    for (const test of ordered) {
      const start = Date.now();
      try {
        const result = await runCase(test, sample);
        data.cases.push(result);
        console.log(`[${sample}/${samples}] ${test.id} -> ${result.render.value.actualRenderer}: complete=${result.render.value.completionMs.toFixed(0)}ms, steady=${result.steady.rafFps.toFixed(1)} rAF FPS, main=${result.steady.mainThreadBusyPct.toFixed(1)}%, ${(Date.now() - start) / 1000}s`);
      } catch (error) {
        data.errors.push({ id: test.id, sample, reason: String(error) });
        console.log(`FAILED ${test.id}: ${error}`);
      }
      await save(); // Partial results survive interruption.
    }
  }
  data.finishedAt = new Date().toISOString();
  await save();
  console.log(`Report: ${join(output, 'report.md')}`);
  if (data.errors.length) process.exitCode = 1;
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  await rm(scratch, { recursive: true, force: true });
}
