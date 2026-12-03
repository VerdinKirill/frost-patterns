export type FrostQuality = 'standard' | 'economy';

export type FrostSide = 'top' | 'right' | 'bottom' | 'left';

export interface SnowPatternsOptions {
  /** Frost across the glass, or along the selected edges. Default 'pane'. */
  coverage?: 'border' | 'pane';
  /** Economy caps the backing DPR at 1.25 without reducing crystal density. Default 'standard'. */
  quality?: FrostQuality;
  /** Prefer TypeGPU/WebGPU with automatic Canvas 2D fallback. Default 'auto'. */
  renderer?: 'auto' | 'canvas';
  /** Maximum border depth in CSS pixels. Clamped on small surfaces to keep the centre clear. Default 180. */
  thickness?: number;
  /** Number of frost feathers; 0 disables the drawing, maximum 2. Default 1.25. */
  density?: number;
  /** Frond curvature, 0 (straight) to 2.5 (curled tips). Default 1. */
  curl?: number;
  /** Crystal plate width multiplier, 0.5–12. Default 5. Does not change border depth. */
  lineWidth?: number;
  /** Transparent, bevelled ice material, 0–1. Default 0.9. */
  glass?: number;
  /** Background blur under the grown crystals, in CSS pixels. 0 disables it. Default 1.2. */
  backdropBlur?: number;
  /** Falling snow. Pauses with the controller and respects reduced motion. Default false. */
  snow?: boolean;
  /** Progressive whole-glass haze, 0–1. 0 disables it. Default 0. */
  fog?: number;
  /** Stable pattern identity. Numbers and strings are supported. Default 'winter'. */
  seed?: number | string;
  /** Main ice colour, any Canvas 2D CSS colour. Default '#dcecf4'. */
  color?: string;
  /** Overall opacity, 0–1. Default 0.9. */
  opacity?: number;
  /** Grow the pattern once, then stop rendering. Default true. */
  animate?: boolean;
  /** Growth duration in milliseconds. 0 draws the finished frame. Default 10000. */
  duration?: number;
  /** Edges to frost. Default all four. An empty array draws nothing. */
  sides?: readonly FrostSide[];
  /** Maximum device pixel ratio; economy caps it at 1.25. Backing store cap: 6 MP. Default 1.5. */
  pixelRatio?: number;
  /** Honour prefers-reduced-motion, including live changes. Default true. */
  respectReducedMotion?: boolean;
  /** Called after a frame finishes drawing, including static renders and replays. */
  onComplete?: () => void;
}

export interface ResolvedOptions {
  coverage: 'border' | 'pane';
  quality: FrostQuality;
  renderer: 'auto' | 'canvas';
  thickness: number;
  density: number;
  curl: number;
  lineWidth: number;
  glass: number;
  backdropBlur: number;
  snow: boolean;
  fog: number;
  seed: number | string;
  color: string;
  opacity: number;
  animate: boolean;
  duration: number;
  sides: readonly FrostSide[];
  pixelRatio: number;
  respectReducedMotion: boolean;
  onComplete: (() => void) | undefined;
}

export const ALL_SIDES: readonly FrostSide[] = ['top', 'right', 'bottom', 'left'];

function finite(value: number | undefined, fallback: number, min: number, max: number): number {
  return value !== undefined && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback;
}

export function resolveOptions(options: SnowPatternsOptions = {}): ResolvedOptions {
  const quality = options.quality === 'economy' ? 'economy' : 'standard';
  return {
    quality,
    coverage: options.coverage === 'border' ? 'border' : 'pane',
    renderer: options.renderer === 'canvas' ? 'canvas' : 'auto',
    thickness: finite(options.thickness, 180, 0, 1000),
    density: finite(options.density, 1.25, 0, 2),
    curl: finite(options.curl, 1, 0, 2.5),
    lineWidth: finite(options.lineWidth, 5, 0.5, 12),
    glass: finite(options.glass, 0.9, 0, 1),
    backdropBlur: finite(options.backdropBlur, 1.2, 0, 20),
    snow: options.snow ?? false,
    fog: finite(options.fog, 0, 0, 1),
    seed: options.seed ?? 'winter',
    color: options.color ?? '#dcecf4',
    opacity: finite(options.opacity, 0.9, 0, 1),
    animate: options.animate ?? true,
    duration: finite(options.duration, 10_000, 0, 300_000),
    sides: options.sides === undefined ? ALL_SIDES : ALL_SIDES.filter(side => options.sides?.includes(side)),
    pixelRatio: finite(options.pixelRatio, quality === 'economy' ? 1.25 : 1.5, 0.5, quality === 'economy' ? 1.25 : 3),
    respectReducedMotion: options.respectReducedMotion ?? true,
    onComplete: options.onComplete,
  };
}
