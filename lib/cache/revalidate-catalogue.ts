import { revalidateTag } from 'next/cache';

export const PUBLIC_CATALOGUE_TAGS = {
  activities: 'activities',
  outlets: 'outlets',
  vendors: 'vendors',
  vendorMedia: 'vendor-media',
  promotions: 'promotions',
} as const;

export function revalidatePublicCatalogue(scopes: {
  activities?: boolean;
  outlets?: boolean;
  vendors?: boolean;
  vendorMedia?: boolean;
  promotions?: boolean;
}) {
  const tags: string[] = [];
  if (scopes.activities) tags.push(PUBLIC_CATALOGUE_TAGS.activities);
  if (scopes.outlets) tags.push(PUBLIC_CATALOGUE_TAGS.outlets);
  if (scopes.vendors) tags.push(PUBLIC_CATALOGUE_TAGS.vendors);
  if (scopes.vendorMedia) tags.push(PUBLIC_CATALOGUE_TAGS.vendorMedia);
  if (scopes.promotions) tags.push(PUBLIC_CATALOGUE_TAGS.promotions);
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch {
      // Ignore outside Next.js request/cache lifecycle (e.g. direct unit tests).
    }
  }
}
