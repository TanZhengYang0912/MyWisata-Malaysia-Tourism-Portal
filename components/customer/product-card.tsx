"use client";

import { useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BedDouble, ImageOff, Map as MapIcon, Store } from "lucide-react";
import { useOptionalWishlist, useWishlist } from "@/components/providers/wishlist";
import { SaveToggleButton } from "@/components/customer/save-toggle-button";
import { ShareButton } from "@/components/shared/share-button";
import { ReferencePrice } from "@/components/shared/reference-price";
import { CardFrame, CardLocation, CardRating } from "@/components/customer/card-frame";
import type { ComputedActivity, DiscoveryPropertySummary } from "@/backend/core/types";
import { canonicalCategorySlug, getDiscoveryCategoryLabelKey, getOptionalDiscoveryCategoryLabelKey } from "@/lib/customer/discovery-categories";
import { getOutletShopHref } from "@/lib/customer/shop-navigation";
import { buildActivityPath, buildProductPath } from "@/lib/customer/navigation-context";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { LocalizedContent } from "@/components/customer/localized-content";
import { PhotoRatingBadge } from "@/components/customer/photo-rating-badge";
import { ProductSaveButton } from "@/components/customer/product-save-button";
import { getVendorProductTypeLabel, type VendorProductCardData } from "@/lib/customer/vendor-page";
import { toVendorCatalogueCard, type ProductCatalogueCardData } from "@/lib/customer/product-catalogue";
import { localizeMalaysiaLocation } from "@/lib/i18n/malaysia-states";

type ActivityCardItem = ComputedActivity & {
  sponsorship?: { placementId: string; label: "Sponsored" } | null;
  property?: DiscoveryPropertySummary;
};

type DiscoveryCardProps = { activity: ActivityCardItem; returnTo?: string; outletId?: string; source?: string; onSponsoredClick?: () => void };
type VendorListingProps = { vendorListing: VendorProductCardData; returnTo: string; vendorName?: string };
type CatalogueProductCardProps = { listing: ProductCatalogueCardData; returnTo: string; source?: "home" | "vendor"; onSponsoredClick?: () => void;
  /** The compact shop-page card: square photo, save only, price and rating on one row. */
  tile?: boolean;
  /** Tile only: the Popular tag. */
  popular?: boolean;
};

/** Card price type: the body font with tabular numerals (a plain 0, unlike Plex Mono's dotted zero). Hotel room prices reuse it. */
export const CARD_PRICE_CLASS = "text-[22px] font-extrabold leading-[1.3] tracking-[-0.5px] tabular-nums text-primary max-sm:text-lg";

const TILE_PRICE_CLASS = "text-base font-bold tabular-nums text-primary";

/** Right-aligned "From" (only when several outlets sell it) and the price; hotels add "/ night". No "/ person". A zero price reads "Free". */
export function CardPrice({ amount, from, perNight }: { amount: number; from?: boolean; perNight?: boolean }) {
  const { t } = useTranslation("customer");
  if (amount === 0 && !from && !perNight) return <p className={`text-right ${CARD_PRICE_CLASS}`}>{t("ui.placeActivity.free")}</p>;
  return (
    <p className="flex items-baseline justify-end gap-1 text-[10px] text-muted-foreground">
      {from && <span>{t("ui.vendor.from")}</span>}
      <ReferencePrice amountMYR={amount} className={CARD_PRICE_CLASS} />
      {perNight && <span>{t("common:format.rate", { unit: t("ui.activityDetail.priceUnits.perNight") })}</span>}
    </p>
  );
}

/** Products (Food, Activity, Retail) and hotels on the shared CardFrame. The whole card opens the detail page. */
export function ProductCard(props: DiscoveryCardProps | VendorListingProps | CatalogueProductCardProps) {
  if ("listing" in props) return <CatalogueProductCard {...props} />;
  if ("vendorListing" in props) return <CatalogueProductCard listing={{ ...toVendorCatalogueCard(props.vendorListing), vendorName: props.vendorName }} returnTo={props.returnTo} source="vendor" />;
  return <DiscoveryActivityCard {...props} />;
}

