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

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('http://127.0.0.1:5178');
  const ready = () => page.waitForFunction(() => document.querySelector('.pane')?.getAttribute('data-ready') === 'true');
  await ready();
  assert.equal(await page.locator('.pane canvas').evaluate(canvas => getComputedStyle(canvas).pointerEvents), 'none');
  await page.getByRole('button', { name: 'Повторить рост', exact: true }).click();
  await ready();
  await page.screenshot({ path: 'test-results/desktop.png', fullPage: true });
  await page.getByLabel('Фон', { exact: true }).selectOption('day');
  await page.screenshot({ path: 'test-results/day.png', fullPage: true });
  await page.getByLabel('Фон', { exact: true }).selectOption('night');
  await page.setViewportSize({ width: 320, height: 1000 });
  await page.waitForFunction(() => document.querySelector('.pane canvas')?.width < 700);
  await ready();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, '320px must not overflow');
  await page.screenshot({ path: 'test-results/mobile.png', fullPage: true });
  assert.deepEqual(errors, []);
  console.log('PASS reduced motion, click-through, desktop, light background and 320px layout');
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
