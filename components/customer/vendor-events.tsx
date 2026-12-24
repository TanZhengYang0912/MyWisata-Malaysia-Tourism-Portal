"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, CalendarX, Clock3, ImageOff, MapPin, Store } from "lucide-react";
import { CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { SeeMoreLink } from "@/components/customer/see-more-link";
import { ReferencePrice } from "@/components/shared/reference-price";
import type { AppLocale } from "@/lib/i18n/locale";
import { formatEventDateRange, formatEventHours, getEventLocationPhase } from "@/lib/promotion-campaigns/locations";
import type { PromotionCampaignPublicLocation } from "@/lib/promotion-campaigns/types";
import type { VendorEvent } from "@/lib/promotion-campaigns/vendor-events";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";

const PRODUCT_LIMIT = 4;

/** The vendor's events, one wide card each: poster, then the details and products of the chosen location. */
export function VendorEvents({ events, vendorId, locale }: { events: VendorEvent[]; vendorId: string; locale: AppLocale }) {
  const { t } = useTranslation("customer");
  // Worked out after mount, so the server HTML does not pin a time.
  const [now, setNow] = useState<Date | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setNow(new Date()), []);

  return (
    <section id="events" aria-labelledby="events-heading" className="scroll-mt-[calc(var(--customer-header-h,4.25rem)+76px)]">
      <CustomerSectionHeader
        id="events-heading"
        title={<>{t("ui.shop.events")}{events.length > 1 && <span className="ml-2 font-sans text-base font-normal text-muted-foreground">{events.length}</span>}</>}
      />
      {events.length ? (
        <ul className="grid gap-6">
          {events.map((event) => <VendorEventCard key={event.id} event={event} vendorId={vendorId} locale={locale} now={now} />)}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border bg-card p-10 text-center">
          <CalendarX size={26} className="text-primary" aria-hidden="true" />
          <p className="font-semibold text-foreground">{t("ui.vendor.eventItems.noUpcomingEvent")}</p>
          <p className="text-sm text-muted-foreground">{t("ui.vendor.eventItems.noUpcomingEventHint")}</p>
        </div>
      )}
    </section>
  );
}

