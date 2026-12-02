import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import typegpu from 'unplugin-typegpu/esbuild';

rmSync('dist', { recursive: true, force: true });
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc'], { stdio: 'inherit' });
for (const format of ['esm', 'cjs']) {
  for (const [name, entry] of [['index', 'src/index.ts'], ['core/index', 'src/core/index.ts']]) {
    await build({
      entryPoints: [entry],
      outfile: `dist/${name}.${format === 'esm' ? 'js' : 'cjs'}`,
      bundle: true,
      plugins: [typegpu()],
      format,
      target: 'es2020',
      sourcemap: true,
      minify: true,
      external: ['react', 'react/jsx-runtime'],
      banner: name === 'index' ? { js: '"use client";' } : {},
      logLevel: 'info',
    });
  }
}
