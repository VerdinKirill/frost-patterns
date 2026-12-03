import { tgpu, d, std, common } from 'typegpu';
import type { ResolvedOptions } from './options.js';

export interface IceMaterial {
  draw(heightMap: HTMLCanvasElement, options: ResolvedOptions, ratio: number, light: { x: number; y: number; time: number }, refresh: boolean): void;
  destroy(): void;
}

/**
 * The CPU deposits height, roughness, optical thickness and coverage. The GPU
 * shades bevel normals using a dielectric GGX material and a reflected sky.
 * No DOM capture, external images, or per-pixel CPU pass.
 * A private WebGPU canvas is copied to the public 2D canvas, keeping its API
 * readable and allowing a fallback without replacing a React-owned element.
 */
export async function createIceMaterial(output: CanvasRenderingContext2D, onLost: () => void): Promise<IceMaterial | null> {
  const doc = output.canvas.ownerDocument;
  if (!doc.defaultView?.navigator.gpu) return null;
  const root = await tgpu.init();
  try {
    const canvas = doc.createElement('canvas');
    const context = root.configureContext({ canvas, alphaMode: 'premultiplied' });
    const settings = root.createUniform(d.struct({
      size: d.vec2f, ratio: d.f32, glass: d.f32, opacity: d.f32, pad: d.f32, tint: d.vec3f, light: d.vec4f,
    }));
    const sampler = root.createSampler({ minFilter: 'linear', magFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    const layout = tgpu.bindGroupLayout({ map: { texture: d.texture2d() } });

    function relief(uv: d.v2f): number {
      'use gpu';
      return std.textureSampleLevel(layout.$.map, sampler.$, uv, 0).r;
    }
    const pipeline = root.createRenderPipeline({
      vertex: common.fullScreenTriangle,
      fragment: ({ uv }) => {
        'use gpu';
        const s = settings.$;
        if (s.opacity === 0) return d.vec4f(0);
        const texel = std.div(d.vec2f(1), s.size);
        // R = height, G = surface roughness, B = optical thickness, A = coverage.
        const surface = std.textureSampleLevel(layout.$.map, sampler.$, uv, 0);
        const coverage = std.smoothstep(0.01, 0.35, surface.a);
        const neighbour = relief(std.sub(uv, d.vec2f(texel.x * 2, texel.y * 2)));
        // Empty glass can still receive a crystal's shadow, but needs no lighting.
        if (coverage === 0) {
          const shadowAlpha = std.smoothstep(0.015, 0.18, neighbour) * s.opacity * 0.13;
          return d.vec4f(std.mul(d.vec3f(0.08, 0.17, 0.25), shadowAlpha), shadowAlpha);
        }
        const h = surface.r;
        const dx = relief(std.add(uv, d.vec2f(texel.x, 0))) - relief(std.sub(uv, d.vec2f(texel.x, 0)));
        const dy = relief(std.add(uv, d.vec2f(0, texel.y))) - relief(std.sub(uv, d.vec2f(0, texel.y)));
        const normal = std.normalize(d.vec3f(-dx * 5.5 * s.ratio, -dy * 5.5 * s.ratio, 0.7));
        const drift = std.sin(s.light.z * 0.65) * 0.16;
        const view = std.normalize(d.vec3f(s.light.x * 0.5 + (uv.x - 0.5) * 0.12, s.light.y * 0.4, 1));
        const light = std.normalize(d.vec3f(-0.55 + drift, -0.65, 0.85));
        const halfway = std.normalize(std.add(view, light));
        const nv = std.max(0.02, std.dot(normal, view));
        const nl = std.max(0.02, std.dot(normal, light));
        const nh = std.max(0, std.dot(normal, halfway));
        const vh = std.max(0, std.dot(view, halfway));
        const roughness = std.clamp(0.18 + surface.g * 0.28 + (1 - s.glass) * 0.3, 0.18, 0.65);
        const a2 = std.pow(roughness, 4);
        const denominator = nh * nh * (a2 - 1) + 1;
        const distribution = a2 / (3.141593 * denominator * denominator);
        const k = (roughness + 1) * (roughness + 1) / 8;
        const geometry = (nv / (nv * (1 - k) + k)) * (nl / (nl * (1 - k) + k));
        // Schlick Fresnel for air/ice, paired with a GGX microfacet highlight.
        const fresnel = 0.018 + 0.982 * std.pow(1 - vh, 5);
        const specular = distribution * geometry * fresnel / (4 * nv * nl) * 12;
        const reflected = std.sub(std.mul(normal, 2 * nv), view);
        const sky = std.smoothstep(-0.5, 0.8, reflected.y);
        const environment = std.mix(d.vec3f(0.16, 0.3, 0.43), d.vec3f(0.75, 0.88, 1), sky);
        const window = std.pow(std.max(0, 1 - std.abs(reflected.x * 0.65 + reflected.y * 0.45 - 0.08 + drift) * 2.6), 12);
        const rim = std.pow(1 - nv, 3);
        const bevel = std.clamp(std.length(d.vec2f(dx, dy)) * 3, 0, 1);
        const volume = surface.b;
        const frost = (1 - s.glass) * 0.6 + surface.g * 0.2;
        const occlusion = std.clamp((neighbour - h) * 0.8, 0, 0.4);
        const body = std.mul(s.tint, 0.32 + nl * 0.42 - occlusion);
        let color = std.mix(body, environment, 0.3 + rim * 0.4);
        color = std.add(color, std.mul(d.vec3f(1, 0.94, 0.82), specular));
        color = std.add(color, d.vec3f(window * (0.28 + rim * 0.5) + bevel * 0.3));
        color = std.mix(color, s.tint, frost);
        const alpha = coverage * s.opacity * std.clamp(0.18 + volume * 0.3 + rim * 0.45 + bevel * 0.15 + window * 0.22 + specular * 0.65 + frost, 0, 0.96);
        const shadowAlpha = (1 - coverage) * std.smoothstep(0.015, 0.18, neighbour) * s.opacity * 0.13;
        const totalAlpha = alpha + shadowAlpha * (1 - alpha);
        const ice = std.mul(std.clamp(color, d.vec3f(0), d.vec3f(1)), alpha);
        const shadow = std.mul(d.vec3f(0.08, 0.17, 0.25), shadowAlpha * (1 - alpha));
        return d.vec4f(std.add(ice, shadow), totalAlpha);
      },
    });
    let texture: ReturnType<typeof makeTexture> | null = null;
    let group: ReturnType<typeof makeGroup> | null = null;
    function makeTexture(width: number, height: number) {
      return root.createTexture({ size: [width, height], format: 'rgba8unorm' }).$usage('sampled', 'render');
    }
    function makeGroup(map: ReturnType<typeof makeTexture>) {
      return root.createBindGroup(layout, { map });
    }
    let dead = false;
    const onError = () => { if (!dead) { dead = true; onLost(); } };
    root.device.addEventListener('uncapturederror', onError);
    const colorCanvas = doc.createElement('canvas');
    colorCanvas.width = colorCanvas.height = 1;
    const parseColor = colorCanvas.getContext('2d', { willReadFrequently: true })!;
    const hexColor = /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i;
    const fixedColor = /^(?:#[\da-f]{6}(?:[\da-f]{2})?|rgba?\([\d.,%+\-\s]+\))$/i;
    let colorInput: string | undefined;
    let parsedColor: typeof parseColor.fillStyle | undefined;
    let tint = d.vec3f(0);
    function resolveTint(color: string) {
      if (colorInput === color && hexColor.test(color)) return tint;
      // Reassign contextual CSS colours so browser/theme changes still resolve.
      parseColor.fillStyle = color;
      const resolved = parseColor.fillStyle;
      if (resolved !== parsedColor || typeof resolved !== 'string' || !fixedColor.test(resolved)) {
        parseColor.clearRect(0, 0, 1, 1);
        parseColor.fillRect(0, 0, 1, 1);
        const rgb = parseColor.getImageData(0, 0, 1, 1).data;
        tint = d.vec3f(rgb[0]! / 255, rgb[1]! / 255, rgb[2]! / 255);
        parsedColor = resolved;
      }
      colorInput = color;
      return tint;
    }
    root.device.lost.then(() => { if (!dead) { dead = true; onLost(); } });
    return {
      draw(heightMap, options, ratio, light, refresh) {
        if (dead) return;
        const { width, height } = heightMap;
        const resized = !texture || canvas.width !== width || canvas.height !== height;
        if (resized) {
          texture?.destroy();
          canvas.width = width;
          canvas.height = height;
          texture = makeTexture(width, height);
          group = makeGroup(texture);
        }
        settings.write({ size: d.vec2f(width, height), ratio, glass: options.glass, opacity: options.opacity, pad: 0, tint: resolveTint(options.color), light: d.vec4f(light.x, light.y, light.time, 0) });
        if (refresh || resized) texture!.write(heightMap);
        pipeline.with(group!).withColorAttachment({ view: context, clearValue: [0, 0, 0, 0] }).draw(3);
        output.save();
        output.setTransform(1, 0, 0, 1, 0, 0);
        output.clearRect(0, 0, width, height);
        output.drawImage(canvas, 0, 0);
        output.restore();
      },
      destroy() {
        dead = true;
        root.device.removeEventListener('uncapturederror', onError);
        context.unconfigure();
        root.destroy();
        canvas.width = canvas.height = 1;
      },
    };
  } catch (error) {
    root.destroy();
    throw error;
  }
}
