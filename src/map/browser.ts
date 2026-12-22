/**
 * Browser quirks. Firefox repaints transformed SVG subtrees every frame;
 * Chromium usually compositor-scales a cached raster instead.
 */

export const IS_FIREFOX =
  typeof navigator !== 'undefined' && /Firefox\//i.test(navigator.userAgent);

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode SVG image'));
    img.src = url;
  });
}

/** Draw one SVG element to a JPEG data URL (Gecko-friendly bitmap). */
export async function rasterizeSvgElement(svg: SVGSVGElement, jpegQuality = 0.88): Promise<string> {
  const w = svg.width.baseVal.value;
  const h = svg.height.baseVal.value;
  const xml = new XMLSerializer().serializeToString(svg);
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = await loadImage(url);
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', jpegQuality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Stack several same-size SVG layers into one bitmap (bottom → top). */
export async function rasterizeSvgStack(svgs: SVGSVGElement[], jpegQuality = 0.88): Promise<string> {
  const w = svgs[0].width.baseVal.value;
  const h = svgs[0].height.baseVal.value;
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const svg of svgs) {
    const xml = new XMLSerializer().serializeToString(svg);
    const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      const img = await loadImage(url);
      ctx.drawImage(img, 0, 0, w, h);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return canvas.toDataURL('image/jpeg', jpegQuality);
}
