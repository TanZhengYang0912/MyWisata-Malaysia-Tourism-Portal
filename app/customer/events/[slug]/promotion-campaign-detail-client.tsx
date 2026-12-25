"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BackLink } from "@/components/shared/back-link";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { ArrowLeft, Bell, CalendarDays, Check, ChevronDown, Clock, MapPin, MoreHorizontal, QrCode, RefreshCw, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { CardFrame } from "@/components/customer/card-frame";
import { CustomerPageHeader, CustomerPageShell } from "@/components/customer/customer-page-shell";
import { LocalizedContent } from "@/components/customer/localized-content";
import { Pagination } from "@/components/shared/pagination";
import { formatMYR } from "@/lib/i18n/format";
import { getVendorVisual } from "@/lib/customer/vendor-visual";
import { getMalaysiaDateInputValue, addMalaysiaCalendarDays } from "@/lib/datetime/date-input";
import { DEFAULT_LOCALE, isAppLocale, type AppLocale } from "@/lib/i18n/locale";
import { getState } from "@/lib/demo-map/data";
import { resolveEventLocationState } from "@/lib/promotion-campaigns/event-state-counts";
import {
  formatEventDateRange,
  formatEventHours,
  formatEventShortDateRange,
  formatEventTime,
  getEventLocationPhase,
  getLocationDayState,
  getLocationsOnDate,
  getNextSessionDate,
  getStopListWindow,
  getTodaySessions,
  PHASE_LABEL_KEY,
  type LocationDayState,
} from "@/lib/promotion-campaigns/locations";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";
import type { PromotionCampaignPublic, PromotionCampaignPublicLocation, PromotionCampaignPublicStall, PromotionCampaignPublicVendor } from "@/lib/promotion-campaigns/types";
import type { PublicTranslationResult } from "@/lib/content-translations/contract";
import { EventDateStrip } from "./event-date-strip";
import { useEventReminders } from "./event-reminders";
import styles from "./promotion-campaign-detail.module.css";

type Props = {
  slug: string;
  initialCampaign: PromotionCampaignPublic | null;
  initialError: "load" | "missing" | null;
  initialContentLocale?: AppLocale;
  initialTranslations?: Record<string, PublicTranslationResult>;
};

type StopStall = { vendor: PromotionCampaignPublicVendor; stall: PromotionCampaignPublicStall };
type Location = PromotionCampaignPublicLocation;

// 4 per row × 2 rows on desktop; more stalls at one location page through the shared pager.
const STALL_PAGE_SIZE = 8;
const MENU_PREVIEW_LINES = 2;
const DATE_PARAM = /^\d{4}-\d{2}-\d{2}$/;

