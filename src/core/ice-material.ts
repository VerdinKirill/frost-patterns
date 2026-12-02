import { tgpu, d, std, common } from 'typegpu';
import type { ResolvedOptions } from './options.js';

export interface IceMaterial {
  draw(heightMap: HTMLCanvasElement, options: ResolvedOptions, ratio: number): void;
  destroy(): void;
}

/**
 * The CPU builds a dendritic height field; this TypeScript fragment shader
 * shades its surface. No DOM capture, external images, or per-pixel CPU pass.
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
      size: d.vec2f, ratio: d.f32, glass: d.f32, opacity: d.f32, pad: d.f32, tint: d.vec3f,
    }));
    const sampler = root.createSampler({ minFilter: 'linear', magFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    const layout = tgpu.bindGroupLayout({ map: { texture: d.texture2d() } });

    function hash(p: d.v2f): number {
      'use gpu';
      return std.fract(std.sin(std.dot(p, d.vec2f(127.1, 311.7))) * 43758.5453);
    }
    function relief(uv: d.v2f): number {
      'use gpu';
      return std.textureSampleLevel(layout.$.map, sampler.$, uv, 0).r;
    }
    const pipeline = root.createRenderPipeline({
      vertex: common.fullScreenTriangle,
      fragment: ({ uv }) => {
        'use gpu';
        const s = settings.$;
        const texel = std.div(d.vec2f(1), s.size);
        const h = relief(uv);
        // All material terms are strictly masked by deposited ice. In
        // particular, empty glass and the border's centre stay alpha-zero.
        const mask = std.smoothstep(0.005, 0.16, h);
        const px = std.mul(uv, std.div(s.size, s.ratio));
        const grain = hash(std.floor(std.mul(px, 2.6)));
        const cell = hash(std.floor(std.add(std.mul(px, 0.72), d.vec2f(0.5))));
        const dx = relief(std.add(uv, d.vec2f(texel.x, 0))) - relief(std.sub(uv, d.vec2f(texel.x, 0)));
        const dy = relief(std.add(uv, d.vec2f(0, texel.y))) - relief(std.sub(uv, d.vec2f(0, texel.y)));
        const strength = 7.5 * s.ratio;
        const normal = std.normalize(d.vec3f(-dx * strength + (cell - 0.5) * 0.06, -dy * strength + (grain - 0.5) * 0.05, 0.6));
        const light = std.normalize(d.vec3f(-0.65, -0.5, 0.72));
        const halfway = std.normalize(std.add(light, d.vec3f(0, 0, 1)));
        const diffuse = std.max(0, std.dot(normal, light));
        const specular = std.pow(std.max(0, std.dot(normal, halfway)), 28) * (0.8 + grain * 1.4);
        const backlight = std.pow(std.max(0, std.dot(normal, std.normalize(d.vec3f(0.65, -0.5, 0.62)))), 18) * 0.65;
        const frost = (1 - s.glass) * 0.5;
        // Air/ice dielectric F0 ~ 0.018; grazing edges catch the sky.
        const fresnel = 0.018 + 0.982 * std.pow(1 - std.max(0, normal.z), 5);
        const edge = std.clamp(std.length(d.vec2f(dx, dy)) * 3.5, 0, 1);
        const sky = std.smoothstep(-0.3, 0.6, normal.y);
        const silver = std.mix(d.vec3f(0.035, 0.07, 0.095), d.vec3f(0.92, 0.97, 1), std.pow(diffuse, 0.7) * 0.8 + sky * 0.2);
        const warm = std.mul(d.vec3f(1, 0.86, 0.69), specular * 0.95 + backlight);
        const sparkle = std.pow(grain, 28) * std.pow(diffuse, 8) * 0.8;
        let color = std.add(silver, warm);
        color = std.add(color, d.vec3f(sparkle + fresnel * 0.5));
        color = std.mix(color, s.tint, frost + 0.06);
        const alpha = mask * s.opacity * std.clamp(0.2 + h * 0.14 + edge * 0.5 + specular * 0.85 + backlight * 0.4 + sparkle * 0.3 + frost, 0, 0.98);
        // Premultiplied output is required by the WebGPU canvas compositor.
        return d.vec4f(std.mul(std.clamp(color, d.vec3f(0), d.vec3f(1)), alpha), alpha);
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
    const parseColor = doc.createElement('canvas').getContext('2d')!;
    root.device.lost.then(() => { if (!dead) { dead = true; onLost(); } });
    return {
      draw(heightMap, options, ratio) {
        if (dead) return;
        const { width, height } = heightMap;
        if (!texture || canvas.width !== width || canvas.height !== height) {
          texture?.destroy();
          canvas.width = width;
          canvas.height = height;
          texture = makeTexture(width, height);
          group = makeGroup(texture);
        }
        // Resolve arbitrary browser CSS colours outside the shader.
        parseColor.clearRect(0, 0, 1, 1);
        parseColor.fillStyle = options.color;
        parseColor.fillRect(0, 0, 1, 1);
        const rgb = parseColor.getImageData(0, 0, 1, 1).data;
        settings.write({ size: d.vec2f(width, height), ratio, glass: options.glass, opacity: options.opacity, pad: 0, tint: d.vec3f(rgb[0]! / 255, rgb[1]! / 255, rgb[2]! / 255) });
        texture.write(heightMap);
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
