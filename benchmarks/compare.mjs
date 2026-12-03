import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify, parseArgs } from 'node:util';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpus, platform, release, arch } from 'node:os';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { createFixture, winter } from './browser-fixture.mjs';
import { median } from './stats.mjs';
const exec = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { baseline: { type: 'string' }, channel: { type: 'string' },
  output: { type: 'string' }, samples: { type: 'string', default: '5' }, subject: { type: 'string', default: 'snow' }, renderers: { type: 'string', default: 'both' } } });
const subject = values.subject;
if (!['snow', 'mask'].includes(subject)) throw new Error('subject must be snow or mask');
if (!values.baseline) throw new Error('--baseline requires a built checkout of the original implementation');
const samples = Number(values.samples);
if (!Number.isInteger(samples) || samples < 1 || samples > 20) throw new Error('Invalid sample count');
const output = resolve(values.output ?? `${root}/benchmark-results/${subject}-${new Date().toISOString().replaceAll(':', '-')}`);
await mkdir(output, { recursive: true });
const roots = { baseline: resolve(values.baseline), [subject]: root };
if (!['both','auto','canvas'].includes(values.renderers)) throw new Error('Invalid renderers');
const kindsForSubject = subject === 'snow' ? ['snow-only', 'winter-growth'] : (values.renderers === 'both' ? ['growth-auto','growth-canvas'] : [`growth-${values.renderers}`]);
const hashes = {};
for (const [name, directory] of Object.entries(roots)) {
  hashes[name] = createHash('sha256').update(await readFile(`${directory}/dist/index.js`)).digest('hex');
  for (const file of (subject === 'snow' ? ['renderer.ts', 'backdrop.ts'] : []).concat(['ice-material.ts', 'geometry.ts', 'colonies.ts', 'crystal.ts', 'options.ts', 'random.ts'])) {
    if (!Buffer.from(await readFile(`${roots.baseline}/src/core/${file}`)).equals(await readFile(`${directory}/src/core/${file}`))) throw new Error(`Unexpected change outside the ${subject} comparison: ${file}`);
  }
}
const fixture = await createFixture(roots);
const data = { startedAt: new Date().toISOString(), host: { cpu: cpus()[0]?.model, os: `${platform()} ${release()} ${arch()}` },
  config: { samples, viewport: { width: 1440, height: 900 }, dpr: 1.5, growthMs: 20000, steadyMs: 5000, postGrowthGC: true, subject }, hashes, cases: [], errors: [] };
