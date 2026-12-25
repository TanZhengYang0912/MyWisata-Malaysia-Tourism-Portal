import type { Metadata } from 'next';
import type { TFunction } from 'i18next';
import Image from 'next/image';
import Link from 'next/link';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { CalendarDays, Package, ShieldCheck, Star, Store } from 'lucide-react';
import { getCachedOutletRatings, getCachedPublicVendorPage } from '@/lib/cache/catalogue-cache';
import { Badge } from '@/components/ui/badge';
import { ShareButton } from '@/components/shared/share-button';
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { voucherWindowFilters } from "@/lib/validation/postgrest-filter";
import { MerchantVouchers } from "@/components/customer/merchant-vouchers";
import { OutletChatButton } from "@/components/customer/outlet-chat-button";
import { ShopHeader, type ShopFact } from "@/components/customer/shop-header";
import { ShopProducts, ShopSearch } from "@/components/customer/shop-products";
import { CUSTOMER_ROW_CLASS, CustomerCardGrid, CustomerSectionHeader, CustomerStack } from "@/components/customer/customer-page-shell";
import { VendorEvents } from "@/components/customer/vendor-events";
import { VendorLocationList } from "@/components/customer/vendor-location-list";
import { buildVendorLocationRows, selectFeaturedVendorProducts } from '@/lib/customer/vendor-page';
import { toVendorCatalogueCard } from '@/lib/customer/product-catalogue';
import { getVendorVisual } from '@/lib/customer/vendor-visual';
import { productImageUrl } from '@/lib/storage/product-image';
import { isOptimizableImageUrl } from '@/lib/storage/optimizable-image';
import { formatDate } from '@/lib/i18n/format';
import { getRequestLocale, getServerTranslation } from '@/lib/i18n/server';
import { createServiceClient } from '@/lib/supabase/service';
import { readCachedPublicTranslationsFromSources } from '@/lib/content-translations/server';
import type { PublicTranslationResult } from '@/lib/content-translations/contract';
import { VendorReviewsList } from '@/components/customer/vendor-reviews-list';
import { LocalizedContent } from '@/components/customer/localized-content';
import { BRAND_NAME } from '@/lib/i18n/invariant-tokens';
import { selectEntityGallery } from '@/lib/customer/entity-media';
import { getMalaysiaDateInputValue } from '@/lib/datetime/date-input';
import { getCachedPublicPromotionCampaignsResult } from '@/lib/promotion-campaigns/public-cached';
import { vendorEvents } from '@/lib/promotion-campaigns/vendor-events';
import { serializeJsonLd } from '@/lib/seo/json-ld';

export const dynamic = 'force-dynamic';

type OutletOffer = { outlet_id: string; price: number; status: string };

type CatalogueProduct = {
  id: string;
  name: string;
  productType: string | null;
  requiresBooking: boolean;
  coverUrl: string | null;
  fromPrice: number;
  soldAt: Array<{ id: string; name: string; price: number }>;
  rating: number;
  reviews: number;
};

function formatBusinessType(value: string | null, t: TFunction) {
  if (!value) return t('ui.vendor.localExperiencePartner');
  const key = `ui.vendor.businessTypes.${value.replace(/-/g, '_')}`;
  const translated = t(key);
  return translated === key ? value.split(/[_-]/).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' & ') : translated;
}

