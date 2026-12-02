import { createRandom } from './random.js';
import { createColonies, type CrystalKind } from './colonies.js';
import type { FrostSide, ResolvedOptions } from './options.js';

export interface IceSegment {
  x0: number; y0: number; x1: number; y1: number;
  width: number;
  /** Tapered polygon width at the growing end (before the user multiplier). */
  endWidth: number;
  alpha: number;
  /** Normalised time when this short piece of crystal appears. */
  birth: number;
  glint: boolean;
  kind: CrystalKind;
}
export interface FrostGeometry { segments: IceSegment[]; thickness: number }
interface Point { x: number; y: number; angle: number; birth: number }
interface Branch {
  origin: Point; length: number; curl: number; lineWidth: number;
  level: number; alpha: number; owner: number; kind: CrystalKind;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
export function edgeDistance(x: number, y: number, width: number, height: number, sides: readonly FrostSide[]): number {
  let distance = Infinity;
  if (sides.includes('left')) distance = Math.min(distance, x);
  if (sides.includes('right')) distance = Math.min(distance, width - x);
  if (sides.includes('top')) distance = Math.min(distance, y);
  if (sides.includes('bottom')) distance = Math.min(distance, height - y);
  return distance;
}

/** Seeded feather, needle, stellar and rosette colonies with shared growth timing. */
export function generateGeometry(width: number, height: number, options: ResolvedOptions): FrostGeometry {
  const pane = options.coverage === 'pane';
  const thickness = Math.min(options.thickness, Math.min(width, height) * (pane ? 0.8 : 0.42));
  const segments: IceSegment[] = [];
  if (!(width > 0 && height > 0 && thickness > 0 && options.density > 0 && options.sides.length)) return { segments, thickness: 0 };
  const random = createRandom(options.seed);
  const between = (min: number, max: number) => min + random() * (max - min);
  const sites = createColonies(width, height, thickness, options, random);
  const maxSegments = 150_000;
  const cellSize = Math.max(2, Math.sqrt(width * height / 500_000));
  const gridWidth = Math.ceil(width / cellSize);
  const occupied = new Uint16Array(gridWidth * Math.ceil(height / cellSize));
  const pending: Branch[] = [];

  function add(a: Point, b: Point, lineWidth: number, alpha: number, endWidth: number, owner: number, level: number, kind: CrystalKind): boolean {
    if (segments.length >= maxSegments) return false;
    const distance = edgeDistance((a.x + b.x) / 2, (a.y + b.y) / 2, width, height, options.sides);
    const fade = pane ? 1 : 1 - smoothstep(thickness * 0.78, Math.max(thickness * 0.8, thickness - 1), distance);
    if (fade <= 0 || Math.max(a.x, b.x) < -5 || Math.min(a.x, b.x) > width + 5 || Math.max(a.y, b.y) < -5 || Math.min(a.y, b.y) > height + 5) return true;
    if (owner && b.x >= 0 && b.y >= 0 && b.x < width && b.y < height) {
      const cell = Math.floor(b.y / cellSize) * gridWidth + Math.floor(b.x / cellSize);
      if (level > 0 && occupied[cell] && occupied[cell] !== owner && random() < (level > 1 ? 0.58 : 0.16)) return false;
      occupied[cell] = owner;
    }
    segments.push({ x0: a.x, y0: a.y, x1: b.x, y1: b.y, width: lineWidth, endWidth, alpha: alpha * fade, birth: b.birth, glint: random() > 0.96, kind });
    return true;
  }

  sites.forEach((site, index) => {
    const owner = index + 1;
    const rays = site.kind === 'star' ? 6 : site.kind === 'rosette' ? Math.floor(between(4, 8)) : site.kind === 'needle' ? Math.floor(between(3, 7)) : site.length > thickness * 0.7 ? Math.floor(between(2, 4)) : 1;
    for (let ray = 0; ray < rays; ray++) {
      const radial = site.kind === 'star' || site.kind === 'rosette';
      const angle = site.angle + (radial ? ray * Math.PI * 2 / rays + between(-0.09, 0.09) : (ray - (rays - 1) / 2) * (site.kind === 'feather' ? between(0.38, 0.85) : between(0.07, 0.2)));
      pending.push({
        origin: { x: site.x, y: site.y, angle, birth: site.birth + (radial ? 0 : ray * 0.006) },
        length: site.length * (rays === 1 ? 1 : between(0.52, 1.12)),
        curl: site.kind === 'star' ? site.turn * 0.04 : site.kind === 'needle' ? site.turn * 0.18 : site.turn,
        lineWidth: site.kind === 'feather' ? between(0.22, 0.4) : site.kind === 'needle' ? between(0.34, 0.6) : between(0.18, 0.38),
        level: 0, alpha: site.strength, owner, kind: site.kind,
      });
    }
  });

  function grow({ origin, length, curl, lineWidth, level, alpha, owner, kind }: Branch): void {
    if (length < 0.55 || segments.length >= maxSegments) return;
    const terminal = level >= 3 || (kind === 'needle' && level >= 1) || (level === 2 && length < 9);
    const strideTarget = level === 0 ? 2.8 : level === 1 ? 2.1 : 1.7;
    const steps = terminal ? 2 : Math.max(2, Math.min(level === 0 ? 240 : 38, Math.ceil(length / strideTarget)));
    const stride = length / steps;
    const duration = length / Math.max(thickness, 1) * (level === 0 ? 0.5 : 0.36);
    const phase = between(0, Math.PI * 2);
    const spacing = kind === 'needle' ? between(7, 12) : kind === 'star' ? between(3, 5) : level === 0 ? between(5, 9) : between(3.2, 5.5);
    let nextBranch = between(1.5, spacing + 1);
    let previous = origin;
    let previousWidth = lineWidth * (level > 0 ? 0.12 : 1);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const angle = origin.angle + curl * (t * 0.7 + t * t * 0.3) + Math.sin(t * 9 + phase) * (level === 0 ? 0.018 : 0.012);
      const next = { x: previous.x + Math.cos(angle) * stride, y: previous.y + Math.sin(angle) * stride, angle, birth: origin.birth + duration * t };
      const taper = level === 0 ? Math.pow(1 - t, 0.85) : Math.pow(t < 0.24 ? t / 0.24 : (1 - t) / 0.76, 0.85);
      const nextWidth = Math.max(0.008, lineWidth * taper * (0.95 + Math.sin(t * 11 + phase) * 0.05));
      if (!add(previous, next, previousWidth, alpha, nextWidth, owner, level, kind)) break;
      if (!terminal && i * stride >= nextBranch && t < 0.94) {
        nextBranch += spacing * between(0.65, 1.55);
        const envelope = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.78)), 0.85);
        const feather = kind === 'feather' || kind === 'rosette';
        for (const sign of [-1, 1]) {
          if (random() < (level === 0 ? 0.15 : 0.32)) continue;
          const ratio = kind === 'needle' ? 0.12 : kind === 'star' ? 0.32 : level === 0 ? 0.3 : 0.28;
          const size = length * ratio * envelope * between(0.58, 1.16);
          pending.push({
            origin: { ...next, angle: angle + sign * (kind === 'star' ? Math.PI / 3 + between(-0.025, 0.025) : between(0.58, 1.03)), birth: next.birth + between(0.002, 0.018) },
            length: size,
            curl: feather ? curl * 0.24 - sign * between(0.02, 0.1) * options.curl : 0,
            lineWidth: level === 0 && feather ? between(1.4, 2.6) : lineWidth * between(0.2, 0.42),
            level: level + 1, alpha: alpha * between(0.74, 0.96), owner, kind,
          });
        }
      }
      previous = next;
      previousWidth = nextWidth;
    }
  }
  for (let cursor = 0; cursor < pending.length && segments.length < maxSegments - 6000; cursor++) grow(pending[cursor]!);

  for (const side of options.sides) {
    const horizontal = side === 'top' || side === 'bottom';
    const extent = horizontal ? width : height;
    const count = Math.min(3000, Math.ceil(extent * Math.min(thickness, 240) * 0.018 * options.density));
    for (let i = 0; i < count; i++) {
      const along = random() * extent;
      const depth = Math.pow(random(), 3.5) * thickness * 0.2;
      const x = horizontal ? along : side === 'left' ? depth : width - depth;
      const y = horizontal ? side === 'top' ? depth : height - depth : along;
      const angle = between(-Math.PI, Math.PI);
      const length = between(0.25, 2.4);
      const birth = between(0.01, 0.35) + depth / thickness * 0.3;
      add({ x, y, angle, birth }, { x: x + Math.cos(angle) * length, y: y + Math.sin(angle) * length, angle, birth }, between(0.04, 0.16), between(0.16, 0.5), 0.008, 0, 0, 'rime');
    }
  }
  segments.sort((a, b) => a.birth - b.birth);
  const lastBirth = segments.at(-1)?.birth ?? 1;
  for (const segment of segments) segment.birth /= Math.max(lastBirth, 0.001);
  return { segments, thickness };
}
