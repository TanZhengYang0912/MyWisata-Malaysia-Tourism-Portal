"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Accessibility, ChevronDown, Clock3, Mail, MapPin, Phone, Star, Store, Users } from "lucide-react";
import type { OperatingHours } from "@/backend/core/types";
import type { OutletPageRendererProps, OutletRendererOutlet, OutletRendererProduct } from "@/components/outlet/outlet-block-types";
import { CustomerSectionHeader, CustomerStack } from "@/components/customer/customer-page-shell";
import { LocalizedContent } from "@/components/customer/localized-content";
import { MerchantVouchers } from "@/components/customer/merchant-vouchers";
import { formatPeriods, formatSchedule, formatSpecialDate } from "@/components/customer/operating-hours-summary";
import { ShopHeader, type ShopFact } from "@/components/customer/shop-header";
import { ShopProducts } from "@/components/customer/shop-products";
import { useOutletOpenStatus, VendorLocationList } from "@/components/customer/vendor-location-list";
import { VendorReviewsList } from "@/components/customer/vendor-reviews-list";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/components/utils";
import { getOutletTaxonomyLabels } from "@/lib/customer/category-details";
import { DISPLAY_OPERATING_HOUR_WEEKDAYS, getUpcomingSpecialDays, isOperatingHoursOpenNow } from "@/lib/customer/operating-hours";
import type { ProductCatalogueCardData } from "@/lib/customer/product-catalogue";
import { localizeMalaysiaLocation } from "@/lib/i18n/malaysia-states";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";
import { productImageUrl } from "@/lib/storage/product-image";

// Section targets land just below the customer header and the sticky tab row.
const SECTION_SCROLL_CLASS = "scroll-mt-[calc(var(--customer-header-h,4.25rem)+76px)]";
const PANEL_CLASS = "min-w-0 rounded-2xl border border-border bg-card p-4 sm:p-6";
const PANEL_TITLE_CLASS = "trim-text font-[family-name:var(--font-display)] text-2xl font-bold text-foreground";

/** The same card data as OutletProductCard: one outlet's product, pinned to this outlet. */
function toListing(outlet: OutletRendererOutlet, product: OutletRendererProduct): ProductCatalogueCardData {
  return {
    id: product.id,
    vendorId: outlet.vendorId ?? "",
    name: product.name,
    description: product.description ?? null,
    vendorName: outlet.vendorName ?? undefined,
    productType: product.product_type ?? null,
    imageUrl: product.cover_url ? productImageUrl(product.cover_url) : null,
    requiresBooking: Boolean(product.requires_booking),
    rating: product.rating ?? 0,
    reviews: product.reviews ?? 0,
    ratingKnown: product.ratingKnown,
    sales: { outletCount: 1, fromPrice: Number(product.base_price) },
    pinnedOutletId: outlet.id,
  };
}

/**
 * The customer page of an outlet that is not a hotel. Without `shop` it is a vendor portal preview: no buttons and
 * nothing that needs a customer provider. `children` are the manager's own published blocks.
 */
