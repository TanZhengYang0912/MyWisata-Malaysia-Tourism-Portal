"use client";

import Image, { getImageProps } from "next/image";
import Link from "next/link";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { LocalizedContent } from "@/components/customer/localized-content";
import { HERO_EDGE_FALLBACK, readImageEdgeColor } from "@/lib/customer/image-edge-color";
import { DEFAULT_LOCALE, isAppLocale, type AppLocale } from "@/lib/i18n/locale";
import { countLocationStalls, formatEventShortDateRange, getTodaySessions } from "@/lib/promotion-campaigns/locations";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";

const MAX_CAMPAIGNS = 4;

/** "Open today · until Dec 31" while a stop runs today (the latest end among today's stops), else "Coming soon · from …". */
function heroStatus(campaign: PromotionCampaignPublic, locale: AppLocale, now: Date) {
  const sessions = getTodaySessions(campaign.locations, now);
  if (sessions.kind === "over") return null;
  if (sessions.kind === "next") return { open: false, date: formatEventShortDateRange(sessions.date, sessions.date, locale) };
  const today = sessions.kind === "open" ? sessions.locations : [sessions.location];
  const endsOn = today.map((location) => location.endsOn).sort().at(-1) ?? today[0].endsOn;
  return { open: true, date: formatEventShortDateRange(endsOn, endsOn, locale) };
}

/**
 * Home's first screen: one full-bleed event at a time, a 6 s progress bar per event that moves to the next
 * when it fills, and a pause button. WAI carousel pattern with picker buttons. Callers pass at least one campaign.
 */