// One read per request: generateMetadata and the page share it. The rows come from the 60 s public cache.
const getVendor = cache(async (vendorId: string) => {
  const rows = await getCachedPublicVendorPage(vendorId);
  if (!rows) return null;
  const { vendor, outlets, products, managedPlaces, vendorMedia, outletMedia, metricRows, reviewPage, reviewSummary } = rows;

  const vendorVisual = getVendorVisual({ name: vendor.name, coverUrl: vendor.cover_url, logoUrl: vendor.logo_url });
  const vendorGallery = selectEntityGallery(vendorMedia.map((row) => ({ url: row.url, altText: row.alt_text, mediaType: row.media_type, sortOrder: row.sort_order })), 3);
  const outletNames = new Map(outlets.map((outlet) => [outlet.id, outlet.name]));
  const productRows = products;
  const reviewMetrics = new Map((metricRows as { product_id: string; rating: number | string; reviews: number | string }[]).map((row) => [row.product_id, { rating: Number(row.rating), reviews: Number(row.reviews) }]));

  const catalogue = productRows.map((product) => {
    const offers = ((product.outlet_offers ?? []) as OutletOffer[]).filter((offer) => offer.status === 'active' && outletNames.has(offer.outlet_id) && offer.price != null && Number.isFinite(Number(offer.price)) && Number(offer.price) >= 0);
    const soldAt = offers.length
      ? offers.map((offer) => ({ id: offer.outlet_id, name: outletNames.get(offer.outlet_id)!, price: Number(offer.price) }))
      : product.outlet_id && outletNames.has(product.outlet_id) && product.base_price != null && Number.isFinite(Number(product.base_price)) && Number(product.base_price) >= 0
        ? [{ id: product.outlet_id, name: outletNames.get(product.outlet_id)!, price: Number(product.base_price) }]
        : [];
    const metric = reviewMetrics.get(product.id) ?? { rating: 0, reviews: 0 };
    return {
      id: product.id,
      name: product.name,
      productType: product.product_type as string | null,
      requiresBooking: Boolean(product.requires_booking),
      coverUrl: productImageUrl(product.cover_url as string | null),
      fromPrice: soldAt.length ? Math.min(...soldAt.map((entry) => entry.price)) : Number(product.base_price),
      soldAt,
      rating: metric.rating,
      reviews: metric.reviews,
    } satisfies CatalogueProduct;
  }).filter((product) => product.soldAt.length > 0);

  // Resolve vendor owner's chosen featured products
  const explicitFeaturedIds: string[] = Array.isArray(vendor.featured_product_ids) && vendor.featured_product_ids.length > 0
    ? vendor.featured_product_ids
    : productRows
      .filter((product) => Array.isArray(product.tags) && product.tags.some((tag: unknown) => tag === 'featured'))
      .map((product) => product.id);

  // The whole listing, featured products first and the rest by name.
  const featured = selectFeaturedVendorProducts(catalogue, catalogue.length, explicitFeaturedIds);
  const featuredIds = new Set(featured.map((product) => product.id));

  // One batched lookup for the location cards; outlets without reviews show none, and a failed read shows no ratings.
  const outletRatingEntries = await getCachedOutletRatings(outlets.map((outlet) => outlet.id).sort()).catch(() => null);
  const locations = buildVendorLocationRows({
    vendorId: vendor.id,
    vendorName: vendor.name,
    fallbackImageUrl: vendorVisual.coverUrl,
    outlets,
    outletMedia,
    managedPlaces,
    ratings: outletRatingEntries && new Map(outletRatingEntries),
  });

  return {
    vendor,
    vendorVisual,
    vendorGallery,
    locations,
    listing: [...featured, ...catalogue.filter((product) => !featuredIds.has(product.id)).sort((left, right) => left.name.localeCompare(right.name))],
    reviewSummary: { rating: reviewSummary.total ? reviewSummary.rating : null, reviews: reviewSummary.total },
    reviews: reviewPage.items,
    reviewRatingBuckets: reviewSummary.buckets,
  };
});

export async function generateMetadata({ params }: { params: Promise<{ vendorId: string }> }): Promise<Metadata> {
  const { vendorId } = await params;
  const result = await getVendor(vendorId);
  const { t } = await getServerTranslation('customer');
  if (!result) return { title: t('ui.vendor.notFound') };
  const baseDescription = result.vendor.description ?? t('ui.vendor.metadataDescription', { vendor: result.vendor.name });
  // Rating prefix for the WhatsApp/social preview card — reuses the exact
  // same weighted rating the page itself displays, never a fabricated
  // number (result.reviewSummary.rating is null with zero reviews).
  const description = result.reviewSummary.rating !== null ? `★ ${result.reviewSummary.rating.toFixed(1)} · ${baseDescription}` : baseDescription;
  const url = `${process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'}/customer/vendors/${vendorId}`;
  return { title: `${result.vendor.name} | ${BRAND_NAME}`, description, openGraph: { title: result.vendor.name, description, url, images: result.vendorVisual.coverUrl ? [{ url: result.vendorVisual.coverUrl }] : undefined } };
}

// Section targets land just below the customer header and the sticky section nav.
const sectionScroll = 'scroll-mt-[calc(var(--customer-header-h,4.25rem)+76px)]';

