"use client";

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { MapPin, Star } from "lucide-react";
import type { OutletPageRendererProps, OutletRendererOutlet, OutletRendererProduct } from "@/components/outlet/outlet-block-types";
import { OutletFaq } from "@/components/outlet/outlet-faq";
import { SECTION_SCROLL_CLASS, useOutletHeader } from "@/components/outlet/outlet-header";
import { CustomerSectionHeader, CustomerStack } from "@/components/customer/customer-page-shell";
import { LocalizedContent } from "@/components/customer/localized-content";
import { MerchantVouchers } from "@/components/customer/merchant-vouchers";
import { PhotoGallery } from "@/components/customer/photo-gallery";
import { ShopHeader, type ShopFact } from "@/components/customer/shop-header";
import { ShopProducts } from "@/components/customer/shop-products";
import { VendorLocationList } from "@/components/customer/vendor-location-list";
import { VendorReviewsList } from "@/components/customer/vendor-reviews-list";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/components/utils";
import { buildOutletFaq, getPublishedFaqItems } from "@/lib/customer/outlet-faq";
import type { ProductCatalogueCardData } from "@/lib/customer/product-catalogue";
import { productImageUrl } from "@/lib/storage/product-image";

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

function bookingNeed(products: OutletRendererProduct[]) {
  if (!products.length) return undefined;
  if (products.every((product) => product.requires_booking)) return "all";
  return products.some((product) => product.requires_booking) ? "some" : "none";
}

/**
 * The customer page of an outlet that is not a hotel. Without `shop` it is a vendor portal preview: no buttons and
 * nothing that needs a customer provider. `children` are the manager's own published blocks.
 */
export function OutletShop({ document, outlet, products = [], published = false, shop, children }: Pick<OutletPageRendererProps, "document" | "outlet" | "products" | "published" | "shop"> & { children?: ReactNode }) {
  const { t } = useTranslation("customer");
  const { address, mapHref, hoursText, openNow, vendorLink, facts } = useOutletHeader(outlet, shop);

  const outletPath = `/customer/outlets/${outlet.id}`;
  const publishedFaq = getPublishedFaqItems(document.blocks, published);
  const faqItems = publishedFaq.length ? publishedFaq : buildOutletFaq({
    kind: "shop",
    hoursText,
    address,
    phone: outlet.phone,
    // A preview answers as the customer page will.
    canChat: !shop || Boolean(shop.actions),
    booking: bookingNeed(products),
    hasPickup: products.some((product) => !product.requires_booking && product.product_type !== "digital"),
  }, t);
  const photos = document.gallery;
  const hasOtherOutlets = Boolean(shop?.otherOutlets.length);

  const factRows: Array<ShopFact | false | "" | null> = [
    address && {
      icon: <MapPin />,
      label: t("ui.shop.facts.address"),
      value: <>{address}{outlet.address && <> <a href={mapHref} target="_blank" rel="noreferrer" className="-my-2.5 inline-flex min-h-10 items-center whitespace-nowrap underline underline-offset-4">{t("ui.actions.getDirections")}</a></>}</>,
    },
    facts.hours,
    facts.rating ?? (shop ? { icon: <Star />, label: t("ui.shop.facts.rating"), value: t("ui.shop.noReviews") } : null),
    facts.phone,
    facts.email,
    facts.goodFor,
    facts.goodToKnow,
  ];

  return (
    <div className="mx-auto w-full max-w-7xl bg-background px-4 pb-12 pt-6 text-foreground sm:px-6">
      <ShopHeader
        coverUrl={document.hero.imageUrl || null}
        logoUrl={outlet.logoUrl ?? null}
        name={<LocalizedContent entityType="outlet" entityId={outlet.id} field="name" sourceText={outlet.name} pollPending />}
        plainName={outlet.name}
        vendorName={outlet.vendorName}
        meta={<>
          {vendorLink}
          {openNow !== null && (
            <Badge className={cn("rounded-full bg-card", openNow ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300")}>
              {t(openNow ? "ui.operatingHours.openNow" : "ui.operatingHours.closedNow")}
            </Badge>
          )}
        </>}
        facts={factRows.filter((fact): fact is ShopFact => Boolean(fact))}
        actions={shop?.actions}
        tabs={shop ? [
          { id: "products", label: t("ui.shop.products") },
          ...(photos.length > 0 ? [{ id: "gallery", label: t("ui.shop.gallery") }] : []),
          ...(faqItems.length > 0 ? [{ id: "faq", label: t("ui.shop.faq") }] : []),
          { id: "reviews", label: t("ui.shop.reviews") },
        ] : []}
      />
      <CustomerStack gap="section">
        {/* Managers' buttons link to #featured-products by default. */}
        <div id="featured-products" className={SECTION_SCROLL_CLASS}>
          <ShopProducts listings={products.map((product) => toListing(outlet, product))} returnTo={outletPath} readOnly={!shop} />
        </div>
        {shop && shop.claimableVouchers.length > 0 && <MerchantVouchers vouchers={shop.claimableVouchers} className="" />}
        {photos.length > 0 && <div id="gallery" className={SECTION_SCROLL_CLASS}><PhotoGallery photos={photos} alt={t("ui.outlet.galleryAlt", { outlet: outlet.name })} titleId="outlet-gallery-title" readOnly={!shop} /></div>}
        {faqItems.length > 0 && <div id="faq" className={SECTION_SCROLL_CLASS}><OutletFaq items={faqItems} /></div>}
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
