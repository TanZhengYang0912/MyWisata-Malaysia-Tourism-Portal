"use client";

import { useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ImageOff } from "lucide-react";
import { useOptionalWishlist, useWishlist } from "@/components/providers/wishlist";
import { SaveToggleButton } from "@/components/customer/save-toggle-button";
import { ShareButton } from "@/components/shared/share-button";
import { ReferencePrice } from "@/components/shared/reference-price";
import { CardFrame, CardRating } from "@/components/customer/card-frame";
import type { ComputedActivity, DiscoveryPropertySummary } from "@/backend/core/types";
import { canonicalCategorySlug } from "@/lib/customer/discovery-categories";
import { getOutletShopHref } from "@/lib/customer/shop-navigation";
import { buildActivityPath, buildProductPath } from "@/lib/customer/navigation-context";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { LocalizedContent } from "@/components/customer/localized-content";
import { ProductSaveButton } from "@/components/customer/product-save-button";
import type { VendorProductCardData } from "@/lib/customer/vendor-page";
import { toVendorCatalogueCard, type ProductCatalogueCardData } from "@/lib/customer/product-catalogue";
import { localizeMalaysiaLocation } from "@/lib/i18n/malaysia-states";

type ActivityCardItem = ComputedActivity & {
  sponsorship?: { placementId: string; label: "Sponsored" } | null;
  property?: DiscoveryPropertySummary;
};

type DiscoveryCardProps = { activity: ActivityCardItem; returnTo?: string; outletId?: string; source?: string; onSponsoredClick?: () => void };
type VendorListingProps = { vendorListing: VendorProductCardData; returnTo: string; vendorName?: string };
type CatalogueProductCardProps = { listing: ProductCatalogueCardData; returnTo: string; source?: "home" | "vendor"; onSponsoredClick?: () => void;
  /** The "vendor · place" line and the share button; a shop's own page leaves both out. */
  showSeller?: boolean;
  /** Place among the shop's three most reviewed products. */
  rank?: 1 | 2 | 3;
};

const PRICE_CLASS = "text-base font-bold tabular-nums text-primary";

/** "From" (only when several outlets sell it) and the price; hotels add "/ night". No "/ person". A zero price reads "Free". */
export function CardPrice({ amount, from, perNight }: { amount: number; from?: boolean; perNight?: boolean }) {
  const { t } = useTranslation("customer");
  return (
    <span className="text-muted-foreground">
      {from && <>{t("ui.vendor.from")} </>}
      {amount === 0 && !from && !perNight
        ? <span className={PRICE_CLASS}>{t("ui.placeActivity.free")}</span>
        : <ReferencePrice amountMYR={amount} className={PRICE_CLASS} />}
      {perNight && <> {t("common:format.rate", { unit: t("ui.labels.night") })}</>}
    </span>
  );
}

function VendorName({ id, name }: { id?: string | null; name: string }) {
  return id ? <LocalizedContent entityType="vendor" entityId={id} field="name" sourceText={name} pollPending>{({ text }) => text}</LocalizedContent> : name;
}

/** Products (Food, Activity, Retail) and hotels on the shared CardFrame. The whole card opens the detail page. */
export function ProductCard(props: DiscoveryCardProps | VendorListingProps | CatalogueProductCardProps) {
  if ("listing" in props) return <CatalogueProductCard {...props} />;
  if ("vendorListing" in props) return <CatalogueProductCard listing={{ ...toVendorCatalogueCard(props.vendorListing), vendorName: props.vendorName }} returnTo={props.returnTo} source="vendor" />;
  return <DiscoveryActivityCard {...props} />;
}

function CatalogueProductCard({ listing: product, returnTo, source, onSponsoredClick, showSeller = true, rank }: CatalogueProductCardProps) {
  const { t } = useTranslation("customer");
  const wishlist = useOptionalWishlist();
  const href = buildProductPath(product.id, returnTo, product.pinnedOutletId ?? product.singleOutlet?.id, source);
  const locationCount = product.openNowSummary?.totalOutletCount ?? product.sales.outletCount;
  const place = product.pinnedOutletName
    ? (product.pinnedOutletId ? <LocalizedContent entityType="outlet" entityId={product.pinnedOutletId} field="name" sourceText={product.pinnedOutletName} pollPending>{({ text }) => text}</LocalizedContent> : product.pinnedOutletName)
    : locationCount > 1
      ? t("ui.vendor.locationCount", { count: locationCount })
      : product.singleOutlet && localizeMalaysiaLocation(product.singleOutlet.city, product.singleOutlet.state, t);

  return (
    <LocalizedContent entityType="product" entityId={product.id} field="name" sourceText={product.name} pollPending>
      {({ text, control }) => (
        <CardFrame
          href={href}
          onNavigate={onSponsoredClick}
          imageUrl={product.imageUrl}
          imageAlt={product.name}
          fallback={<div className="flex h-full items-center justify-center bg-secondary text-xs font-semibold text-primary">{t("ui.vendor.photoComingSoon")}</div>}
          topLeft={rank && <span className="block rounded-full bg-primary px-3 py-1 text-xs font-bold text-primary-foreground">{t("ui.shop.top", { rank })}</span>}
          actions={showSeller ? <>
            <ProductSaveButton productId={product.id} productName={product.name} compact />
            {wishlist && <ShareButton compact shareType="product" contentId={product.id} title={product.name} />}
          </> : <ProductSaveButton productId={product.id} productName={product.name} className="bg-card! hover:bg-accent! hover:text-accent-foreground" />}
          title={text}
          titleControl={control}
          line={showSeller && (product.vendorName || place) && <>
            {product.vendorName && <VendorName id={product.vendorId} name={product.vendorName} />}
            {product.vendorName && place && " · "}
            {place}
          </>}
          footer={<>
            <CardPrice amount={product.sales.fromPrice} from={product.sales.outletCount > 1} />
            {product.ratingKnown !== false && product.reviews > 0 && <CardRating rating={product.rating} reviews={product.reviews} />}
          </>}
        />
      )}
    </LocalizedContent>
  );
}