export default async function VendorBrandPage({ params }: { params: Promise<{ vendorId: string }> }) {
  const [result, publicEvents] = await Promise.all([getVendor((await params).vendorId), getCachedPublicPromotionCampaignsResult()]);
  if (!result) notFound();
  const [{ t }, locale] = await Promise.all([
    getServerTranslation('customer'),
    getRequestLocale().catch(() => 'en' as const),
  ]);
  const { vendor, vendorVisual, vendorGallery, locations, listing, reviewSummary, reviews, reviewRatingBuckets } = result;
  const windowFilters = voucherWindowFilters();
  const offers = await createServiceClient().from("vouchers")
    .select("id,code,name,voucher_type,buy_quantity,free_quantity,discount_value,min_spend,valid_until,max_uses,uses_count,reserved_uses")
    .eq("vendor_id", vendor.id).is("outlet_id", null).is("product_id", null)
    .eq("is_active", true).eq("is_claimable", true).eq("review_status", "approved").eq("vendor_review_status", "approved")
    .or(windowFilters.started).or(windowFilters.unexpired)
    .or(windowFilters.claimStarted).or(windowFilters.claimOpen)
    .order("created_at", { ascending: false }).limit(24);
  if (offers.error) console.error("Vendor voucher lookup failed", offers.error.code);
  const merchantVouchers = (offers.data ?? []).filter((row) => row.max_uses == null || row.uses_count + row.reserved_uses < row.max_uses).slice(0, 6);
  let initialReviewTranslations: Record<string, PublicTranslationResult> | undefined;
  let initialVendorTranslations: Record<string, PublicTranslationResult> | undefined;
  try {
    const productMap = new Map<string, string>();
    const outletMap = new Map<string, string>();
    for (const review of reviews) {
      if (review.productId && review.productName && !productMap.has(review.productId)) {
        productMap.set(review.productId, review.productName);
      }
      if (review.outletId && review.outletName && !outletMap.has(review.outletId)) {
        outletMap.set(review.outletId, review.outletName);
      }
    }
    const cached = await readCachedPublicTranslationsFromSources(createServiceClient(), locale, [
      {
        entityType: 'vendor' as const,
        entityId: vendor.id,
        fields: [
          { field: 'name' as const, sourceText: vendor.name },
          { field: 'description' as const, sourceText: vendor.description },
        ],
      },
      ...reviews.map((review) => ({
        entityType: 'review' as const,
        entityId: review.id,
        fields: [
          { field: 'title' as const, sourceText: review.title },
          { field: 'body' as const, sourceText: review.body },
        ],
      })),
      ...[...productMap.entries()].map(([productId, productName]) => ({
        entityType: 'product' as const,
        entityId: productId,
        fields: [{ field: 'name' as const, sourceText: productName }],
      })),
      ...[...outletMap.entries()].map(([outletId, outletName]) => ({
        entityType: 'outlet' as const,
        entityId: outletId,
        fields: [{ field: 'name' as const, sourceText: outletName }],
      })),
    ]);
    if (cached.size > 0) {
      const entries = Object.fromEntries(cached.entries());
      initialVendorTranslations = entries;
      if (reviews.length > 0) {
        initialReviewTranslations = entries;
      }
    }
  } catch {
    // Keep vendor page rendering when translation cache read is unavailable.
  }
  const vendorNameTranslation = initialVendorTranslations?.[`vendor:${vendor.id}:name`];
  const vendorDescriptionTranslation = initialVendorTranslations?.[`vendor:${vendor.id}:description`];
  const visibleVendorGallery = vendorGallery.filter((item) => item.url !== vendorVisual.coverUrl);
  const isEventVendor = vendor.kind === 'event';
  const events = vendorEvents(publicEvents.campaigns, vendor.id, getMalaysiaDateInputValue());
  const showEvents = isEventVendor || events.length > 0;
  const showOutlets = !isEventVendor && locations.length > 1;
  // Without reviews the section stays only when a shop has nothing but an empty product list.
  const showReviews = reviewSummary.reviews > 0 || (!showEvents && !showOutlets && listing.length === 0);
  // Outlet names and places are not on these cards, so they are not sent.
  const listingCards = listing.map((product) => toVendorCatalogueCard({
    ...product, vendorId: vendor.id, imageUrl: product.coverUrl, description: null,
    soldAt: product.soldAt.map((entry) => ({ ...entry, city: null, state: null, operatingHours: null })),
  }));
  const returnTo = `/customer/vendors/${vendor.id}`;
  const ratingFact: ShopFact = {
    icon: <Star />,
    label: t('ui.shop.facts.rating'),
    value: reviewSummary.rating !== null ? t('ui.shop.reviewCount', { count: reviewSummary.reviews, rating: reviewSummary.rating.toFixed(1) }) : t('ui.shop.noReviews'),
  };
  const joinedFact: ShopFact = {
    icon: <CalendarDays />,
    label: t('ui.shop.facts.joined'),
    value: formatDate(vendor.created_at, locale, { day: undefined, timeZone: 'Asia/Kuala_Lumpur' }),
  };
  const facts: ShopFact[] = isEventVendor ? [ratingFact, joinedFact] : [
    { icon: <Package />, label: t('ui.shop.facts.products'), value: listing.length },
    ratingFact,
    {
      icon: <Store />,
      label: t('ui.shop.facts.outlets'),
      value: locations.length === 1 ? <Link href={locations[0].href} className="underline underline-offset-4 hover:text-accent active:text-accent">1</Link> : locations.length,
    },
    joinedFact,
  ];
  const tabs = [
    showEvents && { id: 'events', label: t('ui.shop.events') },
    !isEventVendor && { id: 'products', label: t('ui.shop.products') },
    showOutlets && { id: 'outlets', label: t('ui.shop.outlets') },
    showReviews && { id: 'reviews', label: t('ui.shop.reviews') },
  ].filter((item): item is { id: string; label: string } => Boolean(item));
  const jsonLd = { '@context': 'https://schema.org', '@type': 'Organization', name: vendor.name, description: vendor.description, url: `${process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'}/customer/vendors/${vendor.id}` };

  return <main className="min-h-screen bg-background text-foreground">
    <div className={`${CUSTOMER_ROW_CLASS} flex items-center justify-between gap-4`}>
      <Breadcrumbs className="min-w-0" label={t('ui.place.breadcrumb')} items={[
        { label: t('navigation.home'), href: '/customer' },
        { label: t('navigation.search'), href: '/customer/vendors' },
        { label: <LocalizedContent entityType="vendor" entityId={vendor.id} field="name" sourceText={vendor.name} initialLocale={locale} initialResult={vendorNameTranslation} pollPending /> },
      ]} />
      <div className="-my-5 flex shrink-0"><ShareButton layout="menu" shareType="vendor" contentId={vendor.id} title={vendor.name} /></div>
    </div>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />

    {/* One plain block: the tab row sticks until this block ends. */}
    <div className="mx-auto max-w-7xl px-4 pb-12 pt-6 sm:px-6">
      {listing.length > 0 && !isEventVendor && <div className="mb-6"><ShopSearch placeholder={t('ui.shop.searchShop')} /></div>}
      <ShopHeader
        coverUrl={vendorVisual.coverUrl}
        logoUrl={vendorVisual.logoUrl}
        plainName={vendor.name}
        name={<LocalizedContent entityType="vendor" entityId={vendor.id} field="name" sourceText={vendor.name} initialLocale={locale} initialResult={vendorNameTranslation} pollPending />}
        meta={<>
          <Badge className="rounded-full bg-card px-2.5 text-primary"><ShieldCheck aria-hidden="true" />{t(isEventVendor ? 'ui.vendor.eventItems.eventPartner' : 'ui.labels.verifiedVendor')}</Badge>
          {!isEventVendor && <span>{formatBusinessType(vendor.business_type, t)}</span>}
        </>}
        about={vendor.description && <LocalizedContent entityType="vendor" entityId={vendor.id} field="description" sourceText={vendor.description} initialLocale={locale} initialResult={vendorDescriptionTranslation} pollPending />}
        facts={facts}
        phoneFacts={2}
        actions={!isEventVendor && locations.length > 0 && <OutletChatButton variant="onDark" outlets={locations.map(({ id, name, city }) => ({ id, name, city }))} />}
        tabs={tabs}
      />

      <CustomerStack gap="section">
        {showEvents && <VendorEvents events={events} vendorId={vendor.id} locale={locale} />}
        <MerchantVouchers vouchers={merchantVouchers} className="" />
        {!isEventVendor && <ShopProducts listings={listingCards} returnTo={returnTo} source="vendor" />}
        {showOutlets && (
          <section id="outlets" aria-labelledby="outlets-heading" className={sectionScroll}>
            {/* Other pages link to #locations. */}
            <span id="locations" aria-hidden="true" className={`block ${sectionScroll}`} />
            <CustomerSectionHeader id="outlets-heading" title={<>{t('ui.shop.outlets')}<span className="ml-2 font-sans text-[15px] font-medium text-muted-foreground">{locations.length}</span></>} />
            <VendorLocationList locations={locations} />
          </section>
        )}
        {visibleVendorGallery.length > 0 && (
          <section id="gallery" aria-labelledby="gallery-heading" className={sectionScroll}>
            <CustomerSectionHeader id="gallery-heading" title={t('ui.shop.gallery')} />
            <CustomerCardGrid className="grid-cols-2 lg:grid-cols-4">
              {visibleVendorGallery.map((item) => (
                <div key={item.url} className="relative aspect-[4/3] overflow-hidden rounded-[8px] bg-secondary">
                  <Image src={item.url} alt={item.alt || t('ui.vendor.galleryLabel', { vendor: vendor.name })} fill sizes="(min-width: 1280px) 300px, 50vw" unoptimized={!isOptimizableImageUrl(item.url)} className="object-cover" />
                </div>
              ))}
            </CustomerCardGrid>
          </section>
        )}
        {showReviews && (
          <section id="reviews" className={sectionScroll}>
            <VendorReviewsList
              reviews={reviews}
              ratingBuckets={reviewRatingBuckets}
              totalReviews={reviewSummary.reviews}
              rating={reviewSummary.rating}
              reviewsUrl={`/api/vendors/${vendor.id}/reviews`}
              returnTo={returnTo}
              initialContentLocale={locale}
              initialTranslations={initialReviewTranslations}
            />
          </section>
        )}
      </CustomerStack>
    </div>
  </main>;
}
