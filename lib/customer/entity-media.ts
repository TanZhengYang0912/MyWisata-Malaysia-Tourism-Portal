import type { GalleryItem } from "@/lib/vendor/outlet-page-schema";
import { vendorImageUrl } from "@/lib/storage/vendor-image";
import { resolveOutletCover } from "@/lib/vendor/outlet-cover";

export type EntityMediaRow = {
  url: string;
  altText?: string | null;
  mediaType?: string | null;
  sortOrder?: number | null;
  contentHash?: string | null;
};

/**
 * Keep public entity galleries deterministic: gallery media only, ordered by
 * the owner's sort order, with duplicate URLs removed before rendering.
 */
export function selectEntityGallery(rows: readonly EntityMediaRow[], minimum = 0): GalleryItem[] {
  const seen = new Set<string>();
  const gallery = [...rows]
    .filter((row) => (row.mediaType === "gallery" || row.mediaType === "image") && row.sortOrder !== -1 && !row.altText?.toLowerCase().includes(" logo") && row.url.trim())
    .sort((left, right) => (left.sortOrder ?? 0) - (right.sortOrder ?? 0))
    .filter((row) => {
      const url = row.url.trim();
      if (seen.has(url)) return false;
      seen.add(url);
      return true;
    })
    .map((row) => ({ url: vendorImageUrl(row.url.trim()) || row.url.trim(), ...(row.altText?.trim() ? { alt: row.altText.trim() } : {}) }));

  return gallery.length >= minimum ? gallery : [];
}

/** A shop's published page replaces its sample photos as a whole. An approved hotel profile writes the sample rows, so those always win there. */
export function selectOutletPhotos({ isHotel, isPublished, managerPhotos, samplePhotos }: {
  isHotel: boolean;
  isPublished: boolean;
  managerPhotos: GalleryItem[];
  samplePhotos: GalleryItem[];
}): GalleryItem[] {
  return !isHotel && isPublished && managerPhotos.length ? managerPhotos : samplePhotos;
}

/** A shop's published cover wins unless the studio filled it in; an unpublished page never supplies one. A hotel's approved photo comes first. */
export function selectOutletCover({ isHotel, isPublished, document, samplePhotos }: {
  isHotel: boolean;
  isPublished: boolean;
  document: { hero: { imageUrl?: string; assetId?: string }; gallery: GalleryItem[] };
  samplePhotos: GalleryItem[];
}): string | undefined {
  const samplePhoto = samplePhotos[0]?.url;
  if (isHotel) return samplePhoto || document.hero.imageUrl || document.gallery[0]?.url;
  if (!isPublished) return samplePhoto;
  return resolveOutletCover(document.hero, samplePhotos.map((photo) => photo.url), document.gallery[0]?.url);
}

/** A gallery is valid only when every slide has a non-empty content hash. */
export function hasUniqueGalleryContent(rows: readonly EntityMediaRow[]): boolean {
  const galleryRows = rows.filter((row) => (row.mediaType === "gallery" || row.mediaType === "image") && row.sortOrder !== -1 && !row.altText?.toLowerCase().includes(" logo"));
  if (!galleryRows.length) return true;
  const hashes = galleryRows.map((row) => row.contentHash?.trim() || null);
  return hashes.every(Boolean) && new Set(hashes).size === hashes.length;
}
