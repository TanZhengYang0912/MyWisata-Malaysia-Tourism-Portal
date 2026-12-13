"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { POSTMARK_RING_LABEL, STAMP_COUNTRY_LABEL } from "@/lib/i18n/invariant-tokens";

type StampKind = "hibiscus" | "tiger" | "stall";

type TravelChapter = {
  id: "penang" | "sabah" | "terengganu" | "melaka" | "kl";
  image: string;
  coords: string;
  stamp: StampKind;
  stampArt: string;
  stampValuePrefix?: string;
  stampValueNum: string;
  stampValueSuffix?: string;
  stampTilt: string;
  objectPosition: string;
};

const CHAPTERS: readonly TravelChapter[] = [
  {
    id: "penang",
    image: "/customer/penang-home-destination.webp",
    coords: "05°24'N · 100°19'E",
    stamp: "hibiscus",
    stampArt: "/customer/envelope-stamp-hibiscus.webp",
    stampValueNum: "60",
    stampValueSuffix: "sen",
    stampTilt: "-rotate-3",
    objectPosition: "center 42%",
  },
  {
    id: "sabah",
    image: "/customer/sabah-home-destination.webp",
    coords: "06°04'N · 116°33'E",
    stamp: "tiger",
    stampArt: "/customer/envelope-stamp-tiger.webp",
    stampValuePrefix: "RM",
    stampValueNum: "1",
    stampTilt: "rotate-3",
    objectPosition: "center 38%",
  },
  {
    id: "terengganu",
    image: "/customer/terengganu-home-destination.webp",
    coords: "05°54'N · 102°44'E",
    stamp: "stall",
    stampArt: "/customer/envelope-stamp-stall.webp",
    stampValuePrefix: "RM",
    stampValueNum: "2",
    stampTilt: "-rotate-2",
    objectPosition: "center 55%",
  },
  {
    id: "melaka",
    image: "/customer/melaka-home-destination.webp",
    coords: "02°11'N · 102°15'E",
    stamp: "hibiscus",
    stampArt: "/customer/envelope-stamp-hibiscus.webp",
    stampValueNum: "60",
    stampValueSuffix: "sen",
    stampTilt: "rotate-2",
    objectPosition: "center 45%",
  },
  {
    id: "kl",
    image: "/customer/klcc-home-hero-match.webp",
    coords: "03°09'N · 101°42'E",
    stamp: "tiger",
    stampArt: "/customer/envelope-stamp-tiger.webp",
    stampValuePrefix: "RM",
    stampValueNum: "1",
    stampTilt: "-rotate-3",
    objectPosition: "center 35%",
  },
];

const SLIDE_INTERVAL_MS = 7500;

