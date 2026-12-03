import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { build } from 'esbuild';

/** Production React fixture, one bundle per checkout; no app/network traffic. */
export async function createFixture(checkouts) {
  const scratch = await mkdtemp(join(tmpdir(), 'frost-diagnostic-'));
  let server;
  try {
    for (const [name, root] of Object.entries(checkouts)) {
      await build({ absWorkingDir: root, entryPoints: ['benchmarks/harness.tsx'], outfile: join(scratch, `${name}.js`),
        bundle: true, minify: true, sourcemap: true, jsx: 'automatic', format: 'esm', target: 'es2022',
        define: { 'process.env.NODE_ENV': '"production"' } });
    }
    const cards = Array.from({ length: 180 }, (_, i) => `<div><small>Показатель ${i + 1}</small><strong>${(i * 7919 % 100000).toLocaleString('ru-RU')}</strong><span>───────────────</span></div>`).join('');
    server = http.createServer(async (req, res) => {
      const path = new URL(req.url, 'http://localhost').pathname;
      for (const name of Object.keys(checkouts)) {
        if (path === `/${name}.js` || path === `/${name}.js.map`) {
          res.setHeader('content-type', path.endsWith('.map') ? 'application/json' : 'text/javascript');
          res.end(await readFile(join(scratch, path.slice(1)))); return;
        }
        if (path === `/${name}`) {
          res.setHeader('content-type', 'text/html; charset=utf-8');
          res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;overflow:hidden;background:#151c26;color:#c5d0df;font:14px system-ui}main{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;padding:24px}main div{background:#202a38;border:1px solid #354258;border-radius:8px;padding:12px;min-width:0}small,strong,span{display:block;white-space:nowrap;overflow:hidden}strong{font-size:24px;line-height:1.6}span{color:#6388af}</style><main>${cards}</main><div id="overlay-root"></div><script type="module" src="/${name}.js"></script>`); return;
        }
      }
      res.writeHead(404).end();
    });
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    return { origin: `http://127.0.0.1:${server.address().port}`, scratch,
      async close() { await new Promise(ok => server.close(ok)); await rm(scratch, { recursive: true, force: true }); } };
  } catch (error) {
    if (server?.listening) await new Promise(ok => server.close(ok));
    await rm(scratch, { recursive: true, force: true });
    throw error;
  }
}

export const winter = { coverage: 'pane', thickness: 220, density: 1.8, lineWidth: 6.8, glass: 0.95,
  backdropBlur: 1.2, snow: true, fog: 0.65, color: '#b8dafa', seed: 'aurum-window', pixelRatio: 1.5,
  respectReducedMotion: true, renderer: 'auto', animate: true, duration: 20_000 };