export function HomeEventHero({ campaigns, titleClassName = "" }: { campaigns: PromotionCampaignPublic[]; titleClassName?: string }) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const shown = campaigns.slice(0, MAX_CAMPAIGNS);
  const [index, setIndex] = useState(0);
  // Bumped on every pick so the selected bar restarts from empty.
  const [cycle, setCycle] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  // The clock is read after mount so server and client markup agree.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setNow(new Date());
      setReducedMotion(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Each photo's edge colour, read once in the browser from a small same-origin rendition (D4, B5).
  const [edgeColors, setEdgeColors] = useState<Record<string, string>>({});
  const sampled = useRef(new Set<string>());
  const posterKey = shown.map((campaign) => `${campaign.id}|${campaign.posterUrl ?? ""}`).join(",");
  // No cancel flag: Strict Mode runs this twice and the ref skips the second run, so a cancelled first run would
  // drop every colour. Setting state after unmount is a no-op, and each photo is still read only once.
  useEffect(() => {
    for (const entry of posterKey.split(",")) {
      const [id, posterUrl] = entry.split("|");
      if (!posterUrl || sampled.current.has(id)) continue;
      sampled.current.add(id);
      const { src } = getImageProps({ src: posterUrl, alt: "", width: 64, height: 80 }).props;
      void readImageEdgeColor(src).then((color) => {
        if (color) setEdgeColors((colors) => ({ ...colors, [id]: color }));
      });
    }
  }, [posterKey]);

  const current = shown[Math.min(index, shown.length - 1)];
  const rotates = shown.length > 1;
  const status = now ? heroStatus(current, locale, now) : null;
  const select = (next: number) => { setIndex(next); setCycle((value) => value + 1); };

  return (
    <section
      aria-label={t("ui.home.campaigns")}
      aria-roledescription={t("ui.accessibility.carousel")}
      className={`${titleClassName} relative isolate h-[620px] overflow-hidden bg-[rgb(var(--hero-edge))] text-[#f7faff] sm:h-[680px] ${reducedMotion ? "" : "transition-colors duration-[400ms]"}`}
      style={{ "--hero-edge": edgeColors[current.id] ?? HERO_EDGE_FALLBACK } as CSSProperties}
    >
      {shown.map((campaign, position) => campaign.posterUrl && (
        <Image
          key={campaign.id}
          src={campaign.posterUrl}
          alt=""
          fill
          sizes="100vw"
          priority={position === 0}
          className={`object-cover object-[center_55%] ${reducedMotion ? "" : "transition-opacity duration-[800ms]"} ${position === index ? "opacity-100" : "opacity-0"}`}
        />
      ))}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[linear-gradient(0deg,rgb(var(--hero-edge)/.9)_0%,rgb(var(--hero-edge)/.45)_45%,transparent_72%),linear-gradient(90deg,rgb(var(--hero-edge)/.88)_0%,rgb(var(--hero-edge)/.3)_9%,transparent_18%),linear-gradient(270deg,rgb(var(--hero-edge)/.6)_0%,transparent_18%),linear-gradient(180deg,rgb(var(--hero-edge)/.82)_0%,rgb(var(--hero-edge)/.25)_10%,transparent_20%)] sm:bg-[linear-gradient(270deg,rgb(var(--hero-edge)/.8)_0%,rgb(var(--hero-edge)/.28)_46%,transparent_66%),linear-gradient(0deg,rgb(var(--hero-edge)/.96)_0%,rgb(var(--hero-edge)/.42)_26%,transparent_46%),linear-gradient(90deg,rgb(var(--hero-edge)/.88)_0%,rgb(var(--hero-edge)/.3)_9%,transparent_18%),linear-gradient(180deg,rgb(var(--hero-edge)/.82)_0%,rgb(var(--hero-edge)/.25)_10%,transparent_20%)]" />

      <div aria-live={rotates && !paused && !reducedMotion ? "off" : "polite"} className="absolute bottom-[128px] left-4 z-10 max-w-[calc(100%-32px)] text-left sm:bottom-auto sm:left-auto sm:right-16 sm:top-[46%] sm:max-w-[min(62vw,900px)] sm:-translate-y-1/2 sm:text-right">
        <LocalizedContent entityType="promotion_campaign" entityId={current.id} field="title" sourceText={current.title}>
          {({ text, control }) => (
            <>
              <h1 key={current.id} className={`home-event-hero__title mb-[18px] text-balance font-[family-name:var(--font-discover-title)] text-[74px] font-normal italic leading-[.86] text-accent sm:mb-[26px] sm:text-[clamp(96px,11vw,168px)] ${reducedMotion ? "" : "home-event-hero__title--enter"}`}>{text}</h1>
              {control && <div className="mb-3 text-xs text-[#f7faff]/80">{control}</div>}
            </>
          )}
        </LocalizedContent>
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-end sm:gap-[18px]">
          {status && (
            <span className="inline-flex items-center gap-[7px] text-[13px] font-semibold">
              {status.open && <i aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-[#34d399] shadow-[0_0_0_3px_rgba(52,211,153,.25)]" />}
              {t(status.open ? "ui.home.eventHero.openUntil" : "ui.home.eventHero.startsOn", { date: status.date })}
            </span>
          )}
          <Link
            href={`/customer/events/${encodeURIComponent(current.slug)}`}
            className="inline-flex items-center gap-2 rounded-full border border-[rgba(247,250,255,.4)] bg-[rgb(var(--hero-edge))] px-5 py-[11px] text-[15px] font-semibold text-[#f7faff] transition-colors hover:border-accent hover:bg-accent hover:text-[#010066] focus-visible:border-accent focus-visible:bg-accent focus-visible:text-[#010066] focus-visible:outline-none"
          >
            {t("ui.home.eventHero.viewEvent")} <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>

      <div className="absolute inset-x-0 bottom-[22px] z-10 sm:bottom-[30px]">
        <div className="mx-auto flex max-w-7xl items-start gap-[14px] px-4 sm:gap-7 sm:px-6 lg:px-8">
          {rotates && (
            <>
              <div role="group" aria-label={t("ui.home.campaigns")} className="grid min-w-0 flex-1 gap-[14px] sm:gap-7" style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
                {shown.map((campaign, position) => {
                  const selected = position === index;
                  const stalls = campaign.locations.reduce((total, location) => total + countLocationStalls(campaign, location.id), 0);
                  return (
                    <button
                      key={campaign.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => select(position)}
                      className={`min-w-0 text-left transition-colors hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${selected ? "text-[#f7faff]" : "text-[rgba(247,250,255,.62)]"}`}
                    >
                      <span className="mb-3 block h-[3px] overflow-hidden rounded-sm bg-[rgba(247,250,255,.25)]">
                        {selected && (
                          <span
                            key={cycle}
                            data-hero-progress=""
                            onAnimationEnd={() => { if (!paused) select((position + 1) % shown.length); }}
                            className={`block h-full bg-accent ${reducedMotion ? "w-full" : "home-event-hero__fill"}`}
                            style={paused ? { animationPlayState: "paused" } : undefined}
                          />
                        )}
                      </span>
                      <b className="block truncate font-[family-name:var(--font-display)] text-[15px] font-medium sm:text-[18px]">{campaign.title}</b>
                      <small className="block truncate text-[13px] opacity-85">
                        {/* Two labels joined by a CSS dot, so each stays one translation. */}
                        <span className="after:mx-1 after:content-['·']">{t("ui.promotionCampaigns.locationCount", { count: campaign.locations.length })}</span>
                        <span>{t("ui.promotionCampaigns.stallCount", { count: stalls })}</span>
                      </small>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                aria-label={t(paused ? "ui.home.eventHero.play" : "ui.home.eventHero.pause")}
                onClick={() => setPaused((value) => !value)}
                className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full border border-[rgba(247,250,255,.35)] transition-colors hover:border-accent hover:bg-accent hover:text-[#010066] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
              </button>
            </>
          )}
          <Link href="/customer/explore?tab=experiences" className={`${rotates ? "hidden self-center sm:inline" : "ml-auto"} whitespace-nowrap text-sm font-semibold transition-colors hover:text-accent`}>
            {t("ui.promotionCampaigns.allEvents")} <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>

      <style jsx>{`
        .home-event-hero__fill { width: 0; animation: home-event-hero-fill 6s linear forwards; }
        .home-event-hero__title--enter { animation: home-event-hero-title 350ms cubic-bezier(0.23, 1, 0.32, 1); }
        @keyframes home-event-hero-fill { to { width: 100%; } }
        @keyframes home-event-hero-title { from { opacity: 0; transform: translateY(14px); } }
        @media (prefers-reduced-motion: reduce) {
          .home-event-hero__fill { animation: none; width: 100%; }
          .home-event-hero__title--enter { animation: none; }
        }
      `}</style>
    </section>
  );
}
