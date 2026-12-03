import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import { createRequire } from 'node:module';

const { SnowPatterns } = await import('../dist/index.js');
assert.match(renderToString(createElement(SnowPatterns)), /aria-hidden="true"/);
assert.equal(typeof createRequire(import.meta.url)('../dist/core/index.cjs').createSnowPatterns, 'function');
assert.equal(typeof createRequire(import.meta.url)('../dist/index.cjs').SnowPatterns, 'object');
console.log('PASS ESM, CommonJS, SSR imports');

await mkdir('test-results', { recursive: true });
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5178', '--strictPort'], { stdio: 'pipe' });
let serverOutput = '';
server.stderr.on('data', data => { serverOutput += data; });
server.stdout.on('data', data => { serverOutput += data; });
let browser;
try {
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch('http://127.0.0.1:5178')).ok) break; } catch {}
    if (server.exitCode !== null) throw new Error(serverOutput);
    if (attempt === 99) throw new Error('Demo did not start: ' + serverOutput);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5178/tests/browser.html?package');
  await page.waitForFunction(() => document.getElementById('status')?.hasAttribute('data-result'), { timeout: 30000 });
  const result = await page.locator('#status').textContent();
  assert.equal(await page.locator('#status').getAttribute('data-result'), 'pass', await page.locator('#results').textContent());
  console.log(result);

  // Compare actual composited pixels with only the masked background blur visible.
  await page.evaluate(async () => {
    document.body.style.cssText = 'margin:0;padding:0;background:repeating-linear-gradient(90deg,#000 0 2px,#fff 2px 4px)';
    document.body.innerHTML = '<div style="position:relative;width:700px;height:500px"><canvas id="blur-canvas" style="position:absolute;left:40px;top:40px;width:600px;height:400px;pointer-events:none"></canvas></div>';
    const { createSnowPatterns } = await import('/dist/core/index.js');
    window.blurTestIce = createSnowPatterns(document.querySelector('#blur-canvas'), {
      coverage: 'border', animate: false, renderer: 'canvas', thickness: 120, pixelRatio: 1, seed: 33,
      onComplete: () => { document.querySelector('#blur-canvas').dataset.ready = 'true'; },
    });
  });
  await page.waitForFunction(() => document.querySelector('#blur-canvas')?.dataset.ready === 'true');
  await page.evaluate(() => {
    const canvas = document.querySelector('#blur-canvas');
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  });
  const blurred = await page.screenshot({ clip: { x: 0, y: 0, width: 700, height: 500 }, path: 'test-results/backdrop-blur.png' });
  await page.evaluate(() => {
    const backdrop = document.querySelector('[data-frost-backdrop]');
    backdrop.style.backdropFilter = 'none';
    backdrop.style.setProperty('-webkit-backdrop-filter', 'none');
  });
  const sharp = await page.screenshot({ clip: { x: 0, y: 0, width: 700, height: 500 } });
  const difference = await page.evaluate(async ({ blurred, sharp }) => {
    async function pixels(encoded) {
      const image = new Image();
      image.src = `data:image/png;base64,${encoded}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height).data;
    }
    const a = await pixels(blurred);
    const b = await pixels(sharp);
    let changed = 0;
    let centreChanged = 0;
    let outsideChanged = 0;
    for (let y = 0; y < 500; y++) for (let x = 0; x < 700; x++) {
      const i = (y * 700 + x) * 4;
      if (Math.abs(a[i] - b[i]) < 8) continue;
      changed++;
      if (x > 180 && x < 500 && y > 180 && y < 300) centreChanged++;
      if (x < 40 || x >= 640 || y < 40 || y >= 440) outsideChanged++;
    }
    return { changed, centreChanged, outsideChanged };
  }, { blurred: blurred.toString('base64'), sharp: sharp.toString('base64') });
  assert.ok(difference.changed > 1000, JSON.stringify(difference));
  assert.equal(difference.centreChanged, 0, 'empty centre must keep sharp background pixels');
  assert.equal(difference.outsideChanged, 0, 'blur must stay inside the canvas');
  await page.evaluate(() => window.blurTestIce.destroy());
  console.log('PASS composited background pixels blur under crystals; centre and outside stay sharp');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('http://127.0.0.1:5178');
  const ready = () => page.waitForFunction(() => document.querySelector('.pane')?.getAttribute('data-ready') === 'true');
  await ready();
  assert.equal(await page.locator('.pane canvas[data-renderer]').evaluate(canvas => getComputedStyle(canvas).pointerEvents), 'none');
  await page.getByRole('button', { name: 'Повторить рост', exact: true }).click();
  await ready();
  await page.screenshot({ path: 'test-results/desktop.png', fullPage: true });
  await page.getByLabel('Фон', { exact: true }).selectOption('day');
  await page.screenshot({ path: 'test-results/day.png', fullPage: true });
  await page.getByLabel('Фон', { exact: true }).selectOption('night');
  await page.setViewportSize({ width: 320, height: 1000 });
  await page.waitForFunction(() => document.querySelector('.pane canvas[data-renderer]')?.width < 700);
  await ready();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, '320px must not overflow');
  await page.screenshot({ path: 'test-results/mobile.png', fullPage: true });
  const qualityPage = await browser.newPage({ viewport: { width: 800, height: 700 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  qualityPage.on('pageerror', error => errors.push(error.message));
  try {
    await qualityPage.goto('http://127.0.0.1:5178');
    await qualityPage.waitForFunction(() => document.querySelector('.pane')?.getAttribute('data-ready') === 'true');
    const standardWidth = await qualityPage.locator('.pane canvas[data-renderer]').evaluate(canvas => canvas.width);
    await qualityPage.getByLabel('Качество', { exact: true }).selectOption('economy');
    await qualityPage.waitForFunction(() => {
      const canvas = document.querySelector('.pane canvas[data-renderer]');
      return canvas?.width === Math.round(canvas.getBoundingClientRect().width * 1.25)
        && document.querySelector('.pane')?.getAttribute('data-ready') === 'true';
    });
    assert.ok(await qualityPage.locator('.pane canvas[data-renderer]').evaluate(canvas => canvas.width) < standardWidth);
    await qualityPage.getByLabel('Качество', { exact: true }).selectOption('standard');
    await qualityPage.waitForFunction(width => document.querySelector('.pane canvas[data-renderer]')?.width === width
      && document.querySelector('.pane')?.getAttribute('data-ready') === 'true', standardWidth);
    console.log('PASS React quality prop switches backing DPR between economy and standard');
  } finally { await qualityPage.close(); }
  assert.deepEqual(errors, []);
  console.log('PASS reduced motion, click-through, desktop, light background and 320px layout');
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
