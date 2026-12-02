import type { IceSegment } from './geometry.js';

/** A short, tapered, three-faced prism. All widths are in CSS pixels. */
export function crystalProfile(segment: IceSegment, multiplier: number) {
  const dx = segment.x1 - segment.x0;
  const dy = segment.y1 - segment.y0;
  const length = Math.max(Math.hypot(dx, dy), 0.001);
  const nx = -dy / length;
  const ny = dx / length;
  return { nx, ny, a: segment.width * multiplier * 0.5, b: segment.endWidth * multiplier * 0.5 };
}

export function crystalFace(ctx: CanvasRenderingContext2D, s: IceSegment, nx: number, ny: number, a: number, b: number, from: number, to: number): void {
  ctx.beginPath();
  ctx.moveTo(s.x0 + nx * a * from, s.y0 + ny * a * from);
  ctx.lineTo(s.x1 + nx * b * from, s.y1 + ny * b * from);
  ctx.lineTo(s.x1 + nx * b * to, s.y1 + ny * b * to);
  ctx.lineTo(s.x0 + nx * a * to, s.y0 + ny * a * to);
  ctx.closePath();
  ctx.fill();
}

export function depositCrystal(ctx: CanvasRenderingContext2D, s: IceSegment, multiplier: number): void {
  const { nx, ny, a, b } = crystalProfile(s, multiplier);
  const radius = Math.max(0.1, (a + b) * 0.5);
  const cx = (s.x0 + s.x1) * 0.5;
  const cy = (s.y0 + s.y1) * 0.5;
  const peak = 205;
  const roughness = s.kind === 'rime' ? 0.78 : s.glint ? 0.06 : 0.18;
  const volume = Math.min(0.95, 0.2 + (a + b) * 0.045);
  const surface = (height: number, frost = roughness) => `rgb(${height} ${Math.round(frost * 255)} ${Math.round(volume * 255)})`;
  const slope = ctx.createLinearGradient(cx - nx * radius, cy - ny * radius, cx + nx * radius, cy + ny * radius);
  slope.addColorStop(0, surface(0, 0.42));
  slope.addColorStop(0.12, surface(peak * 0.64));
  slope.addColorStop(0.43, surface(peak * 0.9));
  slope.addColorStop(0.55, surface(peak));
  slope.addColorStop(0.86, surface(peak * 0.62));
  slope.addColorStop(1, surface(0, 0.4));
  ctx.globalAlpha = s.alpha;
  ctx.fillStyle = slope;
  crystalFace(ctx, s, nx, ny, a, b, -1, 1);
}

/** Flat polygon faces keep a readable crystal material without WebGPU. */
export function paintCrystal(ctx: CanvasRenderingContext2D, s: IceSegment, multiplier: number, opacity: number, glass: number, color: string): void {
  const { nx, ny, a, b } = crystalProfile(s, multiplier);
  const light = nx * -0.65 + ny * -0.5;
  const sign = light >= 0 ? 1 : -1;
  ctx.globalAlpha = s.alpha * opacity * (0.12 + (1 - glass) * 0.08);
  ctx.fillStyle = color;
  crystalFace(ctx, s, nx, ny, a, b, -1, 1);
  ctx.globalAlpha = s.alpha * opacity * 0.14;
  ctx.fillStyle = '#496d83';
  crystalFace(ctx, s, nx, ny, a, b, -sign, 0);
  ctx.globalAlpha = s.alpha * opacity * (0.12 + Math.abs(light) * 0.2);
  ctx.fillStyle = s.glint ? '#fff7e5' : '#edf8ff';
  crystalFace(ctx, s, nx, ny, a, b, 0.12 * sign, sign);
  ctx.globalAlpha = s.alpha * opacity * (s.glint ? 0.72 : 0.36);
  ctx.fillStyle = '#f2fbff';
  crystalFace(ctx, s, nx, ny, a, b, 0.82 * sign, sign);
  ctx.globalAlpha = s.alpha * opacity * 0.22;
  crystalFace(ctx, s, nx, ny, a, b, -0.035, 0.035);
}
