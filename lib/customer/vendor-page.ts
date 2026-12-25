import type { ComputedActivity, OperatingHours } from "@/backend/core/types";
import { buildActivityPath } from "@/lib/customer/navigation-context";
import { orderProductCatalogue } from '@/lib/customer/product-catalogue';
import { selectEntityGallery } from '@/lib/customer/entity-media';
import { resolveOutletImage } from '@/lib/outlet-images';
// Types only: this file is used on both the server and the client.
import type { getCachedPublicVendorPage } from '@/lib/cache/catalogue-cache';
import type { VendorLocationRow } from '@/components/customer/vendor-location-list';

type PublicVendorPage = NonNullable<Awaited<ReturnType<typeof getCachedPublicVendorPage>>>;

export interface VendorReviewMetric {
  rating: number;
  reviews: number;
}

export interface FeaturedVendorProduct {
  id: string;
  name: string;
  coverUrl: string | null;
  soldAt: Array<{ id: string }>;
}

export function summarizeVendorReviews(metrics: VendorReviewMetric[]) {
  const reviews = metrics.reduce((total, metric) => total + metric.reviews, 0);
  if (reviews === 0) return { rating: null, reviews: 0 };

  const weightedRating = metrics.reduce((total, metric) => total + metric.rating * metric.reviews, 0) / reviews;
  return { rating: Math.round(weightedRating * 10) / 10, reviews };
}

export function selectFeaturedVendorProducts<T extends FeaturedVendorProduct>(
  products: T[],
  limit = 4,
  featuredProductIds?: string[] | null,
) {
  return orderProductCatalogue(products, featuredProductIds ?? []).slice(0, Math.max(0, limit));
}

const VENDOR_PRODUCT_TYPE_KEYS: Record<string, string> = {
  activity: 'ui.vendor.productTypes.activity',
  experience: 'ui.vendor.productTypes.experience',
  food: 'ui.vendor.productTypes.food',
  digital: 'ui.vendor.productTypes.digital',
  product: 'ui.vendor.productTypes.product',
  retail: 'ui.vendor.productTypes.product',
  service: 'ui.vendor.productTypes.service',
  accommodation: 'categories.accommodation',
};

/** Translation key (customer namespace) for a stored product type. */
export function getVendorProductTypeLabelKey(productType: string | null | undefined) {
  return VENDOR_PRODUCT_TYPE_KEYS[productType || ''] ?? 'ui.vendor.productTypes.other';
}
export type VendorProductCardData = {
  id: string;
  vendorId: string;
  name: string;
  description: string | null;
  productType: string | null;
  imageUrl: string | null;
  fromPrice: number;
  requiresBooking: boolean;
  rating: number;
  reviews: number;
  soldAt: Array<{ id: string; name: string; price: number; city: string | null; state: string | null; operatingHours: OperatingHours | null }>;
};

export function vendorProductDetailHref(productId: string, vendorId: string, outletId?: string) {
  const outletQuery = outletId ? `&outletId=${encodeURIComponent(outletId)}` : "";
  return `/customer/products/${productId}?source=vendor${outletQuery}&returnTo=${encodeURIComponent(`/customer/vendors/${vendorId}`)}`;
}

/** A vendor card's three most-reviewed listings, as drawer thumbnails. */
export function popularVendorProducts(activities: ComputedActivity[], vendorId: string) {
  const seen = new Set<string>();
  return activities
    .filter((activity) => activity.outlet.vendorId === vendorId && !seen.has(activity.id) && seen.add(activity.id))
    .sort((left, right) => right.reviews - left.reviews || right.rating - left.rating)
    .slice(0, 3)
    .map((activity) => ({ id: activity.id, name: activity.name, imageUrl: activity.image || null, href: buildActivityPath(activity.id) }));
}

/** The outlet cards of a vendor. ratings: null means the lookup failed, so the cards show none instead of claiming no reviews. */
export function buildVendorLocationRows({ vendorId, vendorName, fallbackImageUrl, outlets, outletMedia, managedPlaces, ratings }: Pick<PublicVendorPage, 'outlets' | 'outletMedia' | 'managedPlaces'> & {
  vendorId: string;
  vendorName: string;
  fallbackImageUrl: string | null;
  ratings: Map<string, { value: number; count: number }> | null;
}): VendorLocationRow[] {
  const managedPlaceImages = managedPlaces.map((place) => ({ name: place.name, imageUrl: place.image_url }));
  return outlets.map((outlet) => {
    const outletPage = Array.isArray(outlet.outlet_pages) ? outlet.outlet_pages[0] : outlet.outlet_pages;
    const [ownPhoto] = selectEntityGallery(outletMedia
      .filter((row) => row.outlet_id === outlet.id)
      .map((row) => ({ url: row.url, altText: row.alt_text, mediaType: row.media_type, sortOrder: row.sort_order })));
    return {
      id: outlet.id,
      name: outlet.name,
      vendorId,
      vendorName,
      city: outlet.city,
      state: outlet.state,
      imageUrl: ownPhoto?.url ?? resolveOutletImage({ outletName: outlet.name, outletHeroUrl: outletPage?.hero_url, managedPlaceImages }) ?? fallbackImageUrl,
      rating: ratings ? ratings.get(outlet.id) ?? null : undefined,
      operatingHours: outlet.operating_hours as OperatingHours | null,
      href: `/customer/outlets/${outlet.id}`,
    };
  });
}
