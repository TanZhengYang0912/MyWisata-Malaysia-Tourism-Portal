/**
 * Recommended upload shapes. Customer pages frame photos with `object-cover`, so a photo of
 * another shape is trimmed automatically; cropping at upload lets the uploader choose what
 * stays in frame. See Docs/plans/2026-10-24-0134-image-aspect-crop.md.
 */
export type ImageShape = 'photo' | 'square' | 'cover' | 'banner';

export const IMAGE_SHAPES: Record<ImageShape, { ratio: number; label: string; example: string }> = {
  photo: { ratio: 4 / 3, label: '4:3', example: '1600×1200' },
  square: { ratio: 1, label: '1:1', example: '800×800' },
  cover: { ratio: 3 / 2, label: '3:2', example: '1800×1200' },
  banner: { ratio: 16 / 9, label: '16:9', example: '1920×1080' },
};

// Phone cameras and exports are rarely exact; within 2% no visible trimming happens.
const SHAPE_TOLERANCE = 0.02;
const MAX_LONG_SIDE = 2000;

export function needsCrop(width: number, height: number, shape: ImageShape): boolean {
  if (!(width > 0 && height > 0)) return false;
  const ratio = IMAGE_SHAPES[shape].ratio;
  return Math.abs(width / height - ratio) / ratio > SHAPE_TOLERANCE;
}

/** Output pixel size for a cropped area, scaled down so the long side is at most 2000 px. */
export function croppedOutputSize(area: { width: number; height: number }): { width: number; height: number } {
  const scale = Math.min(1, MAX_LONG_SIDE / Math.max(area.width, area.height));
  return { width: Math.max(1, Math.round(area.width * scale)), height: Math.max(1, Math.round(area.height * scale)) };
}

/** Keeps PNG and WebP (transparency, size); everything else becomes JPEG. */
export function croppedOutputType(type: string): 'image/png' | 'image/webp' | 'image/jpeg' {
  return type === 'image/png' || type === 'image/webp' ? type : 'image/jpeg';
}

export function croppedFileName(name: string, type: ReturnType<typeof croppedOutputType>): string {
  const extension = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
  const base = name.replace(/\.[^./\\]+$/, '') || 'photo';
  return `${base}.${extension}`;
}

export type ImageCropArea = { x: number; y: number; width: number; height: number };

const EDGE_ROUNDING_TOLERANCE_PX = 2;

/**
 * Clamp tiny sub-pixel / Math.round edge overshoots (up to 2 px) emitted by
 * react-easy-crop back inside `[0, imageWidth] x [0, imageHeight]`. Larger
 * out-of-bounds regions are left untouched so validation still rejects them.
 */
export function clampCropAreaToBounds(
  area: ImageCropArea,
  imageWidth: number,
  imageHeight: number,
): ImageCropArea {
  if (
    !(imageWidth > 0 && imageHeight > 0)
    || ![area.x, area.y, area.width, area.height].every(Number.isFinite)
    || area.x < -EDGE_ROUNDING_TOLERANCE_PX
    || area.y < -EDGE_ROUNDING_TOLERANCE_PX
    || area.x + area.width > imageWidth + EDGE_ROUNDING_TOLERANCE_PX
    || area.y + area.height > imageHeight + EDGE_ROUNDING_TOLERANCE_PX
  ) {
    return area;
  }
  const x = Math.min(imageWidth, Math.max(0, Math.round(area.x)));
  const y = Math.min(imageHeight, Math.max(0, Math.round(area.y)));
  const width = Math.max(1, Math.min(imageWidth - x, Math.round(area.width)));
  const height = Math.max(1, Math.min(imageHeight - y, Math.round(area.height)));
  return { x, y, width, height };
}

/**
 * Compute separated front/back initial crop boxes (in 0..100 percentages) so
 * stacked or side-by-side combined card photos open already zoomed inside
 * distinct halves instead of forcing a 1x full-width overlap.
 */
export function computeTwoSideInitialCropPercentages(
  imageWidth: number,
  imageHeight: number,
  cardAspect: number,
): { front: ImageCropArea; back: ImageCropArea } {
  if (!(imageWidth > 0 && imageHeight > 0 && cardAspect > 0)) {
    return {
      front: { x: 10, y: 4, width: 80, height: 42 },
      back: { x: 10, y: 54, width: 80, height: 42 },
    };
  }
  // Very wide images hold cards side-by-side; otherwise assume top/bottom stacked.
  if (imageWidth / imageHeight >= cardAspect * 1.4) {
    let widthPx = 0.44 * imageWidth;
    let heightPx = widthPx / cardAspect;
    if (heightPx > 0.92 * imageHeight) {
      heightPx = 0.92 * imageHeight;
      widthPx = heightPx * cardAspect;
    }
    const widthPct = (widthPx / imageWidth) * 100;
    const heightPct = (heightPx / imageHeight) * 100;
    const y = (100 - heightPct) / 2;
    return {
      front: { x: Math.max(2, (48 - widthPct) / 2), y, width: widthPct, height: heightPct },
      back: { x: Math.min(98 - widthPct, 52 + (48 - widthPct) / 2), y, width: widthPct, height: heightPct },
    };
  }
  let heightPx = 0.44 * imageHeight;
  let widthPx = heightPx * cardAspect;
  if (widthPx > 0.92 * imageWidth) {
    widthPx = 0.92 * imageWidth;
    heightPx = widthPx / cardAspect;
  }
  const widthPct = (widthPx / imageWidth) * 100;
  const heightPct = (heightPx / imageHeight) * 100;
  const x = (100 - widthPct) / 2;
  return {
    front: { x, y: Math.max(2, (48 - heightPct) / 2), width: widthPct, height: heightPct },
    back: { x, y: Math.min(98 - heightPct, 52 + (48 - heightPct) / 2), width: widthPct, height: heightPct },
  };
}

export function isValidNonOverlappingCropPair(first: ImageCropArea, second: ImageCropArea, imageWidth: number, imageHeight: number): boolean {
  const validArea = (area: ImageCropArea) => [area.x, area.y, area.width, area.height].every(Number.isFinite)
    && area.x >= 0 && area.y >= 0 && area.width > 0 && area.height > 0
    && area.x + area.width <= imageWidth && area.y + area.height <= imageHeight;
  if (!(imageWidth > 0 && imageHeight > 0) || !validArea(first) || !validArea(second)) return false;
  const overlapWidth = Math.max(0, Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x));
  const overlapHeight = Math.max(0, Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y));
  return overlapWidth === 0 || overlapHeight === 0;
}
