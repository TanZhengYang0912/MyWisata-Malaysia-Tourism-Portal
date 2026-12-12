import type { OutletPageDocument } from '@/lib/vendor/outlet-page-schema';

export const HOTEL_MAX_PHOTOS = 20;

export type HotelPhotoAction =
  | { type: 'SET_COVER'; index: number }
  | { type: 'REORDER'; fromIndex: number; toIndex: number }
  | { type: 'ADD'; urls: string[] }
  | { type: 'REPLACE'; index: number; url: string }
  | { type: 'DELETE'; index: number };

/**
 * Atomic single-source-of-truth photo gallery reducer.
 * Invariant: `photos[0]` is ALWAYS the Cover photo. Setting any photo as cover
 * moves it to index 0; deleting index 0 automatically promotes the next photo.
 */
export function reduceHotelPhotos(photos: string[], action: HotelPhotoAction): string[] {
  switch (action.type) {
    case 'SET_COVER': {
      const { index } = action;
      if (index <= 0 || index >= photos.length) return photos;
      const target = photos[index];
      return [target, ...photos.slice(0, index), ...photos.slice(index + 1)];
    }
    case 'REORDER': {
      const { fromIndex, toIndex } = action;
      if (
        fromIndex === toIndex
        || fromIndex < 0
        || toIndex < 0
        || fromIndex >= photos.length
        || toIndex >= photos.length
      ) {
        return photos;
      }
      const next = [...photos];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    }
    case 'ADD': {
      if (!action.urls.length) return photos;
      const existing = new Set(photos);
      const uniqueNew = action.urls.filter((url) => Boolean(url) && !existing.has(url));
      return [...photos, ...uniqueNew].slice(0, HOTEL_MAX_PHOTOS);
    }
    case 'REPLACE': {
      const { index, url } = action;
      if (!url || index < 0 || index >= photos.length) return photos;
      return photos.map((item, i) => (i === index ? url : item));
    }
    case 'DELETE': {
      const { index } = action;
      if (index < 0 || index >= photos.length) return photos;
      return [...photos.slice(0, index), ...photos.slice(index + 1)];
    }
  }
}

/**
 * Determines the Zero-Orphan-Hole upload slot presentation for a 4-column desktop grid:
 * - `empty` (`n === 0`): full-width dashed dropzone
 * - `inline-tile` (`0 < n < 20 && n % 4 !== 0`): inline 4:3 dashed tile inside the grid
 * - `compact-strip` (`n > 0 && n < 20 && n % 4 === 0`): full-width 44px drop strip below grid (never a lonely 1/4 box!)
 * - `full` (`n >= 20`): no upload slot
 */
export type PhotoUploadSlotVariant = 'empty' | 'inline-tile' | 'compact-strip' | 'full';

export function getPhotoUploadSlotVariant(photoCount: number, maxPhotos = HOTEL_MAX_PHOTOS): PhotoUploadSlotVariant {
  if (photoCount <= 0) return 'empty';
  if (photoCount >= maxPhotos) return 'full';
  return photoCount % 4 === 0 ? 'compact-strip' : 'inline-tile';
}

/**
 * Counts how many Studio blocks/surfaces/hero reference a Shop photo URL so
 * deleting a referenced Shop photo displays an explicit impact warning.
 */
export function countStudioPhotoReferences(
  document: OutletPageDocument | null | undefined,
  photoUrl: string,
): number {
  if (!document || !photoUrl) return 0;
  let count = 0;
  if (document.hero.imageUrl === photoUrl || document.hero.surface?.photoUrl === photoUrl) {
    count += 1;
  }
  for (const block of document.blocks) {
    if (
      block.imageUrl === photoUrl
      || block.image === photoUrl
      || block.surface?.photoUrl === photoUrl
    ) {
      count += 1;
    }
  }
  if (document.gallery.some((item) => item.url === photoUrl)) {
    count += 1;
  }
  return count;
}
