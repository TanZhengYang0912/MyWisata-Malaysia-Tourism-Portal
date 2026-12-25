"use client";

import Image from "next/image";
import Link from "next/link";
import { CalendarDays, MapPin } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LocalizedContent } from "@/components/customer/localized-content";
import { buttonVariants } from "@/components/ui/button";
import { getState } from "@/lib/demo-map/data";
import { localizeMalaysiaState } from "@/lib/i18n/malaysia-states";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";
import { DEFAULT_LOCALE, isAppLocale, type AppLocale } from "@/lib/i18n/locale";
import { resolveEventLocationState } from "@/lib/promotion-campaigns/event-state-counts";
import { countLocationStalls, formatEventHours, formatEventShortDateRange, getEventLocationPhase, getTodaySessions } from "@/lib/promotion-campaigns/locations";
import { homeCardTitle, type FilledHomeEvent } from "@/lib/customer/home-event-cards";
import type { PromotionCampaignPublic, PromotionCampaignPublicLocation } from "@/lib/promotion-campaigns/types";

const MAX_CAMPAIGNS = 4;
// The title's solid red "offset": 16 stacked steps down and to the left (approved B2 Home, D4).
const TITLE_OFFSET = Array.from({ length: 16 }, (_, step) => `${-0.006 * (step + 1)}em ${0.006 * (step + 1)}em 0 var(--destructive)`).join(", ");
// Posters and vendor logos can come from any host; only storage images go through the optimizer (as CardFrame does).
const imageSource = (src: string) => ({ src, unoptimized: !isOptimizableImageUrl(src), loader: storageImageLoader(src) });
const LEAD_LINE = "animate-[home-lead-in_.75s_cubic-bezier(.2,.8,.2,1)_both] motion-reduce:animate-none";

type HeroStop = { location: PromotionCampaignPublicLocation; status: { kind: "open" | "later"; hours: string } | { kind: "next"; date: string } | null };

/**
 * The stop the hero describes: open now, else opening later today, else the next session, else the first by date.
 * A stop an admin chose for the Home card (`locationId`) is used instead while it has not ended.
 */
function heroStop(campaign: PromotionCampaignPublic, locale: AppLocale, now: Date | null, locationId?: string | null): HeroStop | null {
  const chosen = locationId ? campaign.locations.find((location) => location.id === locationId) : undefined;
  const locations = chosen && (!now || getEventLocationPhase(chosen, now) !== "ended") ? [chosen] : campaign.locations;
  const byStart = [...locations].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  if (!byStart.length) return null;
  if (!now) return { location: byStart[0], status: null };
  const sessions = getTodaySessions(locations, now);
  if (sessions.kind === "over") return { location: byStart[0], status: null };
  if (sessions.kind === "next") return { location: sessions.locations[0], status: { kind: "next", date: formatEventShortDateRange(sessions.date, sessions.date, locale) } };
  const location = sessions.kind === "open" ? sessions.locations[0] : sessions.location;
  return { location, status: { kind: sessions.kind, hours: formatEventHours(location.opensAt, location.closesAt, locale) } };
}

function LiveDot({ pulse, size = 8 }: { pulse: boolean; size?: number }) {
  return (
    <span aria-hidden="true" className="relative inline-block shrink-0 rounded-full bg-destructive" style={{ width: size, height: size }}>
      {pulse && <span data-live-pulse="" className="absolute inset-0 animate-[home-live-ping_1.6s_cubic-bezier(0,0,.2,1)_infinite] rounded-full bg-destructive motion-reduce:animate-none" />}
    </span>
  );
}

/**
 * Home's first screen (approved B2 Home): one event photo to every edge with its status, title, stop and stalls; the
 * other events wait as tiles (desktop) or thumbnails (phones) and change it only when picked. No autoplay. It sits
 * under the sticky customer header, which shows its over-photo look while the hero is behind it. A card an admin
 * picked (Home cards) may carry its own title, photo, stop and stall-count choice; everything else is unchanged.
 */
