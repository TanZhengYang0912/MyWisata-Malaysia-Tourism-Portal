"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Accessibility, ChevronDown, Clock3, Mail, Phone, Star, Store, Users } from "lucide-react";
import type { OperatingHours } from "@/backend/core/types";
import type { OutletRendererOutlet, OutletShopExtras } from "@/components/outlet/outlet-block-types";
import { LocalizedContent } from "@/components/customer/localized-content";
import { formatPeriods, formatSchedule, formatSpecialDate } from "@/components/customer/operating-hours-summary";
import type { ShopFact } from "@/components/customer/shop-header";
import { useOutletOpenStatus } from "@/components/customer/vendor-location-list";
import { getOutletTaxonomyLabels } from "@/lib/customer/category-details";
import { DISPLAY_OPERATING_HOUR_WEEKDAYS, getOperatingHoursPeriods, getUpcomingSpecialDays, isOperatingHoursOpenNow } from "@/lib/customer/operating-hours";
import { localizeMalaysiaLocation } from "@/lib/i18n/malaysia-states";
import { outletShortName } from "@/lib/outlet-display";

/** Section targets land just below the customer header and the sticky tab row. */
export const SECTION_SCROLL_CLASS = "scroll-mt-[calc(var(--customer-header-h,4.25rem)+76px)]";
const FACT_LINK_CLASS = "-my-2.5 inline-flex min-h-10 items-center hover:underline";

/** The outlet's name without its vendor's, for the trail. */
export function OutletShortName({ id, name, vendorName }: { id: string; name: string; vendorName?: string | null }) {
  return (
    <LocalizedContent entityType="outlet" entityId={id} field="name" sourceText={name} pollPending>
      {({ text }) => outletShortName(text, vendorName)}
    </LocalizedContent>
  );
}

/** What the shop and the hotel header share. A fact without data is null; without `shop` (a vendor preview) nothing opens. */
export function useOutletHeader(outlet: OutletRendererOutlet, shop?: OutletShopExtras) {
  const { t, i18n } = useTranslation("customer");
  const openStatus = useOutletOpenStatus();
  const [now, setNow] = useState<Date | null>(null);
  // Open now is worked out after mount, in the visitor's clock.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setNow(new Date()), []);

  const hours = outlet.operating_hours && typeof outlet.operating_hours === "object" ? outlet.operating_hours as OperatingHours : null;
  const area = localizeMalaysiaLocation(outlet.city, outlet.state, t);
  // Many street addresses leave out the city.
  const isStreetOnly = Boolean(outlet.address && outlet.city && !outlet.address.toLowerCase().includes(outlet.city.toLowerCase()));
  const goodFor = getOutletTaxonomyLabels(outlet, t).map((item) => item.label);
  const goodToKnow = [
    outlet.wheelchair_accessible && t("ui.labels.wheelchairAccessible"),
    outlet.pet_friendly && t("ui.outlet.petFriendly"),
  ].filter(Boolean);
  const periods = (day: (typeof DISPLAY_OPERATING_HOUR_WEEKDAYS)[number]) => formatPeriods(hours, day, t("ui.operatingHours.closed"), t("ui.operatingHours.unavailable"), t("ui.operatingHours.allDay"));

  let hoursText: string | undefined;
  if (hours && DISPLAY_OPERATING_HOUR_WEEKDAYS.some((day) => hours[day] && !hours[day].closed && getOperatingHoursPeriods(hours[day]).length)) {
    const week = DISPLAY_OPERATING_HOUR_WEEKDAYS.map(periods);
    hoursText = week.every((text) => text === week[0])
      ? t("ui.outletFaq.everyDay", { hours: week[0] })
      : DISPLAY_OPERATING_HOUR_WEEKDAYS.map((day, index) => `${t(`ui.labels.days.${day}`)}: ${week[index]}`).join("\n");
  }

  const vendorLabel = outlet.vendorName && (
    <span className="line-clamp-1">
      {outlet.vendorId ? <LocalizedContent entityType="vendor" entityId={outlet.vendorId} field="name" sourceText={outlet.vendorName} pollPending /> : outlet.vendorName}
    </span>
  );

  const facts: Record<"hours" | "rating" | "phone" | "email" | "goodFor" | "goodToKnow", ShopFact | null> = {
    hours: hours && {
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
                <span className="text-right">{periods(day)}</span>
              </li>
            ))}
            {getUpcomingSpecialDays(hours).map(({ date, schedule }) => (
              <li key={date} data-special-day={date} className="flex justify-between gap-4 py-1">
                <span>{formatSpecialDate(date, i18n?.resolvedLanguage)}</span>
                <span className="text-right">{formatSchedule(schedule, t("ui.operatingHours.closed"), t("ui.operatingHours.unavailable"), t("ui.operatingHours.allDay"))}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : openStatus(hours),
    },
    rating: shop?.rating ? { icon: <Star />, label: t("ui.shop.facts.rating"), value: t("ui.shop.reviewCount", { rating: shop.rating.value.toFixed(1), count: shop.rating.count }) } : null,
    phone: outlet.phone ? { icon: <Phone />, label: t("ui.shop.facts.phone"), value: <a href={`tel:${outlet.phone}`} className={FACT_LINK_CLASS}>{outlet.phone}</a> } : null,
    email: outlet.email ? { icon: <Mail />, label: t("ui.shop.facts.email"), value: <a href={`mailto:${outlet.email}`} className={`${FACT_LINK_CLASS} break-all`}>{outlet.email}</a> } : null,
    goodFor: goodFor.length ? { icon: <Users />, label: t("ui.shop.facts.goodFor"), value: goodFor.join(", ") } : null,
    goodToKnow: goodToKnow.length ? { icon: <Accessibility />, label: t("ui.shop.facts.goodToKnow"), value: goodToKnow.join(", ") } : null,
  };

  return {
    area,
    address: isStreetOnly ? `${outlet.address}, ${area}` : outlet.address || area,
    mapHref: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([outlet.name, outlet.address, outlet.city, outlet.state].filter(Boolean).join(", "))}`,
    hoursText,
    openNow: now && hours ? isOperatingHoursOpenNow(hours, now) : null,
    vendorLink: vendorLabel && (outlet.vendorId
      ? <Link href={`/customer/vendors/${outlet.vendorId}`} className="-my-2.5 inline-flex min-h-10 min-w-0 items-center gap-1.5 hover:underline"><Store size={14} aria-hidden="true" className="shrink-0" />{vendorLabel}</Link>
      : vendorLabel),
    facts,
  };
}