function VendorEventCard({ event, vendorId, locale, now }: { event: VendorEvent; vendorId: string; locale: AppLocale; now: Date | null }) {
  const { t } = useTranslation("customer");
  const [selected, setSelected] = useState(0);
  const stop = event.stops[selected] ?? event.stops[0];
  const { location, products, stallNumber } = stop;
  const eventHref = `/customer/events/${encodeURIComponent(event.slug)}`;
  const stallHref = `${eventHref}/${encodeURIComponent(vendorId)}?stop=${encodeURIComponent(location.id)}`;
  // A stop that closed for good earlier today is neither on nor upcoming.
  const phases = now ? event.stops.map((entry) => getEventLocationPhase(entry.location, now)) : [];
  const isNowOn = phases.includes("running");
  const isUpcoming = !isNowOn && phases.includes("upcoming");

  return (
    <li className="grid grid-cols-[minmax(0,1fr)] overflow-hidden rounded-2xl border border-border bg-card lg:grid-cols-[336px_minmax(0,1fr)]">
      <div className="relative aspect-video bg-secondary lg:aspect-auto lg:min-h-[200px]">
        <Photo src={event.posterUrl} sizes="(min-width: 1024px) 336px, 100vw" />
      </div>
      <div className="min-w-0 p-4 lg:p-6">
        <p className={`flex min-h-5 items-center gap-1.5 text-[13px] font-semibold leading-5 ${isNowOn ? "text-emerald-700 dark:text-emerald-300" : "text-primary"}`}>
          {(isNowOn || isUpcoming) && <>
            <span aria-hidden="true" className={`size-[7px] rounded-full border-[1.5px] border-current ${isNowOn ? "bg-current" : ""}`} />
            {t(isNowOn ? "ui.shop.nowOn" : "ui.shop.upcoming")}
          </>}
        </p>
        <h3 title={event.title} className="mt-1 line-clamp-2 break-words font-[family-name:var(--font-display)] text-xl font-bold leading-[1.2] text-primary lg:text-2xl lg:leading-[1.2]">
          <Link href={eventHref} className="transition-colors hover:text-accent active:text-accent focus-visible:underline focus-visible:outline-none">{event.title}</Link>
        </h3>

        {event.stops.length > 1 && (
          <div role="group" aria-label={t("ui.shop.chooseLocation")} className="mt-4 flex w-full flex-wrap rounded-[10px] bg-secondary p-1 sm:w-fit sm:max-w-full">
            {event.stops.map((entry, index) => (
              <button
                key={entry.registrationId}
                type="button"
                aria-pressed={entry === stop}
                title={entry.location.name}
                onClick={() => setSelected(index)}
                className={`min-h-10 min-w-0 flex-[1_1_6rem] cursor-pointer truncate rounded-[7px] px-2 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:max-w-64 sm:flex-none sm:px-4 sm:text-sm ${entry === stop ? "bg-primary font-semibold text-primary-foreground" : "font-medium text-muted-foreground hover:text-foreground"}`}
              >
                {entry.location.name}
              </button>
            ))}
          </div>
        )}

        <ul className="mt-3.5 grid gap-x-7 gap-y-1.5 text-sm text-foreground sm:grid-cols-[repeat(2,minmax(0,max-content))] [&>li]:flex [&>li]:min-w-0 [&>li]:gap-2 [&_span]:line-clamp-2 [&_span]:min-w-0 [&_span]:break-words [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
          <li><CalendarDays aria-hidden="true" /><span className="font-bold text-primary">{formatEventDateRange(location.startsOn, location.endsOn, locale)}</span></li>
          <li><Clock3 aria-hidden="true" /><span>{formatEventHours(location.opensAt, location.closesAt, locale)}</span></li>
          <li><MapPin aria-hidden="true" /><span title={placeLabel(location)}>{placeLabel(location)}</span></li>
          {stallNumber && <li><Store aria-hidden="true" /><span>{t("ui.vendor.eventItems.stall", { stall: stallNumber })}</span></li>}
        </ul>

        {products.length > 0 && (
          <ul className="hide-scrollbar -mx-4 mt-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 lg:mx-0 lg:mt-5 lg:grid lg:grid-cols-4 lg:gap-4 lg:overflow-visible lg:px-0">
            {products.slice(0, PRODUCT_LIMIT).map((product) => (
              <li key={product.id} data-event-product="" className="relative w-[132px] shrink-0 snap-start lg:w-auto lg:min-w-0">
                <div className="relative aspect-square overflow-hidden rounded-[8px] bg-secondary">
                  <Photo src={product.imageUrl} sizes="(min-width: 1024px) 200px, 132px" />
                </div>
                <h4 title={product.name} className="mt-2 truncate text-sm font-medium text-foreground">
                  <Link href={stallHref} className="transition-colors after:absolute after:inset-0 after:rounded-[8px] after:content-[''] hover:text-primary focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-primary">{product.name}</Link>
                </h4>
                {product.price === 0
                  ? <p className="text-[15px] font-bold text-primary">{t("ui.vendor.eventItems.free")}</p>
                  : <ReferencePrice amountMYR={product.price} className="block text-[15px] font-bold tabular-nums text-primary" />}
              </li>
            ))}
          </ul>
        )}
        {products.length > PRODUCT_LIMIT && <div className="-mb-2 mt-1"><SeeMoreLink href={stallHref} ariaLabel={event.title} /></div>}
      </div>
    </li>
  );
}

/** The location's name with its address, without saying the name twice when the address starts with it. */
function placeLabel({ name, address }: PromotionCampaignPublicLocation): string {
  if (!address) return name;
  return address.startsWith(name) ? address : `${name}, ${address}`;
}

/** Fills its box; decorative, because the title beside it says what it is. */
function Photo({ src, sizes }: { src: string | null; sizes: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || src === failedSrc) {
    return <span data-photo-placeholder="" aria-hidden="true" className="absolute inset-0 grid place-items-center text-muted-foreground"><ImageOff size={20} strokeWidth={1.5} /></span>;
  }
  return <Image src={src} alt="" fill sizes={sizes} unoptimized={!isOptimizableImageUrl(src)} loader={storageImageLoader(src)} onError={() => setFailedSrc(src)} className="object-cover" />;
}
