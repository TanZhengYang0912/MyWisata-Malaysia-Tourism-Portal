"use client";

import { Store } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CardFrame, CardRating, CardStatus } from "@/components/customer/card-frame";
import { LocalizedContent } from "@/components/customer/localized-content";
import { ShareButton } from "@/components/shared/share-button";
import { localizeMalaysiaLocation } from "@/lib/i18n/malaysia-states";
import { outletRepeatsVendor, outletShortName } from "@/lib/outlet-display";

export type OutletCardOutlet = {
  id: string;
  name: string;
  vendorId?: string | null;
  vendorName?: string | null;
  city?: string | null;
  state?: string | null;
  imageUrl?: string | null;
  /** Left out when unknown. */
  rating?: { value: number; count: number } | null;
  /** Left out when unknown. */
  openNow?: boolean;
};

/** One specific outlet on the shared CardFrame. showVendor (lists that mix vendors) puts the vendor before the city and adds share. */
export function OutletCard({ outlet, href, showVendor = false }: { outlet: OutletCardOutlet; href: string; showVendor?: boolean }) {
  const { t } = useTranslation("customer");
  const city = outlet.city ? localizeMalaysiaLocation(outlet.city, null, t) : localizeMalaysiaLocation(null, outlet.state, t) || t("ui.labels.malaysia");
  const vendorName = showVendor && !outletRepeatsVendor(outlet.name, outlet.vendorName) ? outlet.vendorName : null;
  return (
    <LocalizedContent entityType="outlet" entityId={outlet.id} field="name" sourceText={outlet.name} pollPending>
      {({ text, control }) => (
        <CardFrame
          data-outlet-card={outlet.id}
          href={href}
          imageUrl={outlet.imageUrl}
          imageAlt={outlet.name}
          fallback={<div className="flex h-full w-full items-center justify-center bg-secondary text-primary"><Store size={28} strokeWidth={1.5} aria-hidden="true" /></div>}
          actions={showVendor && <ShareButton compact variant="photo" shareType="outlet" contentId={outlet.id} title={outlet.name} />}
          title={outletShortName(text, outlet.vendorName)}
          fullTitle={text}
          titleControl={control}
          line={<>
            {vendorName && <>{outlet.vendorId ? <LocalizedContent entityType="vendor" entityId={outlet.vendorId} field="name" sourceText={vendorName} pollPending>{({ text: name }) => name}</LocalizedContent> : vendorName} · </>}
            {city}
          </>}
          footer={<>
            {outlet.openNow !== undefined && <CardStatus tone={outlet.openNow ? "open" : "closed"}>{t(outlet.openNow ? "ui.operatingHours.openNow" : "ui.operatingHours.closedNow")}</CardStatus>}
            {outlet.rating && outlet.rating.count > 0 && <CardRating rating={outlet.rating.value} reviews={outlet.rating.count} />}
          </>}
        />
      )}
    </LocalizedContent>
  );
}