let browser, browserCdp;
async function snapshot(cdp) {
  const { processInfo } = await browserCdp.send('SystemInfo.getProcessInfo');
  const processes = processInfo.filter(p => p.type === 'renderer' || p.type === 'GPU');
  const time = performance.now();
  const { metrics } = await cdp.send('Performance.getMetrics');
  return { time, processes, metrics: Object.fromEntries(metrics.map(m => [m.name, m.value])) };
}
function cpu(a, b, type) {
  const old = a.processes.filter(p => p.type === type), current = b.processes.filter(p => p.type === type);
  if (!old.length || old.length !== current.length || current.some(p => !old.some(q => q.id === p.id))) return null;
  return current.reduce((sum, p) => sum + p.cpuTime - old.find(q => q.id === p.id).cpuTime, 0) * 100000 / (b.time - a.time);
}
async function phase(page, cdp, name, action) {
  const a = await snapshot(cdp);
  await page.evaluate(name => window.bench.begin(name), name);
  const value = await action();
  const timing = await page.evaluate(() => window.bench.finish());
  const b = await snapshot(cdp);
  let rendererRssMB = null, rendererProcesses = [];
  try {
    const ids = b.processes.filter(p => p.type === 'renderer').map(p => p.id);
    const { stdout } = await exec('ps', ['-o', 'pid=,rss=', '-p', ids.join(',')]);
    rendererProcesses = stdout.trim().split('\n').map(line => { const [pid, kb] = line.trim().split(/\s+/).map(Number); return { pid, rssMB: kb / 1024 }; });
    rendererRssMB = rendererProcesses.reduce((sum, p) => sum + p.rssMB, 0);
  } catch {}
  return { ...timing, value, jsHeapMB: b.metrics.JSHeapUsedSize / 1024 ** 2, rendererCpuPct: cpu(a, b, 'renderer'), gpuProcessCpuPct: cpu(a, b, 'GPU'), rendererRssMB, rendererProcesses,
    mainThreadBusyPct: (b.metrics.TaskDuration - a.metrics.TaskDuration) / (b.metrics.Timestamp - a.metrics.Timestamp) * 100 };
}
async function run(variant, kind, sample, warmup = false) {
  const page = await browser.newPage({ viewport: data.config.viewport, deviceScaleFactor: 1.5 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(`${fixture.origin}/${variant}`);
    await page.waitForFunction(() => !!window.bench);
    await page.bringToFront();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const baseline = await phase(page, cdp, 'baseline', () => page.waitForTimeout(warmup ? 100 : 500));
    const options = kind === 'snow-only' ? { ...winter, density: 0, fog: 0, backdropBlur: 0, animate: false, duration: 0 }
      : warmup ? { ...winter, density: 0, snow: false, fog: 0, animate: false, duration: 0 } : { ...winter, renderer: kind === 'growth-canvas' ? 'canvas' : 'auto' };
    await cdp.send('HeapProfiler.collectGarbage');
    const render = await phase(page, cdp, kind, () => page.evaluate(options => window.bench.mount(options), options));
    if (kind === 'snow-only') await page.waitForTimeout(3200);
    await cdp.send('HeapProfiler.collectGarbage');
    const steady = await phase(page, cdp, 'steady', () => page.waitForTimeout(warmup ? 100 : data.config.steadyMs));
    await page.evaluate(() => window.bench.unmount());
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(200);
    const diagnostics = await page.evaluate(() => window.bench.diagnostics());
    if (errors.length || diagnostics.overlayNodes || diagnostics.pendingEngineFrames || diagnostics.visibility !== 'visible') throw new Error(JSON.stringify({ errors, diagnostics }));
    return { variant, kind, sample, options, baseline, render, steady, diagnostics };
  } finally { await page.close(); }
}
async function save() {
  await writeFile(`${output}/results.json`, JSON.stringify(data, null, 2));
  const lines = [`# Сравнение оптимизации: ${subject}`, '',
    `${data.host.cpu}; Chrome ${data.browser ?? '…'}; production React; 1440×900/DPR 1.5. По ${samples} повторов, одинаковый фон/seed/плотность. Варианты чередуются внутри одного браузерного запуска, каждая страница новая.`, '',
    subject === 'snow' ? 'GPU-путь и геометрия совпадают; сравнивается только снег.' : 'Сравнивается маска размытия и синхронизация CSS. Геометрия, освещение, снег, сила размытия и DPR сохранены. Оба backend растут 20 с; steady измеряется 5 с.', '',
    'Renderer CPU — CPU time / wall time, 100% = один логический CPU; среднее, не пик. RSS — сумма ps RSS renderer-процессов в конце фазы, не private/peak. Main — CDP TaskDuration; GPU process CPU не означает загрузку GPU. Перед steady в обоих вариантах выполняется принудительный GC; во время роста GC не навязывается. Это не замер температуры/энергии.', '',
    '| Сценарий | Вариант | n | CPU роста, % | CPU steady, % | Main steady, % | RSS steady, MiB | rAF роста, callbacks/с |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |'];
  const f = x => Number.isFinite(x) ? x.toFixed(2) : '—';
  for (const kind of kindsForSubject) for (const variant of ['baseline', subject]) {
    const rows = data.cases.filter(r => r.kind === kind && r.variant === variant);
    const m = (phase, field) => median(rows.map(r => r[phase][field]));
    lines.push(`| ${kind} | ${variant} | ${rows.length} | ${kind === 'snow-only' ? '—' : f(m('render','rendererCpuPct'))} | ${f(m('steady','rendererCpuPct'))} | ${f(m('steady','mainThreadBusyPct'))} | ${f(m('steady','rendererRssMB'))} | ${kind === 'snow-only' ? '—' : f(m('render','rafFps'))} |`);
  }
  lines.push('', `Ошибок: ${data.errors.length}. Выполнено ${data.cases.length}/${samples * 4} измерений.`, '',
    'GPU→Canvas 2D вывод сохранён. rAF — частота браузерных callbacks, не измерение частоты физического показа кадров. RSS чувствителен к кэшам браузера и не измеряет пик памяти.', '',
    `Начало ${data.startedAt}; окончание ${data.finishedAt ?? 'выполняется'}.`, '', 'Хэши сборок:', '```json', JSON.stringify(hashes,null,2), '```');
  await writeFile(`${output}/report.md`, lines.join('\n'));
}
try {
  browser = await chromium.launch({ headless: true, ...values.channel ? { channel: values.channel } : {} });
  browserCdp = await browser.newBrowserCDPSession();
  data.browser = browser.version();
  data.environment = await (async () => { const p = await browser.newPage(); try { await p.goto(`${fixture.origin}/${subject}`); return await p.evaluate(() => window.bench.environment()); } finally { await p.close(); } })();
  for (const variant of Object.keys(roots)) await run(variant, 'warmup', 0, true);
  await save();
  for (let sample = 1; sample <= samples; sample++) {
    const kinds = sample % 2 ? kindsForSubject : [...kindsForSubject].reverse();
    for (let k = 0; k < kinds.length; k++) for (const variant of (sample + k) % 2 ? ['baseline', subject] : [subject, 'baseline']) {
      try {
        const row = await run(variant, kinds[k], sample);
        data.cases.push(row);
        console.log(`[${sample}/${samples}] ${kinds[k]} ${variant}: growth CPU=${row.render.rendererCpuPct?.toFixed(2)}%, steady CPU=${row.steady.rendererCpuPct?.toFixed(2)}%, RSS=${row.steady.rendererRssMB?.toFixed(0)} MiB`);
      } catch (error) { data.errors.push({ sample, variant, kind: kinds[k], reason: String(error) }); console.log('FAILED',String(error)); }
      await save();
    }
  }
  data.finishedAt = new Date().toISOString(); await save();
  if (data.errors.length) process.exitCode = 1;
  console.log(`${output}/report.md`);
} finally { await browser?.close(); await fixture.close(); }