export function OutletShop({ document, outlet, products = [], published = false, shop, children }: Pick<OutletPageRendererProps, "document" | "outlet" | "products" | "published" | "shop"> & { children?: ReactNode }) {
  const { t, i18n } = useTranslation("customer");
  const openStatus = useOutletOpenStatus();
  const [now, setNow] = useState<Date | null>(null);
  // Open now is worked out after mount, in the visitor's clock.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setNow(new Date()), []);

  const outletPath = `/customer/outlets/${outlet.id}`;
  const hours = outlet.operating_hours && typeof outlet.operating_hours === "object" ? outlet.operating_hours as OperatingHours : null;
  const openNow = now && hours ? isOperatingHoursOpenNow(hours, now) : null;
  const area = localizeMalaysiaLocation(outlet.city, outlet.state, t);
  // Many street addresses leave out the city.
  const isStreetOnly = Boolean(outlet.address && outlet.city && !outlet.address.toLowerCase().includes(outlet.city.toLowerCase()));
  const address = isStreetOnly ? `${outlet.address}, ${area}` : outlet.address || area;
  const mapHref = outlet.address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([outlet.name, outlet.address, outlet.city, outlet.state].filter(Boolean).join(", "))}`
    : null;
  const goodFor = getOutletTaxonomyLabels(outlet, t).map((item) => item.label);
  const goodToKnow = [
    outlet.wheelchair_accessible && t("ui.labels.wheelchairAccessible"),
    outlet.pet_friendly && t("ui.outlet.petFriendly"),
  ].filter(Boolean);
  const faqItems = (published ? document.blocks : [])
    .flatMap((block) => (block.type === "faq" ? block.faqItems ?? [] : []))
    .filter((item) => item.question.trim() && item.answer.trim());
  const photos = document.gallery;
  const hasOtherOutlets = Boolean(shop?.otherOutlets.length);

  const factRows: Array<ShopFact | false | "" | null | undefined> = [
    address && {
      icon: <MapPin />,
      label: t("ui.shop.facts.address"),
      value: <>{address}{mapHref && <> <a href={mapHref} target="_blank" rel="noreferrer" className="-my-2.5 inline-flex min-h-10 items-center whitespace-nowrap underline underline-offset-4">{t("ui.actions.getDirections")}</a></>}</>,
    },
    hours && {
      icon: <Clock3 />,
      label: t("ui.shop.facts.hours"),
      value: shop ? (
        <details className="group relative inline-block align-top">
          <summary className="-my-2.5 inline-flex min-h-10 cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
            <span>{openStatus(hours)}</span>
            <ChevronDown size={16} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <ul className="absolute left-0 top-full z-30 mt-3 w-64 max-w-[calc(100vw-8rem)] rounded-xl border border-border bg-card px-4 py-3 text-sm font-normal text-foreground shadow-lg">
            {DISPLAY_OPERATING_HOUR_WEEKDAYS.map((day) => (
              <li key={day} className="flex justify-between gap-4 py-1">
                <span>{t(`ui.labels.days.${day}`)}</span>
                <span className="text-right">{formatPeriods(hours, day, t("ui.operatingHours.closed"), t("ui.operatingHours.unavailable"), t("ui.operatingHours.allDay"))}</span>
              </li>
            ))}
            {getUpcomingSpecialDays(hours).map(({ date, schedule }) => (
              <li key={date} data-special-day={date} className="flex justify-between gap-4 py-1">
                <span>{formatSpecialDate(date, i18n.resolvedLanguage)}</span>
                <span className="text-right">{formatSchedule(schedule, t("ui.operatingHours.closed"), t("ui.operatingHours.unavailable"), t("ui.operatingHours.allDay"))}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : openStatus(hours),
    },
    shop && {
      icon: <Star />,
      label: t("ui.shop.facts.rating"),
      value: shop.rating ? t("ui.shop.reviewCount", { rating: shop.rating.value.toFixed(1), count: shop.rating.count }) : t("ui.shop.noReviews"),
    },
    outlet.phone && { icon: <Phone />, label: t("ui.shop.facts.phone"), value: <a href={`tel:${outlet.phone}`} className="-my-2.5 inline-flex min-h-10 items-center hover:underline">{outlet.phone}</a> },
    outlet.email && { icon: <Mail />, label: t("ui.shop.facts.email"), value: <a href={`mailto:${outlet.email}`} className="-my-2.5 inline-flex min-h-10 items-center break-all hover:underline">{outlet.email}</a> },
    goodFor.length > 0 && { icon: <Users />, label: t("ui.shop.facts.goodFor"), value: goodFor.join(", ") },
    goodToKnow.length > 0 && { icon: <Accessibility />, label: t("ui.shop.facts.goodToKnow"), value: goodToKnow.join(", ") },
  ];
  const facts = factRows.filter((fact): fact is ShopFact => Boolean(fact));

  const vendorLabel = outlet.vendorName && (
    <span className="line-clamp-1">
      {outlet.vendorId ? <LocalizedContent entityType="vendor" entityId={outlet.vendorId} field="name" sourceText={outlet.vendorName} pollPending /> : outlet.vendorName}
    </span>
  );

  return (
    <div className="mx-auto w-full max-w-7xl bg-background px-4 pb-12 pt-6 text-foreground sm:px-6">
      <ShopHeader
        coverUrl={document.hero.imageUrl || null}
        logoUrl={outlet.logoUrl ?? null}
        name={<LocalizedContent entityType="outlet" entityId={outlet.id} field="name" sourceText={outlet.name} pollPending />}
        plainName={outlet.name}
        meta={<>
          {vendorLabel && (outlet.vendorId
            ? <Link href={`/customer/vendors/${outlet.vendorId}`} className="-my-2.5 inline-flex min-h-10 min-w-0 items-center gap-1.5 hover:underline"><Store size={14} aria-hidden="true" className="shrink-0" />{vendorLabel}</Link>
            : vendorLabel)}
          {openNow !== null && (
            <Badge className={cn("rounded-full bg-card", openNow ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300")}>
              {t(openNow ? "ui.operatingHours.openNow" : "ui.operatingHours.closedNow")}
            </Badge>
          )}
        </>}
        facts={facts}
        actions={shop?.actions}
        tabs={shop ? [
          { id: "products", label: t("ui.shop.products") },
          { id: "reviews", label: t("ui.shop.reviews") },
          ...(hasOtherOutlets ? [{ id: "outlets", label: t("ui.shop.outlets") }] : []),
        ] : []}
      />
      <CustomerStack gap="section">
        {/* Managers' buttons link to #featured-products by default. */}
        <div id="featured-products" className={SECTION_SCROLL_CLASS}>
          <ShopProducts listings={products.map((product) => toListing(outlet, product))} returnTo={outletPath} readOnly={!shop} />
        </div>
        {shop && shop.claimableVouchers.length > 0 && <MerchantVouchers vouchers={shop.claimableVouchers} />}
        {(photos.length > 0 || faqItems.length > 0) && (
          <div className={cn("grid items-start gap-6", photos.length > 0 && faqItems.length > 0 && "lg:grid-cols-[7fr_5fr] lg:items-stretch")}>
            {photos.length > 0 && (
              <section aria-labelledby="outlet-gallery-title" className={PANEL_CLASS}>
                <h2 id="outlet-gallery-title" className={PANEL_TITLE_CLASS}>{t("ui.shop.gallery")}</h2>
                <div className={cn("mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3", !faqItems.length && "lg:grid-cols-4")}>
                  {photos.map((photo) => (
                    <div key={photo.url} className="relative aspect-[4/3] overflow-hidden rounded-[8px] bg-secondary">
                      <Image src={photo.url} alt={photo.alt || t("ui.outlet.galleryAlt", { outlet: outlet.name })} fill sizes="(min-width: 640px) 300px, 50vw" unoptimized={!isOptimizableImageUrl(photo.url)} loader={storageImageLoader(photo.url)} className="object-cover" />
                    </div>
                  ))}
                </div>
              </section>
            )}
            {faqItems.length > 0 && (
              <section aria-labelledby="outlet-faq-title" className={PANEL_CLASS}>
                <h2 id="outlet-faq-title" className={PANEL_TITLE_CLASS}>{t("ui.shop.faq")}</h2>
                {/* A row is 48px to touch: the letters plus this padding. The first row's padding is cancelled above it, and the last row's below it while closed. */}
                <div className="mt-6 divide-y divide-border text-[15px]">
                  {faqItems.map((item) => (
                    <details key={item.id} className="group first:-mt-[calc((3rem-1cap)/2)] last:not-open:-mb-[calc((3rem-1cap)/2)]">
                      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-[calc((3rem-1cap)/2)] font-semibold text-primary [&::-webkit-details-marker]:hidden">
                        <span className="trim-text min-w-0 break-words">{item.question}</span>
                        <ChevronDown size={16} aria-hidden="true" className="-my-1 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                      </summary>
                      <p className="whitespace-pre-line break-words pb-4 text-sm leading-6 text-muted-foreground">{item.answer}</p>
                    </details>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
        {children}
        {shop && (
          <section id="reviews" className={SECTION_SCROLL_CLASS}>
            <VendorReviewsList
              reviews={shop.reviews}
              ratingBuckets={shop.reviewBuckets}
              totalReviews={shop.rating?.count ?? 0}
              rating={shop.rating?.value ?? null}
              reviewsUrl={`/api/outlets/${outlet.id}/reviews`}
              returnTo={outletPath}
            />
          </section>
        )}
        {shop && hasOtherOutlets && (
          <section id="outlets" aria-labelledby="outlets-title" className={SECTION_SCROLL_CLASS}>
            <CustomerSectionHeader id="outlets-title" title={t("ui.shop.otherOutlets")} />
            <VendorLocationList locations={shop.otherOutlets} />
          </section>
        )}
      </CustomerStack>
    </div>
  );
}
