import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateGeometry, edgeDistance } from '../src/core/geometry.js';
import { resolveOptions } from '../src/core/options.js';

test('a seed reproduces the same frame and a different seed changes it', () => {
  const first = generateGeometry(900, 600, resolveOptions({ seed: 'test' }));
  const second = generateGeometry(900, 600, resolveOptions({ seed: 'test' }));
  assert.deepEqual(first, second);
  assert.notDeepEqual(first.segments.slice(0, 10), generateGeometry(900, 600, resolveOptions({ seed: 'other' })).segments.slice(0, 10));
});

test('all generated ice stays within the requested edge band', () => {
  const options = resolveOptions({ coverage: 'border', thickness: 120 });
  const { segments, thickness } = generateGeometry(1000, 700, options);
  assert.ok(segments.length > 1000);
  for (const segment of segments) {
    const d = edgeDistance((segment.x0 + segment.x1) / 2, (segment.y0 + segment.y1) / 2, 1000, 700, options.sides);
    assert.ok(d < thickness, `segment outside border: ${d}`);
    for (const coordinate of [segment.x0, segment.y0, segment.x1, segment.y1, segment.alpha, segment.birth]) assert.ok(Number.isFinite(coordinate));
    assert.ok(segment.alpha >= 0 && segment.alpha <= 1);
  }
});

test('a narrow screen retains an open centre; growth times are ordered and bounded', () => {
  const { segments, thickness } = generateGeometry(320, 500, resolveOptions({ coverage: 'border', thickness: 1000 }));
  assert.equal(thickness, 134.4);
  assert.ok(320 - 2 * thickness > 0);
  let time = 0;
  for (const segment of segments) {
    assert.ok(segment.birth >= time && segment.birth <= 1);
    time = segment.birth;
  }
  assert.equal(time, 1);
});

test('disabled density, width, sides and zero-sized surfaces draw nothing', () => {
  for (const options of [{ density: 0 }, { thickness: 0 }, { sides: [] }]) {
    assert.equal(generateGeometry(800, 600, resolveOptions(options)).segments.length, 0);
  }
  assert.equal(generateGeometry(0, 600, resolveOptions()).segments.length, 0);
  assert.equal(generateGeometry(800, 0, resolveOptions()).segments.length, 0);
});

test('invalid numeric options fall back and complexity is bounded', () => {
  const options = resolveOptions({ density: Infinity, thickness: NaN, opacity: -5, duration: -1 });
  assert.equal(options.density, 1.25);
  assert.equal(options.thickness, 180);
  assert.equal(options.opacity, 0);
  assert.equal(options.duration, 0);
  assert.ok(generateGeometry(3840, 2160, resolveOptions({ density: 2 })).segments.length <= 150_000);
});

test('selected sides do not generate feathers in the other edge bands', () => {
  const options = resolveOptions({ coverage: 'border', sides: ['bottom'], thickness: 100 });
  const { segments } = generateGeometry(900, 600, options);
  assert.ok(segments.length > 0);
  assert.ok(segments.every(segment => (segment.y0 + segment.y1) / 2 > 500));
});

test('pane coverage includes interior crystals and tapered polygon widths', () => {
  const { segments } = generateGeometry(900, 600, resolveOptions({ coverage: 'pane', seed: 19 }));
  assert.ok(segments.some(s => s.x0 > 250 && s.x0 < 650 && s.y0 > 200 && s.y0 < 400));
  assert.ok(segments.some(s => s.endWidth < s.width * 0.1), 'crystals have pointed ends');
  for (const s of segments) {
    assert.ok(s.width > 0 && s.endWidth > 0 && Number.isFinite(s.endWidth));
  }
  assert.ok(segments.length <= 150_000);
  assert.equal(generateGeometry(900, 600, resolveOptions({ coverage: 'pane', sides: [] })).segments.length, 0);
});

test('feathers, needle bundles, small stars and rosettes share both layouts', () => {
  for (const coverage of ['border', 'pane'] as const) {
    const { segments } = generateGeometry(1000, 700, resolveOptions({ coverage, seed: 19 }));
    const kinds = new Set(segments.map(segment => segment.kind));
    for (const kind of ['feather', 'needle', 'star', 'rosette', 'rime']) {
      assert.ok(kinds.has(kind as typeof segments[number]['kind']), `${coverage} is missing ${kind}`);
    }
    assert.ok(segments.filter(s => s.kind === 'star').length < segments.filter(s => s.kind === 'feather').length, 'stars remain secondary to feather colonies');
  }
});

test('stellar colonies grow six separate rays from a shared nucleus', () => {
  const { segments } = generateGeometry(1000, 700, resolveOptions({ coverage: 'pane', seed: 19 }));
  const origins = new Map<string, number[]>();
  for (const s of segments) {
    if (s.kind !== 'star') continue;
    const key = `${s.x0},${s.y0}`;
    const rays = origins.get(key) ?? [];
    rays.push(Math.atan2(s.y1 - s.y0, s.x1 - s.x0));
    origins.set(key, rays);
  }
  const star = [...origins.values()].find(rays => rays.length === 6);
  assert.ok(star, 'a visible six-ray nucleus must be present');
  star.sort((a, b) => a - b);
  for (let i = 0; i < star.length; i++) {
    const gap = ((star[(i + 1) % star.length]! - star[i]!) + Math.PI * 2) % (Math.PI * 2);
    assert.ok(Math.abs(gap - Math.PI / 3) < 0.22, 'rays follow sixfold symmetry with small irregularities');
  }
});

test('economy caps DPR without changing the generated crystals', () => {
  assert.equal(resolveOptions().quality, 'standard');
  assert.equal(resolveOptions().pixelRatio, 1.5);
  assert.equal(resolveOptions({ quality: 'economy' }).pixelRatio, 1.25);
  assert.equal(resolveOptions({ quality: 'economy', pixelRatio: 3 }).pixelRatio, 1.25);
  assert.equal(resolveOptions({ quality: 'economy', pixelRatio: 0.75 }).pixelRatio, 0.75);
  assert.equal(resolveOptions({ quality: 'economy', pixelRatio: NaN }).pixelRatio, 1.25);
  assert.equal(resolveOptions({ pixelRatio: 3 }).pixelRatio, 3);
  const standard = generateGeometry(600, 400, resolveOptions({ seed: 'quality' }));
  const economy = generateGeometry(600, 400, resolveOptions({ seed: 'quality', quality: 'economy' }));
  assert.deepEqual(economy, standard);
});
