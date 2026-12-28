import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CUSTOMER_ROW_CLASS } from "@/components/customer/customer-page-shell";
import { ShopSearch } from "@/components/customer/shop-products";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { selectPublicDocument } from "@/lib/vendor/outlet-page-persistence";
import { getOutletProductIds } from "@/backend/domains/catalogue";
import { addDays, buildPublicOutletProfile, resolveStaySearch, stayNightStartsAt, firstStayDay, getActiveDefaultOutletVariant, getOutletAvailableStock, getOutletVariantPrice, relationOne, selectFullOutletMenu } from "@/lib/customer/outlet-shop";
import { OutletPageRenderer } from "@/components/outlet/outlet-page-renderer";
import { voucherWindowFilters, voucherOutletFilter } from "@/lib/validation/postgrest-filter";
import type { OutletRendererVoucher } from "@/components/outlet/outlet-block-types";
import { ShareButton } from "@/components/shared/share-button";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { OutletChatButton } from "@/components/customer/outlet-chat-button";
import { LocalizedContent } from "@/components/customer/localized-content";
import { getServerTranslation } from "@/lib/i18n/server";
import { productImageUrl } from "@/lib/storage/product-image";
import { BRAND_NAME } from "@/lib/i18n/invariant-tokens";
import { shopTrail } from "@/lib/customer/breadcrumbs";
import { OutletShortName } from "@/components/outlet/outlet-header";
import { selectEntityGallery, selectOutletCover, selectOutletPhotos, type EntityMediaRow } from "@/lib/customer/entity-media";
import { serializeJsonLd } from "@/lib/seo/json-ld";
import { isHotelOutlet } from "@/lib/customer/hotel-outlet";
import { readRoomDetails } from "@/lib/customer/room-details";
import { getReviewRatingSummary, getScopeRatingSummaries, getScopedReviewPage } from "@/backend/domains/vendor-reviews";
import { unitPrice } from "@/backend/core/helpers";
import type { Activity, OperatingHours, PriceRule } from "@/backend/core/types";
import { getCachedOutletRatings, getCachedPublicVendorPage } from "@/lib/cache/catalogue-cache";
import { buildVendorLocationRows } from "@/lib/customer/vendor-page";
import { getVendorVisual } from "@/lib/customer/vendor-visual";
import { loadBadgeLabels } from "@/lib/outlet-badge-labels";
import type { VendorLocationRow } from "@/components/customer/vendor-location-list";


const PUBLIC_OUTLET_SELECT = "id,vendor_id,name,address,city,state,country,phone,email,operating_hours,wheelchair_accessible,pet_friendly,check_in_time,check_out_time,stay_policies,hotel_about,amenity_codes,badge_slugs,accommodation_type_slugs,vendors!outlets_vendor_id_fkey(id,name,logo_url)";
const PUBLIC_OUTLET_SELECT_WITHOUT_TAXONOMY = PUBLIC_OUTLET_SELECT.replace(",badge_slugs,accommodation_type_slugs", "");

type PublicOutletRow = {
  id: string;
  vendor_id: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  operating_hours: OperatingHours | null;
  check_in_time: string | null;
  check_out_time: string | null;
  stay_policies: string | null;
  hotel_about: string | null;
  amenity_codes: string[] | null;
  badge_slugs?: string[] | null;
  accommodation_type_slugs?: string[] | null;
  vendors: { id: string; name: string | null; logo_url: string | null } | { id: string; name: string | null; logo_url: string | null }[] | null;
};

type PublicOutletQueryResult = {
  data: PublicOutletRow | null;
  error: { code?: string; message?: string } | null;
};

function isMissingOutletTaxonomy(error: { code?: string; message?: string } | null | undefined) {
  return (error?.code === "42703" || error?.code === "PGRST204")
    && Boolean(error.message?.includes("badge_slugs") || error.message?.includes("accommodation_type_slugs"));
}

async function selectPublicOutlet(db: Awaited<ReturnType<typeof createClient>>, outletId: string, vendorId?: string) {
  const query = async (columns: string): Promise<PublicOutletQueryResult> => {
    let builder = db.from("outlets").select(columns).eq("id", outletId).eq("status", "active").eq("review_status", "approved");
    if (vendorId) builder = builder.eq("vendor_id", vendorId);
    const result = await builder.maybeSingle();
    return result as unknown as PublicOutletQueryResult;
  };
  const result = await query(PUBLIC_OUTLET_SELECT);
  if (isMissingOutletTaxonomy(result.error)) return query(PUBLIC_OUTLET_SELECT_WITHOUT_TAXONOMY);
  return result;
}

