type OverlayProperty = 'position' | 'left' | 'top' | 'width' | 'height' | 'boxSizing' | 'pointerEvents'
  | 'zIndex' | 'opacity' | 'visibility' | 'transform' | 'transformOrigin' | 'borderRadius' | 'clipPath'
  | 'filter' | 'maskImage' | 'maskSize' | 'maskPosition' | 'maskRepeat' | 'display';
export type OverlayStyle = Pick<CSSStyleDeclaration, OverlayProperty>;

/** Read layout once, before writing any sibling's styles. */
export function readOverlay(canvas: HTMLCanvasElement, style = canvas.ownerDocument.defaultView!.getComputedStyle(canvas)): OverlayStyle {
  return {
    position: style.position === 'fixed' ? 'fixed' : 'absolute',
    left: `${canvas.offsetLeft + canvas.clientLeft}px`,
    top: `${canvas.offsetTop + canvas.clientTop}px`,
    width: style.width, height: style.height, boxSizing: style.boxSizing, pointerEvents: 'none',
    zIndex: style.zIndex, opacity: style.opacity, visibility: style.visibility,
    transform: style.transform, transformOrigin: style.transformOrigin, borderRadius: style.borderRadius,
    clipPath: style.clipPath, filter: style.filter, maskImage: style.maskImage, maskSize: style.maskSize,
    maskPosition: style.maskPosition, maskRepeat: style.maskRepeat,
    display: style.display === 'none' || canvas.hidden ? 'none' : 'block',
  };
}

/** The backdrop owns its mask; never clear it before installing the next image. */
export function syncOverlay(layer: HTMLElement, style: OverlayStyle, copyMask = true): void {
  for (const key of Object.keys(style) as OverlayProperty[]) {
    if (!copyMask && key.startsWith('mask')) continue;
    if (layer.style[key] !== style[key]) layer.style[key] = style[key];
  }
}
