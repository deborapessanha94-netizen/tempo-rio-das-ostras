export type InstagramFormat = 'story' | 'post';

export function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.closePath();
}

export function formatNowBrt(): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());
}

/**
 * Returns the maximum crisp integer/fractional scale factor safe within the
 * browser's canvas pixel and dimension limits (protecting iOS Safari's ~16.7 MP cap).
 */
export function getSafeCanvasExportScale(
  logicalW: number,
  logicalH: number,
  desiredScale = 1.5
): number {
  const isIos =
    typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const maxDim = isIos ? 4096 : 8192;
  const maxPixels = isIos ? 15_500_000 : 24_000_000;

  const candidates = Array.from(
    new Set([desiredScale, 3, 2.5, 2, 1.5, 1.25, 1].filter((s) => s > 0 && s <= desiredScale))
  ).sort((a, b) => b - a);

  for (const factor of candidates) {
    const w = Math.round(logicalW * factor);
    const h = Math.round(logicalH * factor);
    if (w <= maxDim && h <= maxDim && w * h <= maxPixels) {
      return factor;
    }
  }
  return 1;
}

/**
 * Creates a high-resolution offscreen canvas pre-scaled to `desiredScale` (clamped to
 * safe browser limits) with high-quality image resampling enabled.
 */
export function createHiResExportCanvas(
  logicalW: number,
  logicalH: number,
  desiredScale = 1.5
): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  scale: number;
  widthPx: number;
  heightPx: number;
} {
  const scale = getSafeCanvasExportScale(logicalW, logicalH, desiredScale);
  const widthPx = Math.round(logicalW * scale);
  const heightPx = Math.round(logicalH * scale);

  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexto Canvas 2D indisponível.');

  if (scale !== 1) {
    ctx.scale(scale, scale);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  return { canvas, ctx, scale, widthPx, heightPx };
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), 'image/png', 1.0);
    } catch {
      resolve(null);
    }
  });
}

export async function exportCanvasToPngDownload(
  canvas: HTMLCanvasElement,
  filename: string
): Promise<string> {
  let blob = await canvasToPngBlob(canvas);

  // Defensive fallback if an ultra-high-res buffer exceeds device GPU memory
  if (!blob) {
    const downscaled = document.createElement('canvas');
    downscaled.width = Math.max(1080, Math.round(canvas.width * 0.67));
    downscaled.height = Math.max(1080, Math.round(canvas.height * 0.67));
    const dCtx = downscaled.getContext('2d');
    if (dCtx) {
      dCtx.imageSmoothingEnabled = true;
      dCtx.imageSmoothingQuality = 'high';
      dCtx.drawImage(canvas, 0, 0, downscaled.width, downscaled.height);
      blob = await canvasToPngBlob(downscaled);
    }
  }

  if (!blob) {
    throw new Error('Falha ao gerar PNG.');
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);

  return filename;
}
