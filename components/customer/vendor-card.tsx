"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { getOptionalDiscoveryCategoryLabelKey } from "@/lib/customer/discovery-categories";
import { getVendorVisual } from "@/lib/customer/vendor-visual";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";
import { CardFrame, CardRating, CardStatus } from "@/components/customer/card-frame";
import { LocalizedContent } from "@/components/customer/localized-content";
import { ShareButton } from "@/components/shared/share-button";

export type CustomerVendorCardVendor = {
  id: string;
  name: string;
  description?: string | null;
  logoUrl?: string | null;
  coverUrl?: string | null;
  outlets: ReadonlyArray<{
    id: string;
    name: string;
    city: string | null;
    state: string | null;
    badgeSlugs?: string[];
  }>;
  /** Vendor-scope review rating: null = looked up, no reviews yet; undefined = unknown. Both show no rating. */
  rating?: { value: number; count: number } | null;
  /** True when any outlet is open now; the status is left out when unknown. */
  openNow?: boolean;
  popularProducts?: Array<{ id: string; name: string; imageUrl: string | null; href: string }>;
};

type VendorCardProps = {
  vendor: CustomerVendorCardVendor;
  categories?: readonly string[];
  destinationHref?: string;
  index?: number;
  /** A static tag on the photo (event partners). */
  badge?: ReactNode;
  /** Replaces the open status (event partners show their next event). */
  info?: ReactNode;
};

/** A vendor brand on the shared CardFrame: name, category with the number of locations, and open now. */
export function VendorCard({ vendor, categories = [], destinationHref, index = 0, badge, info }: VendorCardProps) {
  const { t } = useTranslation("customer");
  const visual = getVendorVisual(vendor);
  const vendorHref = destinationHref ?? `/customer/vendors/${vendor.id}`;
  const locationCount = vendor.outlets.length;
  // An event vendor has no outlets: its info says enough without "Local vendor".
  const labels = categories.length
    ? categories.slice(0, 2).map((category) => {
        const key = getOptionalDiscoveryCategoryLabelKey(category);
        return key ? t(key) : category;
      })
    : locationCount === 0 && info ? [] : [t("ui.search.localPartner")];
  if (locationCount > 0) labels.push(t("ui.vendor.locationCount", { count: locationCount }));

  return (
    <LocalizedContent
      entityType="vendor"
      entityId={vendor.id}
      field="name"
      sourceText={vendor.name}
      pollPending
    >
      {({ text, control }) => (
        <CardFrame
          data-vendor-card={vendor.id}
          href={vendorHref}
          imageUrl={visual.coverUrl}
          imageAlt={t("ui.search.businessCover", { vendor: vendor.name })}
          fallback={
            <div aria-hidden="true" className="flex h-full w-full items-center justify-center bg-[radial-gradient(circle_at_25%_20%,rgba(255,204,0,0.28),transparent_28%),linear-gradient(135deg,#010066,#172b72_58%,#2d5273)] text-4xl font-bold text-white">
              {visual.logoUrl
                ? <span className="relative size-20 overflow-hidden rounded-[10px] bg-card"><Image src={visual.logoUrl} alt="" fill sizes="80px" unoptimized={!isOptimizableImageUrl(visual.logoUrl)} loader={storageImageLoader(visual.logoUrl)} className="object-cover" /></span>
                : visual.initials}
            </div>
          }
          topLeft={badge}
          actions={<ShareButton compact variant="photo" shareType="vendor" contentId={vendor.id} title={vendor.name} />}
          title={text}
          titleControl={control}
          line={<>
            {labels.join(" · ")}
            <span className="sr-only">{t("ui.search.vendorCard", { index: index + 1 })}</span>
          </>}
          footer={<>
            {info ?? (vendor.openNow !== undefined && <CardStatus tone={vendor.openNow ? "open" : "closed"}>{t(vendor.openNow ? "ui.operatingHours.openNow" : "ui.operatingHours.closedNow")}</CardStatus>)}
            {vendor.rating && vendor.rating.count > 0 && <CardRating rating={vendor.rating.value} reviews={vendor.rating.count} />}
          </>}
        />
      )}
    </LocalizedContent>
  );
}