export function HomeEventHero({ campaigns }: { campaigns: FilledHomeEvent[] }) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const shown = campaigns.slice(0, MAX_CAMPAIGNS);
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef<number | undefined>(undefined);
  // The clock is read after mount so server and client markup agree.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setNow(new Date()), 0);
    return () => { window.clearTimeout(timer); window.clearTimeout(leaveTimer.current); };
  }, []);

  // Starts under the sticky header and tells it when the photo is behind it.
  const sectionRef = useRef<HTMLElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [isUnderHeader, setIsUnderHeader] = useState(false);
  useEffect(() => {
    const header = document.querySelector<HTMLElement>("[data-customer-header]");
    if (!header || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setHeaderHeight(header.offsetHeight));
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || !headerHeight || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setIsUnderHeader(entry.isIntersecting), { rootMargin: `-${headerHeight}px 0px 0px 0px` });
    observer.observe(section);
    return () => { observer.disconnect(); setIsUnderHeader(false); };
  }, [headerHeight]);

  const photo = ({ campaign, card }: FilledHomeEvent) => card?.imageUrl ?? campaign.posterUrl;
  const titleOf = ({ campaign, card }: FilledHomeEvent) => homeCardTitle(card, locale) ?? campaign.title;
  const stopOf = ({ campaign, card }: FilledHomeEvent) => heroStop(campaign, locale, now, card?.locationId);
  const currentEntry = shown[Math.min(index, shown.length - 1)];
  const { campaign: current, card: currentCard } = currentEntry;
  const customTitle = homeCardTitle(currentCard, locale);
  const stop = stopOf(currentEntry);
  const stateName = stop ? getState(resolveEventLocationState(stop.location) ?? "")?.name : undefined;
  const stalls = currentCard?.showStalls === false ? 0 : current.locations.reduce((total, location) => total + countLocationStalls(current, location.id), 0);
  const faces = current.vendors.slice(0, 4);
  const hasPicker = shown.length > 1;
  const eventHref = `/customer/events/${encodeURIComponent(current.slug)}`;

  // The old lead fades out for 0.2 s before the next event's lines rise in.
  const select = (next: number) => {
    if (next === index || leaving) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setIndex(next); return; }
    setLeaving(true);
    leaveTimer.current = window.setTimeout(() => { setIndex(next); setLeaving(false); }, 200);
  };

  const titleBlock = (text: string, control?: ReactNode) => (
    <>
      <div className="-ml-[.1em] mt-3 overflow-hidden pb-[.12em] pl-[.1em] font-[family-name:var(--font-display)] text-[clamp(46px,13vw,64px)] min-[861px]:text-[clamp(48px,5.6vw,88px)]">
        <h2 className={`m-0 max-w-[11ch] text-balance text-[1em] font-black leading-[.86] tracking-[-0.045em] text-accent [animation-delay:70ms] ${LEAD_LINE}`} style={{ textShadow: TITLE_OFFSET }}>{text}</h2>
      </div>
      {control && <div className="pointer-events-auto mt-1 text-xs text-white/80">{control}</div>}
    </>
  );

  const statusLine = (status: HeroStop["status"], short = false) => {
    if (!status) return null;
    if (status.kind === "next") return <><CalendarDays size={short ? 13 : 16} aria-hidden="true" />{t("ui.home.eventHero.opensOn", { date: status.date })}</>;
    return <><LiveDot pulse={!short && status.kind === "open"} size={short ? 6 : 8} />{short ? t("ui.home.eventHero.openTodayShort") : t("ui.home.eventHero.openToday", { hours: status.hours })}</>;
  };

  return (
    <section
      ref={sectionRef}
      data-header-over={isUnderHeader ? "true" : undefined}
      aria-label={t("ui.home.campaigns")}
      aria-roledescription={t("ui.accessibility.carousel")}
      className="relative isolate h-[clamp(560px,92svh,760px)] overflow-hidden bg-primary text-white min-[861px]:h-[clamp(620px,100svh,920px)]"
      style={headerHeight ? { marginTop: -headerHeight } : undefined}
    >
      <h1 className="sr-only">{t("ui.home.placesToGo")}</h1>

      <Link href={eventHref} aria-label={t("ui.home.eventHero.openEvent", { title: titleOf(currentEntry) })} className="absolute inset-0 block focus-visible:outline-[3px] focus-visible:outline-offset-[-6px] focus-visible:outline-accent">
        {shown.map((entry, position) => photo(entry) && (
          <Image
            key={entry.campaign.id}
            {...imageSource(photo(entry)!)}
            alt=""
            fill
            sizes="100vw"
            priority={position === 0}
            className={`object-cover [transition-duration:800ms,9s] [transition-property:opacity,scale] [transition-timing-function:cubic-bezier(.4,0,.2,1),cubic-bezier(.2,.8,.2,1)] motion-reduce:scale-100 motion-reduce:transition-none ${position === index ? "opacity-100" : "opacity-0"} ${position === index && now ? "scale-100" : "scale-110"}`}
          />
        ))}
        <span aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,.42),transparent_20%),linear-gradient(0deg,rgba(0,0,0,.6),rgba(0,0,0,.22)_38%,transparent_60%)]" />
      </Link>

      <div
        aria-live="polite"
        className={`pointer-events-none absolute bottom-[120px] left-5 right-5 z-10 transition-opacity duration-200 min-[861px]:left-[clamp(20px,4vw,56px)] min-[861px]:right-[var(--lead-right)] ${leaving ? "opacity-0" : "opacity-100"}`}
        style={{ "--lead-right": `${96 + (hasPicker ? shown.length * 214 : 0)}px` } as CSSProperties}
      >
        <div key={current.id}>
          {stop?.status && (
            <div className="overflow-hidden"><p className={`m-0 flex items-center gap-2 text-[15px] font-bold ${LEAD_LINE}`}>{statusLine(stop.status)}</p></div>
          )}
          {/* An admin's custom title is already per language, so it skips the machine translation. */}
          {customTitle ? titleBlock(customTitle) : (
            <LocalizedContent entityType="promotion_campaign" entityId={current.id} field="title" sourceText={current.title}>
              {({ text, control }) => titleBlock(text, control)}
            </LocalizedContent>
          )}
          <div className="mt-4 overflow-hidden">
            <div className={`flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-semibold text-white/[.88] [animation-delay:140ms] min-[861px]:text-base ${LEAD_LINE}`}>
              {stop && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin size={16} aria-hidden="true" />
                  {[stop.location.name, stateName && localizeMalaysiaState(stateName, t)].filter(Boolean).join(", ")}
                </span>
              )}
              {stalls > 0 && (
                <span className="inline-flex items-center gap-2.5">
                  {faces.length > 0 && (
                    <span aria-hidden="true" className="flex">
                      {faces.map((vendor, position) => (
                        <span key={vendor.vendorId} className={`relative grid size-9 place-items-center overflow-hidden rounded-full bg-primary font-[family-name:var(--font-display)] text-sm font-black text-accent ring-2 ring-white ${position ? "-ml-[11px]" : ""}`}>
                          {vendor.vendorLogoUrl ? <Image {...imageSource(vendor.vendorLogoUrl)} alt="" fill sizes="36px" className="object-cover" /> : vendor.vendorName.charAt(0).toUpperCase()}
                        </span>
                      ))}
                    </span>
                  )}
                  {t("ui.promotionCampaigns.stallCount", { count: stalls })}
                </span>
              )}
            </div>
          </div>
          <div className="mt-5 animate-[home-part-in_.75s_cubic-bezier(.2,.8,.2,1)_both] [animation-delay:210ms] motion-reduce:animate-none">
            <Link href={eventHref} className={buttonVariants({ variant: "onDark", className: "pointer-events-auto" })}>{t("ui.home.eventHero.visitEvent")}</Link>
          </div>
        </div>
      </div>

      {hasPicker && (
        <>
          <div role="group" aria-label={t("ui.home.campaigns")} className="absolute bottom-10 right-24 z-10 hidden gap-3.5 min-[861px]:flex">
            {shown.map((entry, position) => {
              const isCurrent = position === index;
              const tileStatus = stopOf(entry)?.status ?? null;
              const tilePhoto = photo(entry);
              return (
                <button key={entry.campaign.id} type="button" data-hero-tile="" aria-current={isCurrent ? "true" : undefined} onClick={() => select(position)} className={`group/tile w-[200px] text-left transition-colors focus-visible:outline-none ${isCurrent ? "text-white" : "text-white/[.72] hover:text-white"}`}>
                  <span className={`relative block aspect-[16/10] overflow-hidden rounded-xl bg-primary group-focus-visible/tile:outline-[3px] group-focus-visible/tile:outline-offset-[3px] group-focus-visible/tile:outline-accent ${isCurrent ? "outline-2 outline-offset-[3px] outline-accent" : ""}`}>
                    {tilePhoto && <Image {...imageSource(tilePhoto)} alt="" fill sizes="200px" className="object-cover" />}
                  </span>
                  <span className="mt-2.5 line-clamp-2 font-[family-name:var(--font-display)] text-lg font-bold leading-tight">
                    {homeCardTitle(entry.card, locale) ?? (
                      <LocalizedContent entityType="promotion_campaign" entityId={entry.campaign.id} field="title" sourceText={entry.campaign.title}>
                        {({ text }) => text}
                      </LocalizedContent>
                    )}
                  </span>
                  {tileStatus && <span className="mt-1 flex items-center gap-1.5 text-[13px] font-semibold">{statusLine(tileStatus, true)}</span>}
                </button>
              );
            })}
          </div>
          <div role="group" aria-label={t("ui.home.campaigns")} className="absolute inset-x-0 bottom-0 z-10 flex h-[92px] items-center gap-2.5 overflow-x-auto pl-5 pr-[84px] min-[861px]:hidden">
            {shown.map((entry, position) => {
              const isCurrent = position === index;
              const thumbStatus = stopOf(entry)?.status ?? null;
              const thumbPhoto = photo(entry);
              return (
                <button key={entry.campaign.id} type="button" aria-current={isCurrent ? "true" : undefined} onClick={() => select(position)} className={`relative h-[54px] w-20 shrink-0 overflow-hidden rounded-[10px] bg-primary focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-accent ${isCurrent ? "opacity-100 outline-2 outline-offset-2 outline-accent" : "opacity-70"}`}>
                  {thumbPhoto && <Image {...imageSource(thumbPhoto)} alt="" fill sizes="80px" className="object-cover" />}
                  <span className="sr-only">{titleOf(entry)}{thumbStatus && <>, {statusLine(thumbStatus, true)}</>}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
