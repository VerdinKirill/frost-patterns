/** Copy the public canvas's placement, fade and melt mask to a decorative sibling. */
export function syncOverlay(canvas: HTMLCanvasElement, layer: HTMLElement, style: CSSStyleDeclaration): void {
  Object.assign(layer.style, {
    position: style.position === 'fixed' ? 'fixed' : 'absolute',
    left: `${canvas.offsetLeft + canvas.clientLeft}px`,
    top: `${canvas.offsetTop + canvas.clientTop}px`,
    width: style.width,
    height: style.height,
    boxSizing: style.boxSizing,
    pointerEvents: 'none',
    zIndex: style.zIndex,
    opacity: style.opacity,
    visibility: style.visibility,
    transform: style.transform,
    transformOrigin: style.transformOrigin,
    borderRadius: style.borderRadius,
    clipPath: style.clipPath,
    filter: style.filter,
    maskImage: style.maskImage,
    maskSize: style.maskSize,
    maskPosition: style.maskPosition,
    maskRepeat: style.maskRepeat,
    display: style.display === 'none' || canvas.hidden ? 'none' : 'block',
  });
}
