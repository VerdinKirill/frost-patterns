import { createRandom } from './random.js';
import { ALL_SIDES, type FrostSide, type ResolvedOptions } from './options.js';

export interface IceSegment {
  x0: number; y0: number; x1: number; y1: number;
  width: number;
  /** Tapered polygon width at the growing end (before the user multiplier). */
  endWidth: number;
  alpha: number;
  /** Normalised time when this short piece of crystal appears. */
  birth: number;
  glint: boolean;
}
export interface FrostGeometry { segments: IceSegment[]; thickness: number }
interface Point { x: number; y: number; angle: number; birth: number }
interface Root extends Point { length: number; turn: number; strength: number }
interface Branch { origin: Point; length: number; curl: number; lineWidth: number; level: number; alpha: number; owner: number }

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

/** A seeded, multiscale dendritic growth model, not a crystallisation solver. */
export function generateGeometry(width: number, height: number, options: ResolvedOptions): FrostGeometry {
  const pane = options.coverage === 'pane';
  const thickness = Math.min(options.thickness, Math.min(width, height) * (pane ? 0.8 : 0.42));
  const segments: IceSegment[] = [];
  if (!(width > 0 && height > 0 && thickness > 0 && options.density > 0 && options.sides.length)) return { segments, thickness: 0 };
  const random = createRandom(options.seed);
  const between = (min: number, max: number) => min + random() * (max - min);
  const roots: Root[] = [];
  const maxSegments = 150_000;
  const cellSize = Math.max(3, Math.sqrt(width * height / 400_000));
  const gridWidth = Math.ceil(width / cellSize);
  const occupied = new Uint16Array(gridWidth * Math.ceil(height / cellSize));

  for (const side of ALL_SIDES) {
    if (!options.sides.includes(side)) continue;
    const horizontal = side === 'top' || side === 'bottom';
    const extent = horizontal ? width : height;
    for (const scale of pane ? [1, 0.35] : [1, 0.5, 0.22]) {
      const spacing = Math.max(16, thickness * scale * 0.75);
      const count = Math.min(85, Math.ceil(extent / spacing * options.density * (pane ? 0.65 : 1)));
      for (let i = 0; i < count; i++) {
        const along = (i + between(0.05, 0.95)) / count * extent;
        const inset = between(-12, thickness * 0.06);
        const angle = side === 'top' ? Math.PI / 2 : side === 'bottom' ? -Math.PI / 2 : side === 'left' ? 0 : Math.PI;
        roots.push({
          x: horizontal ? along : side === 'left' ? inset : width - inset,
          y: horizontal ? side === 'top' ? inset : height - inset : along,
          angle: angle + between(-1.1, 1.1),
          length: thickness * scale * between(1.05, 1.8),
          birth: between(0, 0.12) + (1 - scale) * 0.13,
          turn: (random() < 0.5 ? -1 : 1) * between(0.55, 1.55) * options.curl,
          strength: between(0.65, 1),
        });
      }
    }
  }
  if (pane) {
    // Staggered nucleation sites create interlocking feather colonies rather
    // than a regular wallpaper. Edge and interior crystals share one budget.
    const spacing = Math.max(60, thickness * 0.65, Math.sqrt(width * height / 160));
    const cols = Math.max(1, Math.ceil(width / spacing));
    const rows = Math.max(1, Math.ceil(height / spacing));
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        if (random() > options.density * 0.78) continue;
        const angle = between(-Math.PI, Math.PI);
        const x = (col + between(0.05, 0.95)) / cols * width;
        const y = (row + between(0.05, 0.95)) / rows * height;
        const length = thickness * between(0.7, 1.7);
        const turn = (random() < 0.5 ? -1 : 1) * between(0.55, 1.65) * options.curl;
        roots.push({ x, y, angle, length, turn, birth: between(0.02, 0.22), strength: between(0.65, 1) });
        if (random() > 0.45) roots.push({ x, y, angle: angle + between(1.9, 3.2), length: length * 0.6, turn: -turn * 0.5, birth: between(0.08, 0.25), strength: 0.7 });
      }
    }
  }
  for (let i = roots.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [roots[i], roots[j]] = [roots[j]!, roots[i]!];
  }

  const add = (a: Point, b: Point, lineWidth: number, alpha: number, endWidth = lineWidth * 0.5, owner = 0): boolean => {
    if (segments.length >= maxSegments) return false;
    const distance = edgeDistance((a.x + b.x) / 2, (a.y + b.y) / 2, width, height, options.sides);
    const fade = pane ? 1 : 1 - smoothstep(thickness * 0.72, Math.max(thickness * 0.75, thickness - 2), distance);
    if (fade <= 0 || Math.max(a.x, b.x) < -5 || Math.min(a.x, b.x) > width + 5 || Math.max(a.y, b.y) < -5 || Math.min(a.y, b.y) > height + 5) return true;
    if (owner && b.x >= 0 && b.y >= 0 && b.x < width && b.y < height) {
      const cell = Math.floor(b.y / cellSize) * gridWidth + Math.floor(b.x / cellSize);
      if (occupied[cell] && occupied[cell] !== owner) return false;
      occupied[cell] = owner;
    }
    segments.push({ x0: a.x, y0: a.y, x1: b.x, y1: b.y, width: lineWidth, endWidth, alpha: alpha * fade, birth: b.birth, glint: random() > 0.97 });
    return true;
  };

  const pending: Branch[] = roots.map((root, index) => ({ origin: root, length: root.length, curl: root.turn, lineWidth: between(1.3, 2), level: 0, alpha: root.strength, owner: index + 1 }));
  const grow = ({ origin, length, curl, lineWidth, level, alpha, owner }: Branch): void => {
    if (length < 1 || segments.length >= maxSegments) return;
    // Broad pinnae are short polygon ribbons, microteeth are single pointed
    // shards. Their detail budget is spent on faces rather than tiny lines.
    const steps = level === 0 ? Math.max(2, Math.ceil(length / 3)) : level === 1 ? Math.max(2, Math.min(8, Math.ceil(length / 2))) : 1;
    const stride = length / steps;
    const duration = length / Math.max(thickness, 1) * 0.42;
    const phase = between(0, Math.PI * 2);
    const spacing = level === 0 ? between(3.1, 4.7) : between(2.4, 3.8);
    let nextBranch = between(2, 5);
    let previous = origin;
    let previousWidth = lineWidth * (level === 0 ? 1 : 0.3);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const bend = level === 0 ? 0.3 * t + 0.5 * t * t + 0.2 * t ** 5 : 0.55 * t + 0.45 * t * t;
      const angle = origin.angle + curl * bend + Math.sin(t * 7 + phase) * 0.022;
      const next = { x: previous.x + Math.cos(angle) * stride, y: previous.y + Math.sin(angle) * stride, angle, birth: origin.birth + duration * t };
      const taper = level === 0 ? Math.pow(1 - t, 0.7) : Math.pow(Math.sin(Math.PI * t), 0.8);
      const nextWidth = Math.max(0.025, lineWidth * taper * between(0.9, 1.08));
      if (!add(previous, next, previousWidth, alpha, nextWidth, owner)) break;
      if (level < 2 && i * stride >= nextBranch && t < 0.95) {
        nextBranch += spacing;
        const envelope = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.82)), 0.75);
        for (const sign of [-1, 1]) {
          if (random() < (level === 0 ? 0.025 : 0.12)) continue;
          const inside = sign === Math.sign(curl);
          const size = level === 0 ? 0.3 : level === 1 ? 0.27 : 0.3;
          const branchLength = length * size * envelope * between(0.72, 1.2) * (inside ? 0.78 : 1);
          // Nearly parallel ribs form serrated, crystalline plates. Small
          // secondary teeth retain the sixfold branching tendency of ice.
          const branchAngle = sign * between(level === 0 ? 0.7 : 0.82, level === 0 ? 1.02 : 1.14);
          pending.push({
            origin: { ...next, angle: angle + branchAngle, birth: next.birth + between(0.002, 0.013) },
            length: branchLength,
            curl: level === 0 ? curl * between(0.25, 0.55) - sign * 0.15 : -sign * between(0.05, 0.2) * options.curl,
            lineWidth: lineWidth * (level === 0 ? 1.05 : 0.48), level: level + 1, alpha: alpha * 0.9, owner,
          });
        }
      }
      previous = next;
      previousWidth = nextWidth;
    }
  };
  // Breadth first: every colony gets its spine and ribs before microscopic
  // barbs can spend the geometry budget. Dense panes cannot starve an edge.
  for (let cursor = 0; cursor < pending.length && segments.length < maxSegments - 8000; cursor++) grow(pending[cursor]!);

  // Microscopic rime at the seal, no opaque white rectangular border.
  for (const side of options.sides) {
    const horizontal = side === 'top' || side === 'bottom';
    const extent = horizontal ? width : height;
    const count = Math.min(5000, Math.ceil(extent * Math.min(thickness, 240) * 0.035 * options.density));
    for (let i = 0; i < count; i++) {
      const along = random() * extent;
      const depth = Math.pow(random(), 3) * thickness * 0.3;
      const x = horizontal ? along : side === 'left' ? depth : width - depth;
      const y = horizontal ? side === 'top' ? depth : height - depth : along;
      const angle = random() * Math.PI * 2;
      const length = between(0.25, 1.8);
      const birth = between(0.01, 0.3) + depth / thickness * 0.5;
      add({ x, y, angle, birth }, { x: x + Math.cos(angle) * length, y: y + Math.sin(angle) * length, angle, birth }, between(0.18, 0.6), between(0.18, 0.6));
    }
  }
  segments.sort((a, b) => a.birth - b.birth);
  const lastBirth = segments.at(-1)?.birth ?? 1;
  for (const segment of segments) segment.birth /= Math.max(lastBirth, 0.001);
  return { segments, thickness };
}