function DiscoveryActivityCard({ activity, returnTo, outletId, source, onSponsoredClick }: DiscoveryCardProps) {
  const { t } = useTranslation("customer");
  const [saving, setSaving] = useState(false);
  const { savedIds, toggleSaved, savedOutletIds, toggleSavedOutlet } = useWishlist();
  const gate = useCustomerCapabilityGate();
  const isProperty = Boolean(activity.property);
  // A hotel card saves the whole hotel (D10); every other card saves the product.
  const saved = isProperty ? savedOutletIds.has(activity.outlet.id) : savedIds.has(activity.id);
  const cardName = isProperty ? activity.outlet.name : activity.name;
  const imageSrc = isProperty ? activity.outlet.coverUrl || activity.image : activity.image;
  const activityHref = isProperty ? getOutletShopHref(activity.outlet.id) : buildActivityPath(activity.id, returnTo, outletId, source);
  const location = localizeMalaysiaLocation(activity.outlet.city, activity.outlet.state, t);
  const vendorName = isProperty ? null : activity.outlet.vendorName;

  async function handleSave(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (saving) return;
    if (!gate(CUSTOMER_CAPABILITY.ACCOUNT_MUTATION)) return;
    setSaving(true);
    await (isProperty ? toggleSavedOutlet(activity.outlet.id) : toggleSaved(activity.id));
    setSaving(false);
  }

  function handleCardNavigation(event: MouseEvent<HTMLAnchorElement>) {
    if (!event.defaultPrevented) onSponsoredClick?.();
  }

  const frame = (title: string, titleControl?: ReactNode) => (
    <CardFrame
      href={activityHref}
      onNavigate={handleCardNavigation}
      imageUrl={imageSrc}
      imageAlt={cardName}
      fallback={
        <div role="img" aria-label={t("ui.activity.imageUnavailable", { name: cardName })} className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-indigo-50 via-slate-50 to-amber-50 text-primary dark:from-indigo-500/10 dark:via-muted dark:to-amber-500/10">
          <ImageOff size={30} strokeWidth={1.5} aria-hidden="true" />
          <span className="mt-2 text-xs font-bold">{activity.category || t("ui.labels.placeBasedExperience")}</span>
        </div>
      }
      actions={<>
        <SaveToggleButton
          appearance="icon"
          onClick={handleSave}
          disabled={saving}
          saved={saved}
          aria-label={saved ? t("ui.activity.removeSaved", { name: cardName }) : t("ui.activity.save", { name: cardName })}
          title={saved ? t("ui.activity.removeSavedShort") : t("ui.activity.saveShort")}
          className="flex h-8 w-8 items-center justify-center disabled:cursor-wait disabled:opacity-70"
        />
        <ShareButton compact shareType={isProperty ? "outlet" : "product"} contentId={isProperty ? activity.outlet.id : activity.id} title={cardName} />
      </>}
      title={title}
      titleControl={titleControl}
      line={<>
        {vendorName && <VendorName id={activity.outlet.vendorId} name={vendorName} />}
        {vendorName && location && " · "}
        {location}
        {activity.property && <>{location && " · "}{t("ui.property.roomTypes", { count: activity.property.roomTypeCount })}</>}
      </>}
      footer={<>
        <CardPrice amount={activity.property?.fromPrice ?? Number(activity.price)} from={isProperty || (activity.salesSummary?.outletCount ?? 1) > 1} perNight={canonicalCategorySlug(activity.categorySlug) === "accommodation"} />
        {activity.reviews > 0 && <CardRating rating={activity.rating} reviews={activity.reviews} />}
      </>}
    />
  );

  return isProperty
    ? <LocalizedContent entityType="outlet" entityId={activity.outlet.id} field="name" sourceText={cardName} pollPending>{({ text, control }) => frame(text, control)}</LocalizedContent>
    : <LocalizedContent entityType="product" entityId={activity.id} field="name" sourceText={activity.name} pollPending>{({ text, control }) => frame(text, control)}</LocalizedContent>;
}
