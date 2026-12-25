/** Marks a cover the studio filled in by itself, so a newer shop photo may still replace it. */
export const AUTO_COVER_ASSET_ID = 'shop:auto';

type StudioCover = { imageUrl?: string; assetId?: string };

/**
 * The cover customers see. A cover the manager chose wins; one the studio filled in follows the shop photos,
 * and so does a shop photo that has since been removed from the library.
 */
export function resolveOutletCover(hero: StudioCover, libraryUrls: readonly string[], fallback?: string): string | undefined {
  const removedFromLibrary = Boolean(hero.assetId?.startsWith('shop:')) && libraryUrls.length > 0 && !libraryUrls.includes(hero.imageUrl ?? '');
  const isChosen = Boolean(hero.imageUrl) && hero.assetId !== AUTO_COVER_ASSET_ID && !removedFromLibrary;
  return (isChosen ? hero.imageUrl : libraryUrls[0]) || hero.imageUrl || fallback;
}
