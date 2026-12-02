import { ALL_SIDES, type ResolvedOptions } from './options.js';

export type CrystalKind = 'feather' | 'needle' | 'star' | 'rosette' | 'rime';
export interface NucleationSite {
  x: number; y: number; angle: number; length: number;
  birth: number; strength: number; turn: number;
  kind: Exclude<CrystalKind, 'rime'>;
}

/** Uneven nucleation leaves clear windows between larger, overlapping colonies. */
export function createColonies(width: number, height: number, thickness: number, options: ResolvedOptions, random: () => number): NucleationSite[] {
  const sites: NucleationSite[] = [];
  const between = (min: number, max: number) => min + random() * (max - min);
  const pane = options.coverage === 'pane';
  function site(x: number, y: number, angle: number, scale: number, birth: number) {
    const pick = random();
    const kind = scale > 0.65
      ? pick < 0.74 ? 'feather' : pick < 0.9 ? 'needle' : 'rosette'
      : pick < 0.4 ? 'feather' : pick < 0.64 ? 'needle' : pick < 0.82 ? 'star' : 'rosette';
    const size = kind === 'star' ? Math.min(scale, 0.22) : kind === 'rosette' ? Math.min(scale, 0.42) : kind === 'needle' ? Math.min(scale, 0.6) : scale;
    sites.push({
      x, y, angle, kind, length: thickness * size * between(0.7, 1.3),
      birth, strength: between(0.5, 0.94),
      turn: between(0.12, 0.55) * (random() < 0.5 ? -1 : 1) * options.curl,
    });
  }

  for (const side of ALL_SIDES) {
    if (!options.sides.includes(side)) continue;
    const horizontal = side === 'top' || side === 'bottom';
    const extent = horizontal ? width : height;
    const weight = side === 'bottom' ? 1.2 : side === 'right' ? 1.1 : side === 'top' ? 0.72 : 0.92;
    const phase = between(0, Math.PI * 2);
    for (const scale of pane ? [0.2] : [1, 0.48, 0.18]) {
      const count = Math.min(110, Math.ceil(extent / Math.max(20, thickness * scale * 1.1) * options.density * weight * (pane ? 0.35 : 1)));
      for (let i = 0; i < count; i++) {
        const along = (i + between(0.08, 0.92)) / count * extent;
        const patch = 0.5 + 0.5 * Math.sin(along / Math.max(50, thickness * 0.9) + phase);
        if (random() > 0.48 + patch * 0.48) continue;
        const depth = scale === 1 ? between(-4, thickness * 0.08) : between(0, thickness * (scale === 0.48 ? 0.6 : 0.85));
        const angle = side === 'top' ? Math.PI / 2 : side === 'bottom' ? -Math.PI / 2 : side === 'left' ? 0 : Math.PI;
        site(horizontal ? along : side === 'left' ? depth : width - depth,
          horizontal ? side === 'top' ? depth : height - depth : along,
          angle + between(-1.05, 1.05), scale * (pane ? 0.85 : 1.2), between(0, 0.16) + (1 - scale) * 0.12);
      }
    }
  }

  if (pane) {
    const count = Math.min(70, Math.max(2, Math.ceil(width * height / (thickness * thickness * 1.5) * options.density)));
    for (let i = 0; i < count; i++) {
      const x = between(-0.04, 1.04) * width;
      const y = between(-0.04, 1.04) * height;
      const angle = between(-Math.PI, Math.PI);
      site(x, y, angle, between(0.85, 1.65), between(0.01, 0.2));
      const satellites = Math.floor(between(2, y > height * 0.5 ? 7 : 5));
      for (let j = 0; j < satellites; j++) {
        const offset = thickness * between(0.12, 0.85);
        const a = angle + between(-Math.PI, Math.PI);
        site(x + Math.cos(a) * offset, y + Math.sin(a) * offset, a, between(0.1, 0.54), between(0.12, 0.34));
      }
    }
  }
  for (let i = sites.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [sites[i], sites[j]] = [sites[j]!, sites[i]!];
  }
  return sites;
}