function StallBooth({
  campaignSlug,
  entry,
  isEnded,
  locale,
  initialContentLocale,
  initialTranslations,
}: {
  campaignSlug: string;
  entry: StopStall;
  isEnded: boolean;
  locale: AppLocale;
  initialContentLocale?: AppLocale;
  initialTranslations?: Record<string, PublicTranslationResult>;
}) {
  const { t } = useTranslation("customer");
  const { vendor, stall } = entry;
  const href = `/customer/events/${encodeURIComponent(campaignSlug)}/${encodeURIComponent(vendor.vendorId)}?stop=${encodeURIComponent(stall.locationId)}`;
  const visual = getVendorVisual({ name: vendor.vendorName, coverUrl: stall.stallPosterUrl, logoUrl: vendor.vendorLogoUrl });
  return (
    <li className={styles.stall} data-ended={isEnded || undefined}>
      {/* The same card as a vendor card (VendorCard); a stall links to its stall page and shows its menu instead of outlets. */}
      <CardFrame
        href={href}
        imageUrl={stall.stallPosterUrl}
        imageAlt={t("ui.search.businessCover", { vendor: vendor.vendorName })}
        fallback={<div className="flex h-full w-full items-center justify-center bg-[radial-gradient(circle_at_25%_20%,rgba(255,204,0,0.28),transparent_28%),linear-gradient(135deg,#010066,#172b72_58%,#2d5273)]" />}
        topLeft={vendor.vendorKind === "event" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#ffcc00] px-2 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-[#010066] max-sm:px-1.5 max-sm:text-[8px]">
            <Sparkles size={11} aria-hidden="true" /> {t("ui.eventPartners.badge")}
          </span>
        )}
        brandMark={visual.logoUrl
          ? <Image src={visual.logoUrl} alt="" fill sizes="38px" unoptimized={!isOptimizableImageUrl(visual.logoUrl)} loader={storageImageLoader(visual.logoUrl)} className="h-full w-full bg-card object-cover" />
          : visual.initials}
        meta={t(isEnded ? "ui.promotionCampaigns.productCount" : "ui.promotionCampaigns.reservableCount", { count: stall.products.length })}
        title={vendor.vendorName}
        // The menu preview is the card's last row, so every card's hairline lines up whether or not it has "View all".
        footer={stall.products.length > 0 && (
          <div className="flex flex-col gap-1.5 text-[13px] text-muted-foreground max-sm:text-[11px]">
            <ul className="flex flex-col gap-1.5">
              {stall.products.slice(0, MENU_PREVIEW_LINES).map((product) => (
                <li key={product.id} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">
                    <LocalizedContent
                      entityType="product"
                      entityId={product.id}
                      field="name"
                      sourceText={product.name}
                      initialLocale={initialContentLocale}
                      initialResult={initialTranslations?.[`product:${product.id}:name`]}
                    >
                      {({ text }) => text}
                    </LocalizedContent>
                  </span>
                  <b className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-primary">{product.price === 0 ? t("ui.reserve.free") : formatMYR(product.price, locale)}</b>
                </li>
              ))}
            </ul>
            {stall.products.length > MENU_PREVIEW_LINES && (
              // Sits above the card-wide link so it stays its own target; same destination, named for the full menu.
              <Link href={href} className="relative z-20 w-fit font-semibold text-primary hover:underline">{t("ui.promotionCampaigns.viewAllItems", { count: stall.products.length })} →</Link>
            )}
          </div>
        )}
      />
    </li>
  );
}

/** Purchase is a paid reservation collected on site; said once per location, not on every card. */
function HowToReserve({ isEnded }: { isEnded: boolean }) {
  const { t } = useTranslation("customer");
  return (
    <p className={styles.howTo} data-ended={isEnded || undefined}>
      <QrCode size={18} aria-hidden="true" />
      {t(isEnded ? "ui.promotionCampaigns.howToEnded" : "ui.promotionCampaigns.howToReserve")}
    </p>
  );
}

function Stalls({
  campaignSlug,
  stalls,
  isEnded,
  locale,
  initialContentLocale,
  initialTranslations,
}: {
  campaignSlug: string;
  stalls: StopStall[];
  isEnded: boolean;
  locale: AppLocale;
  initialContentLocale?: AppLocale;
  initialTranslations?: Record<string, PublicTranslationResult>;
}) {
  const { t } = useTranslation("customer");
  const [page, setPage] = useState(1);
  const gridRef = useRef<HTMLDivElement>(null);
  const pagerRef = useRef<HTMLDivElement>(null);
  const pendingPageChange = useRef(false);
  const totalPages = Math.ceil(stalls.length / STALL_PAGE_SIZE);
  const safePage = Math.min(page, Math.max(1, totalPages));
  const visible = stalls.slice((safePage - 1) * STALL_PAGE_SIZE, safePage * STALL_PAGE_SIZE);

  useEffect(() => {
    if (!pendingPageChange.current) return;
    pendingPageChange.current = false;
    // The arrow just pressed may now be disabled (first/last page); keep focus inside the pager.
    if ((document.activeElement as HTMLButtonElement | null)?.disabled) {
      pagerRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    }
    const grid = gridRef.current;
    const headerHeight = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--customer-header-h")) || 68;
    if (grid && grid.getBoundingClientRect().top < headerHeight) {
      const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      grid.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
    }
  }, [safePage]);

  if (!stalls.length) return <p className={styles.empty}>{t("ui.promotionCampaigns.noStallsAtStop")}</p>;
  return (
    <div ref={gridRef} className={styles.stalls}>
      <ul data-slot="event-stalls" className={styles.grid}>
        {visible.map((entry) => (
          <StallBooth
            key={entry.stall.registrationId}
            campaignSlug={campaignSlug}
            entry={entry}
            isEnded={isEnded}
            locale={locale}
            initialContentLocale={initialContentLocale}
            initialTranslations={initialTranslations}
          />
        ))}
      </ul>
      {stalls.length > STALL_PAGE_SIZE && (
        <div ref={pagerRef}>
          <Pagination
            ariaLabel={t("ui.promotionCampaigns.stallPages")}
            currentPage={safePage}
            onPageChange={(next) => { pendingPageChange.current = true; setPage(next); }}
            pageSize={STALL_PAGE_SIZE}
            totalItems={stalls.length}
            totalPages={totalPages}
            className={styles.pager}
          />
        </div>
      )}
    </div>
  );
}