function CatalogueProductCard({ listing: product, returnTo, source, onSponsoredClick, tile, popular }: CatalogueProductCardProps) {
  const { t } = useTranslation("customer");
  const wishlist = useOptionalWishlist();
  const href = buildProductPath(product.id, returnTo, product.pinnedOutletId ?? product.singleOutlet?.id, source);
  const typeKey = getOptionalDiscoveryCategoryLabelKey(product.productType);
  const typeLabel = typeKey ? t(typeKey) : getVendorProductTypeLabel(product.productType);
  const locationCount = product.openNowSummary?.totalOutletCount ?? product.sales.outletCount;
  const location = product.pinnedOutletName
    ? <CardLocation icon={<Store size={13} aria-hidden="true" />}>{product.pinnedOutletId ? <LocalizedContent entityType="outlet" entityId={product.pinnedOutletId} field="name" sourceText={product.pinnedOutletName} pollPending>{({ text }) => text}</LocalizedContent> : product.pinnedOutletName}</CardLocation>
    : locationCount > 1
      ? <CardLocation icon={<MapIcon size={13} aria-hidden="true" />}>{t("ui.vendor.locationCount", { count: locationCount })}</CardLocation>
      : product.singleOutlet && [product.singleOutlet.city, product.singleOutlet.state].some(Boolean)
        ? <CardLocation>{localizeMalaysiaLocation(product.singleOutlet.city, product.singleOutlet.state, t)}</CardLocation>
        : null;

  const meta = product.vendorName ? (
    <>
      {typeLabel} · {product.vendorId ? (
        <LocalizedContent entityType="vendor" entityId={product.vendorId} field="name" sourceText={product.vendorName} pollPending>
          {({ text }) => text}
        </LocalizedContent>
      ) : product.vendorName}
    </>
  ) : typeLabel;

  const fallback = <div className="flex h-full items-center justify-center bg-secondary text-xs font-semibold text-primary">{t("ui.vendor.photoComingSoon")}</div>;

  if (tile) {
    const { fromPrice, outletCount } = product.sales;
    const from = outletCount > 1;
    return (
      <LocalizedContent entityType="product" entityId={product.id} field="name" sourceText={product.name} pollPending>
        {({ text, control }) => (
          <CardFrame
            layout="tile"
            href={href}
            onNavigate={onSponsoredClick}
            imageUrl={product.imageUrl}
            imageAlt={product.name}
            fallback={fallback}
            topLeft={popular && <span className="block rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white">{t("ui.shop.popular")}</span>}
            actions={<ProductSaveButton productId={product.id} productName={product.name} className="bg-card! hover:bg-accent! hover:text-accent-foreground" />}
            title={text}
            titleControl={control}
            footer={<>
              <span className="text-muted-foreground">
                {from && <>{t("ui.vendor.from")} </>}
                {fromPrice === 0 && !from
                  ? <span className={TILE_PRICE_CLASS}>{t("ui.placeActivity.free")}</span>
                  : <ReferencePrice amountMYR={fromPrice} className={TILE_PRICE_CLASS} />}
              </span>
              {product.ratingKnown !== false && product.reviews > 0 && <CardRating rating={product.rating} reviews={product.reviews} />}
            </>}
          />
        )}
      </LocalizedContent>
    );
  }

  return (
    <LocalizedContent entityType="product" entityId={product.id} field="name" sourceText={product.name} pollPending>
      {({ text, control }) => (
        <CardFrame
          href={href}
          onNavigate={onSponsoredClick}
          imageUrl={product.imageUrl}
          imageAlt={product.name}
          fallback={fallback}
          actions={<>
            <ProductSaveButton productId={product.id} productName={product.name} compact />
            {wishlist && <ShareButton compact shareType="product" contentId={product.id} title={product.name} />}
          </>}
          rating={product.ratingKnown !== false && <PhotoRatingBadge rating={product.rating} reviews={product.reviews} />}
          meta={meta}
          title={text}
          titleControl={control}
          info={location}
          footer={<CardPrice amount={product.sales.fromPrice} from={product.sales.outletCount > 1} />}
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
  const categorySlug = canonicalCategorySlug(activity.categorySlug) ?? "activity";
  const categoryLabel = t(getDiscoveryCategoryLabelKey(categorySlug));
  const meta = activity.outlet.vendorName ? (
    <>
      {categoryLabel} · {activity.outlet.vendorId ? (
        <LocalizedContent entityType="vendor" entityId={activity.outlet.vendorId} field="name" sourceText={activity.outlet.vendorName} pollPending>
          {({ text }) => text}
        </LocalizedContent>
      ) : activity.outlet.vendorName}
    </>
  ) : categoryLabel;
  const location = localizeMalaysiaLocation(activity.outlet.city, activity.outlet.state, t);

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
      rating={<PhotoRatingBadge rating={activity.rating} reviews={activity.reviews} />}
      meta={meta}
      title={title}
      titleControl={titleControl}
      info={(location || activity.property) && (
        <div className="flex min-w-0 flex-col gap-1">
          {location && <CardLocation>{location}</CardLocation>}
          {activity.property && <CardLocation icon={<BedDouble size={13} aria-hidden="true" />}>{t("ui.property.roomTypes", { count: activity.property.roomTypeCount })}</CardLocation>}
        </div>
      )}
      footer={<CardPrice amount={activity.property?.fromPrice ?? Number(activity.price)} from={Boolean(activity.property) || (activity.salesSummary?.outletCount ?? 1) > 1} perNight={categorySlug === "accommodation"} />}
    />
  );

  return isProperty
    ? <LocalizedContent entityType="outlet" entityId={activity.outlet.id} field="name" sourceText={cardName} pollPending>{({ text, control }) => frame(text, control)}</LocalizedContent>
    : <LocalizedContent entityType="product" entityId={activity.id} field="name" sourceText={activity.name} pollPending>{({ text, control }) => frame(text, control)}</LocalizedContent>;
}