/** Read from the raw row: selectPublicDocument fills an unpublished page with default blocks. */
function hasPublishedBlocks(publishedDocument: unknown): boolean {
  const blocks = (publishedDocument as { blocks?: unknown } | null | undefined)?.blocks;
  return Array.isArray(blocks) && blocks.length > 0;
}

/** The vendor's other outlets, from the vendor page's shared 60 s entries. The page works without them. */
async function readOtherOutlets(vendorId: string, outletId: string): Promise<VendorLocationRow[]> {
  try {
    const rows = await getCachedPublicVendorPage(vendorId);
    if (!rows) return [];
    const ratings = await getCachedOutletRatings(rows.outlets.map((row) => row.id).sort()).catch(() => null);
    return buildVendorLocationRows({
      vendorId,
      vendorName: rows.vendor.name,
      fallbackImageUrl: getVendorVisual({ name: rows.vendor.name, coverUrl: rows.vendor.cover_url, logoUrl: rows.vendor.logo_url }).coverUrl,
      outlets: rows.outlets,
      outletMedia: rows.outletMedia,
      managedPlaces: rows.managedPlaces,
      ratings: ratings && new Map(ratings),
    }).filter((row) => row.id !== outletId);
  } catch (error) {
    console.error("Other outlets unavailable", error);
    return [];
  }
}

export interface PublicOutletRouteProps {
  params: Promise<{ vendorId?: string; outletId: string }>;
  searchParams?: Promise<{ checkin?: string; checkout?: string; rooms?: string; adults?: string }>;
}

async function getPublicOutletPage(outletId: string, vendorId?: string) {
  const db = await createClient();
  const { data: outlet } = await selectPublicOutlet(db, outletId, vendorId);
  const [{ data: page }, { data: outlets }, { data: media }] = await Promise.all([
    db.from("public_outlet_pages").select("*").eq("outlet_id", outletId).maybeSingle(),
    db.from("outlets").select("id,name").eq("vendor_id", outlet?.vendor_id ?? "").eq("status", "active").eq("review_status", "approved").order("name"),
    db.from("media_assets").select("url,alt_text,media_type,sort_order").eq("outlet_id", outletId).is("product_id", null).order("sort_order"),
  ]);
  const entityRows = ((media || []) as Array<{ url: string; alt_text: string | null; media_type: string | null; sort_order: number | null }>).map((row): EntityMediaRow => ({ url: row.url, altText: row.alt_text, mediaType: row.media_type, sortOrder: row.sort_order }));
  const gallery = selectEntityGallery(entityRows, 3);
  return { outlet, page, outlets: outlets || [], gallery: gallery.length ? gallery : selectEntityGallery(entityRows) };
}

export async function buildPublicOutletMetadata({ params }: PublicOutletRouteProps): Promise<Metadata> {
  const { outletId, vendorId } = await params;
  const { outlet, page, gallery } = await getPublicOutletPage(outletId, vendorId);
  const { t } = await getServerTranslation("customer");
  if (!outlet) return { title: t("ui.outletPage.notFound") };
  const document = selectPublicDocument(page || {});
  const vendor = relationOne(outlet.vendors);

  const isPublished = Boolean(page?.published_document);
  // Only a published cover beside sample photos depends on the outlet being a hotel.
  const isHotel = isPublished && Boolean(document.hero.imageUrl) && gallery.length > 0 && await isHotelOutlet(await createClient(), outletId);
  const coverUrl = selectOutletCover({ isHotel, isPublished, document, samplePhotos: gallery });

  // Hotel metadata uses the same accommodation-only aggregate as its review section.
  const reviewSummary = await getReviewRatingSummary("outlet_accommodation", outletId, createServiceClient());
  const rating = reviewSummary.total > 0 ? reviewSummary.rating : null;
  const baseDescription = document.seoDescription || t("ui.outletPage.metaDescription", { name: outlet.name });
  const description = rating !== null ? `★ ${rating.toFixed(1)} · ${baseDescription}` : baseDescription;
  const url = `${process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"}/customer/outlets/${outletId}`;

  return {
    title: document.seoTitle || `${outlet.name}${vendor ? ` — ${vendor.name}` : ""} | ${BRAND_NAME}`,
    description,
    openGraph: {
      title: document.seoTitle || outlet.name,
      description,
      url,
      images: coverUrl ? [{ url: coverUrl }] : undefined,
    },
  };
}