export function LoginTravelShowcase() {
  const { t } = useTranslation("auth");
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % CHAPTERS.length);
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [paused]);

  const active = CHAPTERS[activeIndex];
  const chapterCode = String(activeIndex + 1).padStart(2, "0");
  const totalCode = String(CHAPTERS.length).padStart(2, "0");

  function step(delta: number) {
    setActiveIndex((current) => (current + delta + CHAPTERS.length) % CHAPTERS.length);
  }

  return (
    <section
      aria-label={t("folio.galleryLabel")}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="order-1 relative flex w-full p-3 pb-0 sm:p-4 sm:pb-0 lg:h-dvh lg:sticky lg:top-0 lg:p-5"
    >
      <div className="group/stage relative h-[250px] w-full overflow-hidden rounded-[26px] bg-[#0B1022] shadow-[0_24px_60px_-24px_rgba(10,16,40,0.42)] ring-1 ring-inset ring-white/15 sm:h-[290px] lg:h-full lg:rounded-[34px]">
        {/* Layered destination photography with gentle crossfade & organic drift */}
        {CHAPTERS.map((chapter, index) => {
          const isCurrent = index === activeIndex;
          return (
            <div
              key={chapter.id}
              aria-hidden={!isCurrent}
              className={`absolute inset-0 transition-opacity duration-1000 ease-out ${
                isCurrent ? "opacity-100" : "pointer-events-none opacity-0"
              }`}
            >
              <Image
                src={chapter.image}
                alt={t(`folio.chapters.${chapter.id}.title`)}
                fill
                priority={index === 0}
                sizes="(min-width: 1024px) 58vw, 100vw"
                style={{ objectPosition: chapter.objectPosition }}
                className={`object-cover ${isCurrent ? "mw-login-kenburns" : "scale-105"}`}
              />
            </div>
          );
        })}

        {/* Subtle warm editorial top tint + silky bottom scrim (keeps upper sky luminous) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#080C1C]/35 via-transparent to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[66%] bg-gradient-to-t from-[#070B18]/92 via-[#070B18]/48 to-transparent"
        />
        {/* Delicate inner editorial hairline border */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-3 rounded-[20px] border border-white/12 lg:inset-4 lg:rounded-[26px]"
        />

        {/* Top Bar: GPS Coordinates Pill (left) + Authentic Perforated Malaysia Stamp & Postmark (right) */}
        <div className="relative z-10 flex items-start justify-between p-5 sm:p-6 lg:p-8">
          <div className="inline-flex items-center gap-2.5 rounded-full border border-white/18 bg-[#080C1C]/38 px-3.5 py-1.5 text-[11px] font-medium tracking-[0.14em] text-[#FAF7F2]/92 backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-[#F3C969] shadow-[0_0_8px_rgba(243,201,105,0.85)]" />
            <span className="font-mono">{active.coords}</span>
            <span className="hidden text-white/40 sm:inline">|</span>
            <span className="hidden font-mono text-white/75 sm:inline">
              {chapterCode} / {totalCode}
            </span>
          </div>

          {/* Perforated Pos Malaysia-inspired Stamp + Translucent Circular Postmark */}
          <div className="relative hidden sm:block">
            {/* Circular cancellation postmark */}
            <svg
              viewBox="0 0 120 120"
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-7 -left-14 h-24 w-24 -rotate-12 text-[#FAF7F2]/65 transition-transform duration-700 ease-out lg:h-28 lg:w-28"
            >
              <defs>
                <path
                  id="mw-login-postmark-arc"
                  d="M 60,60 m -42,0 a 42,42 0 1,1 84,0 a 42,42 0 1,1 -84,0"
                />
              </defs>
              <circle cx="60" cy="60" r="52" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 2" />
              <circle cx="60" cy="60" r="32" fill="none" stroke="currentColor" strokeWidth="0.9" />
              <text fill="currentColor" fontSize="8.8" fontWeight="600" letterSpacing="2.3">
                <textPath href="#mw-login-postmark-arc" startOffset="6%">
                  {POSTMARK_RING_LABEL}
                </textPath>
              </text>
              <path
                d="M 43 56 Q 51.5 51 60 56 T 77 56 M 43 63 Q 51.5 58 60 63 T 77 63"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
            </svg>

            {/* Perforated stamp frame */}
            <div
              className={`mw-login-stamp-wrap relative h-[108px] w-[90px] transition-transform duration-700 ease-out lg:h-[126px] lg:w-[106px] ${active.stampTilt}`}
            >
              <div
                className="mw-login-stamp"
                data-stamp-style={active.stamp}
              >
                <div className="relative flex-1 overflow-hidden bg-[#F7F1E2] shadow-[inset_0_0_0_0.75px_rgba(15,27,76,0.2)]">
                  <Image
                    src={active.stampArt}
                    alt=""
                    fill
                    sizes="110px"
                    className="object-cover"
                  />
                </div>
                <div className="flex items-baseline justify-between pt-1 font-display text-[#14146A]">
                  <span className="text-[10px] font-semibold tracking-tight lg:text-[11px]">
                    {STAMP_COUNTRY_LABEL}
                  </span>
                  <span className="text-[9.5px] font-semibold tabular-nums lg:text-[10.5px]">
                    {active.stampValuePrefix ?? ""}
                    {active.stampValueNum}
                    {active.stampValueSuffix ? (
                      <span className="ml-0.5 text-[7px] font-medium">{active.stampValueSuffix}</span>
                    ) : null}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Editorial Story & Interactive Chapter Filmstrip */}
        <div className="absolute inset-x-0 bottom-0 z-10 p-5 sm:p-6 lg:p-9">
          <div className="flex items-end justify-between gap-4">
            <div key={active.id} className="mw-login-caption-in min-w-0 max-w-xl">
              <p className="flex items-center gap-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.2em] text-[#F3C969] sm:text-[11px]">
                <span>{t(`folio.chapters.${active.id}.region`)}</span>
              </p>
              <h2 className="mt-1.5 font-display text-[26px] font-medium leading-[1.06] tracking-[-0.02em] text-[#FAF7F2] sm:text-[32px] xl:text-[42px]">
                {t(`folio.chapters.${active.id}.title`)}
              </h2>
              <p className="mt-2 hidden max-w-md text-sm leading-relaxed text-[#FAF7F2]/80 sm:block lg:text-[15px]">
                {t(`folio.chapters.${active.id}.note`)}
              </p>
            </div>

            {/* Tactile Prev / Next Micro-Arrows */}
            <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
              <button
                type="button"
                onClick={() => step(-1)}
                aria-label={t("folio.previousPostcard")}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/18 bg-black/25 text-[#FAF7F2]/90 backdrop-blur-md transition hover:border-white/38 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3C969]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                aria-label={t("folio.nextPostcard")}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/18 bg-black/25 text-[#FAF7F2]/90 backdrop-blur-md transition hover:border-white/38 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3C969]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Interactive Postcard Filmstrip Selector */}
          <div
            role="tablist"
            aria-label={t("folio.selectDestination")}
            className="mt-4 grid grid-cols-5 gap-2 sm:mt-6 sm:gap-3"
          >
            {CHAPTERS.map((chapter, index) => {
              const isCurrent = index === activeIndex;
              return (
                <button
                  key={chapter.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  onClick={() => setActiveIndex(index)}
                  className="group/tab flex flex-col gap-1.5 text-left focus-visible:outline-none"
                >
                  <span className="relative h-[2px] w-full overflow-hidden rounded-full bg-white/24">
                    {isCurrent && (
                      <span
                        key={`${chapter.id}-${paused ? "paused" : "play"}`}
                        className={`block h-full rounded-full bg-[#F3C969] ${
                          paused ? "w-full" : "mw-login-progress"
                        }`}
                      />
                    )}
                  </span>
                  <span
                    className={`hidden truncate text-[11px] font-medium tracking-wide transition-colors lg:block ${
                      isCurrent
                        ? "text-[#FAF7F2]"
                        : "text-white/55 group-hover/tab:text-white/85"
                    }`}
                  >
                    {t(`folio.chapters.${chapter.id}.short`)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