export function PromotionCampaignDetailClient({
  slug,
  initialCampaign,
  initialError,
  initialContentLocale,
  initialTranslations,
}: Props) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const searchParams = useSearchParams();
  const [campaign, setCampaign] = useState(initialCampaign);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<"load" | "missing" | null>(initialError);
  // One clock per mount: the server and the browser may disagree only at a closing minute.
  const [now] = useState(() => new Date());
  const today = getMalaysiaDateInputValue(now);
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  /** Expanded location; "none" = the visitor closed it. Starts from ?stop= (Back from a stall, a reminder link). */
  const [openStopId, setOpenStopId] = useState<string | null>(() => searchParams?.get("stop") ?? null);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isStopListOpen, setIsStopListOpen] = useState(false);
  const stopListRef = useRef<HTMLOListElement>(null);
  // Only a click on a fold toggle moves focus; the first render must not take focus or scroll the page.
  const focusFoldAfterToggle = useRef(false);
  const { reminders, toggle } = useEventReminders(campaign?.id ?? "");

  const orderedLocations = useMemo(() => [...(campaign?.locations ?? [])].sort((a, b) =>
    a.startsOn.localeCompare(b.startsOn) || a.opensAt.localeCompare(b.opensAt) || a.name.localeCompare(b.name)), [campaign]);
  const stallsByLocation = useMemo(() => {
    const grouped = new Map<string, StopStall[]>();
    for (const vendor of campaign?.vendors ?? []) {
      for (const stall of vendor.stalls) grouped.set(stall.locationId, [...(grouped.get(stall.locationId) ?? []), { vendor, stall }]);
    }
    for (const entries of grouped.values()) entries.sort((a, b) => a.vendor.vendorName.localeCompare(b.vendor.vendorName, locale));
    return grouped;
  }, [campaign, locale]);
  const areaNames = useMemo(() => new Map(orderedLocations.map((location) => {
    const stateId = resolveEventLocationState(location);
    return [location.id, stateId ? getState(stateId)?.name ?? null : null];
  })), [orderedLocations]);

  const isTour = orderedLocations.length > 1;

  useEffect(() => {
    if (!focusFoldAfterToggle.current) return;
    focusFoldAfterToggle.current = false;
    stopListRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [isStopListOpen]);
  const firstDay = orderedLocations.reduce((day, location) => (location.startsOn < day ? location.startsOn : day), orderedLocations[0]?.startsOn ?? today);
  const lastDay = orderedLocations.reduce((day, location) => (location.endsOn > day ? location.endsOn : day), orderedLocations[0]?.endsOn ?? today);
  const countOn = useCallback((day: string) => getLocationsOnDate(orderedLocations, day).length, [orderedLocations]);

  // Date: the visitor's pick, else ?date=, else the day of ?stop=, else today or the next day with a session.
  const urlDate = searchParams?.get("date") ?? null;
  const urlStop = orderedLocations.find((location) => location.id === searchParams?.get("stop")) ?? null;
  const defaultDate = getNextSessionDate(orderedLocations, today, now) ?? lastDay;
  const stopDate = urlStop && !getLocationsOnDate([urlStop], defaultDate).length
    ? getNextSessionDate([urlStop], today, now) ?? urlStop.endsOn
    : null;
  const validUrlDate = urlDate && DATE_PARAM.test(urlDate) && countOn(urlDate) ? urlDate : null;
  const selectedDate = chosenDate ?? validUrlDate ?? stopDate ?? defaultDate;
  const stateDay = isTour ? selectedDate : today;

  const dayLocations = isTour ? getLocationsOnDate(orderedLocations, selectedDate) : orderedLocations;
  const dayStates = new Map(dayLocations.map((location) => [location.id, getLocationDayState(location, stateDay, now)]));
  const expandedId = openStopId === "none" ? null
    : dayLocations.find((location) => location.id === openStopId)?.id
      ?? dayLocations.find((location) => dayStates.get(location.id) === "open")?.id
      ?? dayLocations.find((location) => dayStates.get(location.id) === "later")?.id
      ?? dayLocations[0]?.id
      ?? null;

  const writeUrl = (changes: Record<string, string | null>) => {
    // Keep the choice in the URL so Back from a stall page returns here; replaceState adds no history entry.
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(changes)) {
      if (value) url.searchParams.set(key, value); else url.searchParams.delete(key);
    }
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  };
  const selectDate = (day: string) => {
    setChosenDate(day);
    setOpenStopId(null);
    writeUrl({ date: day, stop: null });
  };
  const toggleStop = (id: string) => {
    const next = expandedId === id ? "none" : id;
    setOpenStopId(next);
    writeUrl({ stop: next === "none" ? null : next });
  };

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/customer/promotion-campaigns?slug=${encodeURIComponent(slug)}`, { cache: "no-store" });
      const payload = await response.json();
      if (response.status === 404) { setCampaign(null); setError("missing"); return; }
      if (!response.ok || !payload.data?.campaign) throw new Error("campaign_unavailable");
      setCampaign(payload.data.campaign as PromotionCampaignPublic);
      setError(null);
    } catch {
      setCampaign(null);
      setError("load");
    } finally {
      setLoading(false);
    }
  }, [slug]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    await load();
  }, [load]);

  if (loading || error || !campaign) {
    return (
      <CustomerPageShell wide>
        <CustomerPageHeader
          title={t("ui.promotionCampaigns.detailTitle")}
          description={t("ui.promotionCampaigns.detailDescription")}
          className="mb-6 sm:mb-8"
          actions={(
            <Button asChild variant="outline" className={styles.backButton}>
              <BackLink fallbackHref="/customer/events"><ArrowLeft size={15} /> {t("actions.back", { ns: "common" })}</BackLink>
            </Button>
          )}
        />
        {loading ? <p role="status" className="py-12 text-center text-sm text-muted-foreground">{t("ui.promotionCampaigns.loading")}</p> : (
          <div role="alert" className="rounded-3xl border border-border bg-card p-8 text-center"><CalendarDays size={28} className="mx-auto text-primary" /><h2 className="mt-3 font-bold text-foreground">{t(error === "load" ? "ui.promotionCampaigns.loadError" : "ui.promotionCampaigns.notFound")}</h2><p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-muted-foreground">{t(error === "load" ? "ui.promotionCampaigns.tryAgainDescription" : "ui.promotionCampaigns.notFoundDescription")}</p><div className="mt-5 flex justify-center gap-2">{error === "load" && <Button variant="outline" onClick={() => void refresh()}><RefreshCw size={14} /> {t("ui.actions.retry")}</Button>}<Button asChild><Link href="/customer/events">{t("ui.promotionCampaigns.backToEvents")}</Link></Button></div></div>
        )}
      </CustomerPageShell>
    );
  }

  const titleTranslation = initialTranslations?.[`promotion_campaign:${campaign.id}:title`];
  const descriptionTranslation = initialTranslations?.[`promotion_campaign:${campaign.id}:description`];
  const title = (
    <LocalizedContent
      entityType="promotion_campaign"
      entityId={campaign.id}
      field="title"
      sourceText={campaign.title}
      initialLocale={initialContentLocale}
      initialResult={titleTranslation}
      pollPending
    />
  );
  const time = (hhmm: string) => formatEventTime(hhmm, locale);
  const longDate = (day: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

  // "Today" line under the title: every open location counts, because stops overlap.
  const summary = getTodaySessions(orderedLocations, now);
  const tone = summary.kind === "open" ? "running" : summary.kind === "over" ? "ended" : "upcoming";
  let summaryHead: string, summarySub = "";
  if (summary.kind === "open") {
    const [only] = summary.locations;
    summaryHead = summary.locations.length > 1 ? t("ui.promotionCampaigns.todayOpenMany", { count: summary.locations.length }) : t("ui.promotionCampaigns.todayOpen");
    // The stop list right below names the places, so the line only adds the closing time.
    if (summary.locations.length === 1) summarySub = t("ui.promotionCampaigns.untilTime", { time: time(only.closesAt) });
  } else if (summary.kind === "later") {
    summaryHead = t("ui.promotionCampaigns.todayOpensAt", { time: time(summary.location.opensAt) });
  } else if (summary.kind === "next") {
    summaryHead = t(summary.date === addMalaysiaCalendarDays(today, 1) ? "ui.promotionCampaigns.todayNextTomorrow" : "ui.promotionCampaigns.todayNext", { date: longDate(summary.date) });
  } else {
    summaryHead = t("ui.promotionCampaigns.eventOver");
  }

  const hasUpcoming = orderedLocations.some((location) => location.startsOn > today);

  // Stop list: running stops are "open"; the first stop to come is "next" only while none is running.
  const stopPhases = orderedLocations.map((location) => getEventLocationPhase(location, now));
  const nextStopIndex = stopPhases.includes("running") ? -1 : stopPhases.indexOf("upcoming");
  const stopWindow = getStopListWindow(stopPhases);
  const isStopListFolded = stopWindow.start > 0 || stopWindow.end < orderedLocations.length;
  const { start: firstStop, end: lastStop } = isStopListOpen ? { start: 0, end: orderedLocations.length } : stopWindow;
  const toggleStopList = () => {
    focusFoldAfterToggle.current = true;
    setIsStopListOpen((open) => !open);
  };
  const stopFold = (label: string) => (
    <li className={styles.stopFold}>
      <span aria-hidden="true"><MoreHorizontal size={14} /></span>
      <button type="button" className={styles.moreButton} aria-expanded={isStopListOpen} onClick={toggleStopList}>
        {label} <ChevronDown size={14} aria-hidden="true" />
      </button>
    </li>
  );
  const dayHeading = selectedDate === today ? t("ui.promotionCampaigns.jumpToday")
    : selectedDate === addMalaysiaCalendarDays(today, 1) ? t("ui.promotionCampaigns.tomorrow")
      : new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(new Date(`${selectedDate}T00:00:00Z`));

  const stateLabel = (location: Location, state: LocationDayState) => {
    if (state === "open") return { label: t("ui.promotionCampaigns.operating"), sub: t("ui.promotionCampaigns.untilTime", { time: time(location.closesAt) }) };
    if (state === "closed") return { label: t("ui.promotionCampaigns.locationEnded"), sub: formatEventHours(location.opensAt, location.closesAt, locale) };
    if (stateDay === today) return { label: t("ui.promotionCampaigns.opensAtTime", { time: time(location.opensAt) }), sub: t("ui.promotionCampaigns.untilTime", { time: time(location.closesAt) }) };
    return { label: formatEventHours(location.opensAt, location.closesAt, locale), sub: t("ui.promotionCampaigns.reserveAhead") };
  };
  const facts = (location: Location, showDates: boolean) => (
    <ul className={styles.facts}>
      {showDates && <li><CalendarDays size={16} aria-hidden="true" />{formatEventDateRange(location.startsOn, location.endsOn, locale)}</li>}
      <li><Clock size={16} aria-hidden="true" />{formatEventHours(location.opensAt, location.closesAt, locale)}</li>
      <li><MapPin size={16} aria-hidden="true" />{location.address ?? <span className={styles.tba}>{t("ui.promotionCampaigns.addressTba")}</span>}</li>
      {isTour && location.startsOn > today && (() => {
        const isOn = reminders.all || reminders.locationIds.has(location.id);
        return (
          <li>
            <Button type="button" size="sm" variant={isOn ? "secondary" : "outline"} aria-pressed={isOn} onClick={() => void toggle(location.id, location.name)}>
              {isOn ? `${t("ui.promotionCampaigns.remindOneOn")} ✓` : t("ui.promotionCampaigns.remindOne")}
            </Button>
          </li>
        );
      })()}
    </ul>
  );
  const single = isTour ? null : orderedLocations[0] ?? null;
  // A single event runs every day of its range, so it has ended only once its last day has closed.
  const singleEnded = single ? getEventLocationPhase(single, now) === "ended" : false;

  return (
    <>
      <header data-slot="campaign-overview" aria-labelledby="campaign-detail-title" className={styles.band}>
        <div className={`${styles.wrap} ${styles.bandInner}`} data-poster={campaign.posterUrl ? true : undefined}>
          {/* DOM order is the phone order: title, poster, then the details. */}
          <div className={styles.bandHead}>
            <Breadcrumbs className={styles.crumbs} label={t("ui.place.breadcrumb")} items={[
              { label: t("navigation.home"), href: "/customer" },
              { label: t("navigation.events"), href: "/customer/events" },
              { label: title },
            ]} />
            <p className={styles.eyebrow}>{t("ui.promotionCampaigns.detailEyebrow")}</p>
            <h1 id="campaign-detail-title" className={styles.title}>{title}</h1>
          </div>
          {campaign.posterUrl && (
            <figure className={styles.poster}>
              <span className={styles.boardBlue} aria-hidden="true" />
              <span className={styles.boardYellow} aria-hidden="true" />
              <span className={styles.boardRed} aria-hidden="true" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={campaign.posterUrl} alt={campaign.title} className={styles.posterImage} />
            </figure>
          )}
          <div className={styles.bandMeta}>
            <p className={styles.today} data-tone={tone}>
              <span className={styles.dot} aria-hidden="true" />
              <span>{summaryHead}{summarySub && <small> · {summarySub}</small>}</span>
            </p>
            {isTour && (
              <ol ref={stopListRef} className={styles.stops} aria-label={t("ui.promotionCampaigns.stops")}>
                {!isStopListOpen && firstStop > 0 && stopFold(t("ui.promotionCampaigns.earlierStops", { count: firstStop }))}
                {orderedLocations.slice(firstStop, lastStop).map((location, offset) => {
                  const index = firstStop + offset, phase = stopPhases[index];
                  const state = phase === "running" ? "open" : phase === "ended" ? "ended" : index === nextStopIndex ? "next" : "later";
                  return (
                    <li key={location.id} className={styles.stop} data-state={state}>
                      <span className={styles.stopNumber} aria-hidden="true">{index + 1}</span>
                      <span className={styles.stopPlace}>
                        {location.name}
                        {phase !== "upcoming" && (
                          <span className="sr-only"> {t("ui.promotionCampaigns.stopPhaseStatus", { phase: t(PHASE_LABEL_KEY[phase]) })}</span>
                        )}
                      </span>
                      <span className={styles.stopDates}>{formatEventShortDateRange(location.startsOn, location.endsOn, locale, { omitYear: true })}</span>
                    </li>
                  );
                })}
                {!isStopListOpen && lastStop < orderedLocations.length && stopFold(t("ui.promotionCampaigns.moreLocations", { count: orderedLocations.length - lastStop }))}
                {isStopListOpen && isStopListFolded && stopFold(t("ui.promotionCampaigns.showLess"))}
              </ol>
            )}
            {campaign.visibility === "upcoming" && stallsByLocation.size === 0 && <p className={styles.upcomingNotice}>{t("ui.promotionCampaigns.upcomingNotice")}</p>}
            {campaign.description.trim() && (
              <LocalizedContent
                entityType="promotion_campaign"
                entityId={campaign.id}
                field="description"
                sourceText={campaign.description}
                initialLocale={initialContentLocale}
                initialResult={descriptionTranslation}
                pollPending
              >
                {({ text, control }) => <AboutBody text={text} control={control} isOpen={isAboutOpen} onToggle={() => setIsAboutOpen((open) => !open)} />}
              </LocalizedContent>
            )}
            {hasUpcoming && (
              // h-auto + whitespace-normal let the long label wrap on a phone; one line stays 40px tall.
              <Button
                type="button"
                size="lg"
                variant={reminders.all ? "outline" : "default"}
                aria-pressed={reminders.all}
                className="mt-6 h-auto min-h-10 whitespace-normal py-2 text-left"
                onClick={() => void toggle(null)}
              >
                {reminders.all ? <Check aria-hidden="true" /> : <Bell aria-hidden="true" />}
                {isTour
                  ? t(reminders.all ? "ui.promotionCampaigns.remindAllOn" : "ui.promotionCampaigns.remindAll")
                  : t(reminders.all ? "ui.promotionCampaigns.remindOneOn" : "ui.promotionCampaigns.remindOne")}
              </Button>
            )}
          </div>
        </div>
      </header>

      <div className={`${styles.wrap} ${styles.body}`} data-slot="campaign-layout">
        <section className={styles.plan} aria-labelledby={isTour ? undefined : "event-location-name"} aria-label={isTour ? t("ui.promotionCampaigns.whichDay") : undefined}>
          {isTour ? (
            <EventDateStrip
              firstDay={firstDay}
              lastDay={lastDay}
              today={today}
              selected={selectedDate}
              countOn={countOn}
              nextDate={getNextSessionDate(orderedLocations, addMalaysiaCalendarDays(selectedDate, 1), now)}
              locale={locale}
              onSelect={selectDate}
            />
          ) : single ? (
            <div className={styles.singleFacts}>
              <h2 id="event-location-name" className={styles.sectionHeading}>{single.name}</h2>
              {facts(single, true)}
            </div>
          ) : (
            <p className={styles.empty}>{t("ui.promotionCampaigns.noVendors")}</p>
          )}
        </section>

        {isTour ? (
          <section data-slot="event-stops" aria-labelledby="event-day-heading">
            <div className={styles.dayHead}>
              <h2 id="event-day-heading">{longDate(selectedDate)} · {dayHeading}</h2>
              <span>{t("ui.promotionCampaigns.locationsOpenOnDay", { count: dayLocations.length })}</span>
            </div>
            <ul className={styles.venues}>
              {dayLocations.map((location, index) => {
                const state = dayStates.get(location.id) ?? "later";
                const { label, sub } = stateLabel(location, state);
                const isOpen = location.id === expandedId;
                const stalls = stallsByLocation.get(location.id) ?? [];
                const area = areaNames.get(location.id);
                return (
                  <li key={location.id} className={styles.venue}>
                    <button type="button" className={styles.venueRow} aria-expanded={isOpen} aria-controls={`venue-${location.id}`} onClick={() => toggleStop(location.id)}>
                      <span className={styles.lot} aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                      <span className={styles.venueText}>
                        <span className={styles.venueName}>{location.name}</span>
                        <span className={styles.venueSub}>
                          {[
                            location.startsOn === location.endsOn ? t("ui.promotionCampaigns.thisDayOnly") : formatEventShortDateRange(location.startsOn, location.endsOn, locale),
                            area,
                            t("ui.promotionCampaigns.stallCount", { count: stalls.length }),
                          ].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className={styles.venueWhen}>
                        <span className={styles.state} data-state={state}>{label}</span>
                        <small>{sub}</small>
                      </span>
                      <ChevronDown className={styles.chevron} size={20} aria-hidden="true" />
                    </button>
                    {isOpen && (
                      <div id={`venue-${location.id}`} data-slot="event-stop" className={styles.venueBody}>
                        {facts(location, false)}
                        <HowToReserve isEnded={state === "closed"} />
                        <Stalls
                          key={location.id}
                          campaignSlug={campaign.slug}
                          stalls={stalls}
                          isEnded={state === "closed"}
                          locale={locale}
                          initialContentLocale={initialContentLocale}
                          initialTranslations={initialTranslations}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : single && (
          <section data-slot="event-stop" aria-labelledby="event-location-name" className={styles.singleBody}>
            <HowToReserve isEnded={singleEnded} />
            <Stalls
              campaignSlug={campaign.slug}
              stalls={stallsByLocation.get(single.id) ?? []}
              isEnded={singleEnded}
              locale={locale}
              initialContentLocale={initialContentLocale}
              initialTranslations={initialTranslations}
            />
          </section>
        )}
      </div>
    </>
  );
}

/** About text clamped to a few lines; Read more appears only when the text is actually cut off. */
function AboutBody({ text, control, isOpen, onToggle }: { text: string; control: ReactNode; isOpen: boolean; onToggle: () => void }) {
  const { t } = useTranslation("customer");
  const textRef = useRef<HTMLParagraphElement>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);

  useEffect(() => {
    const element = textRef.current;
    if (!element || isOpen) return;
    const measure = () => setIsOverflowing(element.scrollHeight > element.clientHeight + 2);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, isOpen]);

  return (
    <>
      <p ref={textRef} id="campaign-about" className={styles.about} data-open={isOpen}>{text}</p>
      {control && <p className={styles.aboutControl}>{control}</p>}
      {(isOverflowing || isOpen) && (
        <button type="button" className={styles.moreButton} aria-expanded={isOpen} aria-controls="campaign-about" onClick={onToggle}>
          {t(isOpen ? "ui.promotionCampaigns.showLess" : "ui.promotionCampaigns.readMore")}
        </button>
      )}
    </>
  );
}