export async function renderPublicOutletPage({ params, searchParams }: PublicOutletRouteProps) {
  const { outletId, vendorId: expectedVendorId } = await params;
  const search = (await searchParams) ?? {};
  const { outlet, page, outlets, gallery } = await getPublicOutletPage(outletId, expectedVendorId);
  if (!outlet) notFound();
  const vendorId = outlet.vendor_id;
  const { t, locale } = await getServerTranslation("customer");

  const document = selectPublicDocument(page || {});
  const published = hasPublishedBlocks(page?.published_document);
  const vendor = relationOne(outlet.vendors);
  const profile = buildPublicOutletProfile({
    outletName: outlet.name,
    vendorName: vendor?.name,
    address: outlet.address,
    city: outlet.city,
    state: outlet.state,
    country: outlet.country,
    phone: outlet.phone,
    email: outlet.email,
    operatingHours: outlet.operating_hours,
    introTitle: t("ui.outletPage.introTitle"),
    introBody: t("ui.outletPage.introBody", { vendor: vendor?.name || outlet.name, city: outlet.city || t("ui.labels.malaysia") }),
  });
  const publicOutlet = {
    ...outlet,
    vendorId: vendor?.id || vendorId,
    vendorName: vendor?.name ?? null,
    address: profile.address,
    city: profile.city,
    state: profile.state,
    country: profile.country,
    phone: profile.phone,
    email: profile.email,
    operating_hours: profile.operatingHours,
    badgeSlugs: outlet.badge_slugs ?? [],
    accommodationTypeSlugs: outlet.accommodation_type_slugs ?? [],
    // The vendor's logo, so its product, vendor and outlet pages all show the same one.
    logoUrl: getVendorVisual({ name: vendor?.name ?? outlet.name, logoUrl: vendor?.logo_url }).logoUrl,
  };
  const availableGallery = gallery.length ? gallery : document.gallery;
  const publicDocument = {
    ...document,
    hero: {
      ...document.hero,
      title:
        document.hero.title === "Discover this outlet" || !document.hero.title.trim()
          ? t("ui.outletPage.heroTitle")
          : document.hero.title,
      body:
        document.hero.body === "Discover local food, culture and experiences from this outlet."
          ? profile.introBody
          : document.hero.body,
    },
    blocks: document.blocks.map((block) =>
      block.type === "intro"
        ? { ...block, title: block.title === "Welcome to this outlet" ? profile.introTitle : block.title, body: block.body || profile.introBody }
        : block
    ),
  };

  const db = await createClient();
  const sellable = await getOutletProductIds(db, outletId);
  const sellableIds = [...sellable];
  const sellableSet = new Set(sellableIds);
  const featuredIds = publicDocument.featuredIds.filter((id) => sellableSet.has(id));
  const [{ data: products }, { data: offers }, { data: slots }, { data: priceRuleRows, error: priceRulesError }] = sellableIds.length
    ? await Promise.all([
        db.from("products").select("id,name,description,base_price,requires_booking,cover_url,product_type,outlet_id,attributes,categories(name,slug),product_variants(id,name,price_offset,is_default,is_active,inventory(outlet_id,quantity,reserved))").eq("status", "active").eq("review_status", "approved").in("id", sellableIds),
        db.from("outlet_offers").select("product_id,price").eq("outlet_id", outletId).eq("status", "active").in("product_id", sellableIds),
        db.from("booking_slots").select("id,product_id,starts_at,status").in("product_id", sellableIds).eq("outlet_id", outletId).eq("status", "available").gt("starts_at", new Date().toISOString()).order("starts_at"),
        db.from("price_rules").select("id,product_id,outlet_id,rule_type,label,multiplier,fixed_amount,valid_from,valid_until,min_quantity,bundle_product_ids,priority,created_at,is_active").in("product_id", sellableIds).eq("is_active", true).or(voucherOutletFilter(outlet.id)),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [], error: null }];
  if (priceRulesError) console.error("Outlet price rules lookup failed", priceRulesError.code);
  const rulesByProduct = new Map<string, PriceRule[]>();
  for (const rule of priceRuleRows || []) {
    const list = rulesByProduct.get(rule.product_id) ?? [];
    list.push({
      id: rule.id,
      productId: rule.product_id,
      outletId: rule.outlet_id ?? undefined,
      ruleType: rule.rule_type as PriceRule["ruleType"],
      label: rule.label ?? undefined,
      multiplier: rule.multiplier === null ? undefined : Number(rule.multiplier),
      fixedAmount: rule.fixed_amount === null ? undefined : Number(rule.fixed_amount),
      validFrom: rule.valid_from ?? undefined,
      validUntil: rule.valid_until ?? undefined,
      minQuantity: rule.min_quantity ?? undefined,
      bundleProductIds: rule.bundle_product_ids ?? undefined,
      priority: Number(rule.priority ?? 0),
      createdAt: rule.created_at ?? undefined,
      isActive: Boolean(rule.is_active),
    });
    rulesByProduct.set(rule.product_id, list);
  }
  const pricingNow = new Date();
  const offerPriceByProduct = new Map((offers || []).map((offer) => [offer.product_id, Number(offer.price)]));
  const firstSlotByProduct = new Map<string, string>();
  for (const slot of slots || []) if (!firstSlotByProduct.has(slot.product_id)) firstSlotByProduct.set(slot.product_id, slot.id);
  const STAY_SLUG = "accommodation";
  const stayIds = (products || []).filter((p) => relationOne(p.categories)?.slug === STAY_SLUG).map((p) => p.id);
  const isHotel = stayIds.length > 0;
  const isPublished = Boolean(page?.published_document);
  const heroImageUrl = selectOutletCover({ isHotel, isPublished, document, samplePhotos: gallery });
  const visibleGallery = selectOutletPhotos({ isHotel, isPublished, managerPhotos: document.gallery, samplePhotos: availableGallery }).filter((item) => item.url !== heroImageUrl);
  const windowFilters = voucherWindowFilters();
  // A hotel's reviews are its rooms' reviews; any other outlet shows those of every product.
  const [badgeLabels, reviewPage, reviewSummary, otherOutlets, voucherQuery] = await Promise.all([
    loadBadgeLabels(publicOutlet.badgeSlugs, locale),
    getScopedReviewPage("outlet", outletId, { page: 1, pageSize: 6, productCategorySlug: isHotel ? STAY_SLUG : undefined }, db),
    getReviewRatingSummary(isHotel ? "outlet_accommodation" : "outlet", outletId, createServiceClient()),
    !isHotel && outlets.length > 1 ? readOtherOutlets(vendorId, outletId) : [],
    db
      .from("vouchers")
      .select("id,outlet_id,product_id,code,name,voucher_type,buy_quantity,free_quantity,discount_value,min_spend,valid_from,valid_until,max_uses,uses_count,reserved_uses,is_claimable,claim_from,claim_until,is_active,review_status,vendor_review_status")
      .eq("vendor_id", vendorId)
      .or(voucherOutletFilter(outlet.id))
      .or(windowFilters.started)
      .or(windowFilters.unexpired)
      .eq("vendor_review_status", "approved")
      .eq("is_active", true)
      .eq("review_status", "approved")
      .order("created_at", { ascending: false }).limit(48),
  ]);
  const nowMs = Date.now();
  if (voucherQuery.error) console.error("Outlet voucher lookup failed", voucherQuery.error.code);
  const eligibleVouchers: OutletRendererVoucher[] = (voucherQuery.data || [])
    .filter((row) => {
      if (row.product_id && !sellableIds.includes(row.product_id)) return false;
      if (row.outlet_id && row.outlet_id !== outletId) return false;
      if (row.vendor_review_status === "pending" || row.vendor_review_status === "rejected") return false;
      if (row.valid_from && new Date(row.valid_from).getTime() > nowMs) return false;
      if (row.valid_until && new Date(row.valid_until).getTime() < nowMs) return false;
      if (row.max_uses && Number(row.uses_count || 0) + Number(row.reserved_uses || 0) >= Number(row.max_uses)) return false;
      return true;
    })
    .map((row): OutletRendererVoucher => {
      const discountVal = Number(row.discount_value);
      const minSpendVal = Number(row.min_spend);
      return {
        id: row.id,
        code: row.code ?? "",
        name: row.name ?? row.code ?? "",
        voucher_type: row.voucher_type ?? null,
        discount_value: Number.isFinite(discountVal) ? discountVal : null,
        min_spend: Number.isFinite(minSpendVal) ? minSpendVal : null,
        valid_until: row.valid_until ?? null,
      };
    });
  const publicVouchers = eligibleVouchers.slice(0, 6);
  const claimable = new Set((voucherQuery.data ?? []).filter((row) => row.is_claimable
    && (!row.claim_from || Date.parse(row.claim_from) <= nowMs) && (!row.claim_until || Date.parse(row.claim_until) > nowMs)).map((row) => row.id));
  const claimableVouchers = eligibleVouchers.filter((row) => claimable.has(row.id)).slice(0, 6);
  const stay = resolveStaySearch(search, firstStayDay(nowMs));
  const nightDays = Array.from({ length: stay.nights }, (_, k) => addDays(stay.checkIn, k));
  const nightSlots = stayIds.length
    ? (await db.from("booking_slots").select("id,product_id,starts_at,capacity,booked,status,price_override").in("product_id", stayIds).eq("outlet_id", outletId).in("starts_at", nightDays.map(stayNightStartsAt))).data || []
    : [];
  const [{ data: amenityRows }, { data: roomPhotoRows }] = stayIds.length
    ? await Promise.all([
        db.from("hotel_amenities").select("code,label_en,label_ms,label_zh,icon,sort_order").eq("is_active", true).order("sort_order"),
        db.from("media_assets").select("product_id,url,sort_order").in("product_id", stayIds).order("sort_order"),
      ])
    : [{ data: [] }, { data: [] }];
  const amenityLabel = (row: { label_en: string; label_ms: string; label_zh: string }) => (locale === "ms" ? row.label_ms : locale === "zh-CN" ? row.label_zh : row.label_en);
  const hotelAmenities = (amenityRows || [])
    .filter((row) => (outlet.amenity_codes ?? []).includes(row.code))
    .map((row) => ({ code: row.code, label: amenityLabel(row), icon: row.icon }));
  const stayByProduct = new Map(stayIds.map((id) => {
    const nights = nightDays.map((day) => nightSlots.find((s) => s.product_id === id && Date.parse(s.starts_at) === Date.parse(stayNightStartsAt(day))));
    const left = Math.min(...nights.map((s) => (s && s.status === "available" ? Math.max(Number(s.capacity) - Number(s.booked), 0) : 0)));
    return [id, { left, checkInSlotId: nights[0]?.id ?? null, overrides: nights.map((s) => (s?.price_override == null ? null : Number(s.price_override))) }];
  }));
  // One batched lookup for the menu cards' ratings; products without reviews show none.
  const productRatings = await getScopeRatingSummaries("product", (products || []).map((product) => product.id), createServiceClient()).catch((error: unknown) => {
    console.error("Outlet product ratings unavailable", error);
    return null;
  });
  const menuProducts = selectFullOutletMenu(
    (products || []).map((product) => {
      const variants = product.product_variants || [];
      const outletScopedVariant = product.requires_booking || product.product_type === "digital" ? undefined : outletId;
      const purchaseVariant = getActiveDefaultOutletVariant(variants, outletScopedVariant);
      const availableStock = outletScopedVariant ? getOutletAvailableStock(variants, outletId) : undefined;
      const outletPrice = offerPriceByProduct.get(product.id) ?? Number(product.base_price);
      const variantId = purchaseVariant?.id ?? "default";
      const baseWithVariant = getOutletVariantPrice(outletPrice, purchaseVariant?.price_offset);
      const productRules = stayByProduct.has(product.id) ? undefined : rulesByProduct.get(product.id);
      const effectivePrice = productRules?.length
        ? unitPrice({
            id: product.id,
            outletId: outlet.id,
            price: outletPrice,
            variants: [{ id: variantId, label: purchaseVariant?.name ?? "Standard", priceDelta: Number(purchaseVariant?.price_offset ?? 0) }],
            priceRules: productRules,
          } as Activity, variantId, 1, pricingNow, [product.id])
        : baseWithVariant;
      return {
        id: product.id,
        name: product.name,
        description: product.description,
        base_price: effectivePrice,
        category: relationOne(product.categories)?.name ?? null,
        category_slug: relationOne(product.categories)?.slug ?? null,
        ...(stayByProduct.has(product.id) && {
          stay: {
            total: stayByProduct.get(product.id)!.overrides.reduce<number>((sum, o) => sum + (o ?? getOutletVariantPrice(outletPrice, purchaseVariant?.price_offset)), 0),
            left: stayByProduct.get(product.id)!.left,
            checkInSlotId: stayByProduct.get(product.id)!.checkInSlotId,
            details: readRoomDetails(product.attributes),
            photos: [productImageUrl(product.cover_url), ...(roomPhotoRows || []).filter((row) => row.product_id === product.id).map((row) => row.url)]
              .filter((url, index, all): url is string => Boolean(url) && all.indexOf(url) === index),
          },
        }),
        product_type: product.product_type,
        requires_booking: product.requires_booking,
        cover_url: productImageUrl(product.cover_url),
        outlet_id: outletId,
        variant_id: purchaseVariant?.id ?? null,
        variant_label: purchaseVariant?.name ?? null,
        first_available_slot_id: firstSlotByProduct.get(product.id) ?? null,
        available_stock: availableStock,
        rating: productRatings?.get(product.id)?.value ?? 0,
        reviews: productRatings?.get(product.id)?.count ?? 0,
        ratingKnown: productRatings !== null,
      };
    }),
    featuredIds
  );

  const stayOutlet = {
    ...publicOutlet,
    badgeLabels,
    // Without a street address the profile makes one up from the city; the page then shows the city only.
    address: outlet.address?.trim() || null,
    ...(stayIds.length && {
      stay: {
        ...stay,
        checkInTime: outlet.check_in_time?.slice(0, 5) ?? null,
        checkOutTime: outlet.check_out_time?.slice(0, 5) ?? null,
        policies: outlet.stay_policies ?? null,
        about: outlet.hotel_about ?? null,
        amenities: hotelAmenities,
        reviews: reviewSummary.total,
        rating: reviewSummary.rating,
      },
    }),
  };

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: outlet.name,
    description: publicDocument.seoDescription || profile.introBody,
    ...(profile.phone ? { telephone: profile.phone } : {}),
    ...(profile.email ? { email: profile.email } : {}),
    address: { "@type": "PostalAddress", streetAddress: profile.address, addressLocality: profile.city, addressRegion: profile.state, addressCountry: profile.country === "Malaysia" ? "MY" : profile.country },
    url: `${process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"}/customer/outlets/${outlet.id}`,
  };

  return (
    <main className="theme-light min-h-screen bg-background text-foreground">
      <div className={`${CUSTOMER_ROW_CLASS} flex items-center justify-between gap-4`}>
        <Breadcrumbs className="min-w-0" label={t("ui.place.breadcrumb")} items={shopTrail({
          home: t("navigation.home"),
          explore: t("navigation.explore"),
          vendor: vendor?.name ? { id: vendorId, name: vendor.name, label: <LocalizedContent entityType="vendor" entityId={vendorId} field="name" sourceText={vendor.name} pollPending /> } : null,
          outlet: { id: outlet.id, name: outlet.name, label: <OutletShortName id={outlet.id} name={outlet.name} vendorName={vendor?.name} /> },
        })} />
        <div className="-my-5 flex shrink-0"><ShareButton layout="menu" shareType="outlet" contentId={outlet.id} title={outlet.name} /></div>
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />
      {!isHotel && menuProducts.length > 0 && <div className="mx-auto max-w-7xl px-4 pt-6 sm:px-6"><ShopSearch placeholder={t("ui.shop.searchOutlet")} /></div>}
      <OutletPageRenderer
        document={{ ...publicDocument, gallery: visibleGallery, hero: { ...publicDocument.hero, imageUrl: heroImageUrl } }}
        outlet={stayOutlet}
        products={menuProducts}
        vouchers={publicVouchers}
        published={published}
        shop={{
          claimableVouchers,
          actions: <OutletChatButton variant="onDark" outlets={[{ id: outlet.id, name: outlet.name }]} />,
          rating: reviewSummary.total > 0 ? { value: reviewSummary.rating, count: reviewSummary.total } : null,
          reviews: reviewPage.items,
          reviewBuckets: reviewSummary.buckets,
          otherOutlets,
        }}
        mode="public"
      />
    </main>
  );
}
