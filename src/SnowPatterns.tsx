'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, type CSSProperties } from 'react';
import { createSnowPatterns, type SnowPatternsController, type SnowPatternsOptions } from './core/index.js';

export interface SnowPatternsProps extends SnowPatternsOptions {
  /** absolute: nearest positioned ancestor; fixed: viewport. Default absolute. */
  position?: 'absolute' | 'fixed';
  className?: string;
  style?: CSSProperties;
  /** Suspend growth; the already formed ice remains visible. Default false. */
  paused?: boolean;
}

/** Decorative overlay with no focus target or intercepted clicks. */
export const SnowPatterns = forwardRef<SnowPatternsController, SnowPatternsProps>(function SnowPatterns(
  { position = 'absolute', className, style, paused = false, coverage, quality, renderer, thickness, density, curl, lineWidth, glass, backdropBlur, snow, fog, seed, color, opacity, animate, duration, sides, pixelRatio, respectReducedMotion, onComplete }, ref,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controller = useRef<SnowPatternsController | null>(null);
  const completionCallback = useRef(onComplete);
  completionCallback.current = onComplete;
  const stableOnComplete = useRef(() => completionCallback.current?.());
  // A scalar key prevents an inline sides array from rebuilding the drawing
  // during unrelated parent renders.
  const sidesKey = sides?.join(',');
  const initialOptions = useRef<SnowPatternsOptions>({});
  const options = { coverage, quality, renderer, thickness, density, curl, lineWidth, glass, backdropBlur, snow, fog, seed, color, opacity, animate, duration, sides, pixelRatio, respectReducedMotion, onComplete: stableOnComplete.current };
  initialOptions.current = options;

  useImperativeHandle(ref, () => ({
    play: () => controller.current?.play(),
    pause: () => controller.current?.pause(),
    replay: () => controller.current?.replay(),
    update: next => controller.current?.update(next),
    destroy: () => controller.current?.destroy(),
  }), []);

  useEffect(() => {
    if (!canvasRef.current) return;
    const instance = createSnowPatterns(canvasRef.current, initialOptions.current);
    controller.current = instance;
    return () => { instance.destroy(); controller.current = null; };
  }, []);

  useEffect(() => {
    controller.current?.update(initialOptions.current);
  }, [coverage, quality, renderer, thickness, density, curl, lineWidth, glass, backdropBlur, snow, fog, seed, color, opacity, animate, duration, sidesKey, pixelRatio, respectReducedMotion]);

  useEffect(() => {
    if (paused) controller.current?.pause();
    else controller.current?.play();
  }, [paused]);

  return <canvas
    ref={canvasRef}
    className={className}
    aria-hidden="true"
    style={{ ...style, position, inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
  />;
});
