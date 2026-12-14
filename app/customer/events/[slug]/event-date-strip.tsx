"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { addMalaysiaCalendarDays } from "@/lib/datetime/date-input";
import type { AppLocale } from "@/lib/i18n/locale";
import styles from "./promotion-campaign-detail.module.css";

// Server render has no layout to measure; this runs before paint in the browser only.
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const utc = (day: string) => new Date(`${day}T00:00:00Z`);

/** One button per calendar day of the event. Dots show how many locations run that day; overlapping stops simply add dots. */
export function EventDateStrip({ firstDay, lastDay, today, selected, countOn, nextDate, locale, onSelect }: {
  firstDay: string;
  lastDay: string;
  today: string;
  selected: string;
  countOn: (day: string) => number;
  /** Next day after `selected` that still has a session, for the jump button. */
  nextDate: string | null;
  locale: AppLocale;
  onSelect: (day: string) => void;
}) {
  const { t } = useTranslation("customer");
  const stripRef = useRef<HTMLDivElement>(null);
  const center = useRef<"instant" | "smooth" | null>("instant");
  const [edges, setEdges] = useState({ left: false, right: false });

  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const month = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  const fullDate = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const days: string[] = [];
  for (let day = firstDay; day <= lastDay && days.length < 400; day = addMalaysiaCalendarDays(day, 1)) days.push(day);

  const measure = () => {
    const strip = stripRef.current;
    if (!strip) return;
    const left = strip.scrollLeft > 2, right = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2;
    setEdges((current) => (current.left === left && current.right === right ? current : { left, right }));
  };

  // Centre the chosen day on first paint and after the Today / Next jumps; a tap on a visible day leaves the strip still.
  useBrowserLayoutEffect(() => {
    const strip = stripRef.current, mode = center.current;
    const button = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
    center.current = null;
    if (!strip || !button || !mode) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    strip.scrollTo({ left: button.offsetLeft - strip.clientWidth / 2 + button.offsetWidth / 2, behavior: mode === "smooth" && !reduceMotion ? "smooth" : "auto" });
    measure();
  }, [selected]);

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, []);

  const jump = (day: string) => {
    center.current = "smooth";
    onSelect(day);
  };
  const page = (direction: 1 | -1) => {
    const strip = stripRef.current;
    if (!strip) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    strip.scrollBy({ left: direction * strip.clientWidth * 0.8, behavior: reduceMotion ? "auto" : "smooth" });
  };
  // Arrow keys move between days that have sessions; only the chosen day is in the Tab order.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const buttons = [...(stripRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const next = buttons[buttons.indexOf(document.activeElement as HTMLButtonElement) + (event.key === "ArrowRight" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <div className={styles.when}>
      <div className={styles.whenHead}>
        <h2 className={styles.sectionHeading}>{t("ui.promotionCampaigns.whichDay")}</h2>
        <div className={styles.jumps}>
          <button type="button" className={styles.jump} disabled={selected === today || countOn(today) === 0} onClick={() => jump(today)}>
            {t("ui.promotionCampaigns.jumpToday")}
          </button>
          <button type="button" className={styles.jump} disabled={!nextDate} onClick={() => nextDate && jump(nextDate)}>
            {t("ui.promotionCampaigns.jumpNext")}
          </button>
        </div>
      </div>
      <div className={styles.stripWrap} data-more-left={edges.left} data-more-right={edges.right}>
        <button type="button" className={styles.stripArrow} data-side="left" aria-label={t("ui.promotionCampaigns.earlierDates")} tabIndex={-1} hidden={!edges.left} onClick={() => page(-1)}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <div ref={stripRef} className={styles.strip} role="group" aria-label={t("ui.promotionCampaigns.datePicker.chooseDate")} onScroll={measure} onKeyDown={onKeyDown}>
          {days.map((day, index) => {
            const count = countOn(day);
            const date = utc(day);
            const isWeekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
            const monthStart = index === 0 || day.endsWith("-01");
            const label = fullDate.format(date);
            return (
              <button
                key={day}
                type="button"
                className={styles.day}
                data-weekend={isWeekend || undefined}
                data-past={day < today || undefined}
                data-today={day === today || undefined}
                data-month={monthStart ? month.format(date) : undefined}
                data-first={index === 0 || undefined}
                disabled={count === 0}
                aria-pressed={day === selected}
                tabIndex={day === selected ? 0 : -1}
                aria-label={count ? t("ui.promotionCampaigns.dayLabel", { date: label, count }) : t("ui.promotionCampaigns.dayLabelNone", { date: label })}
                onClick={() => onSelect(day)}
              >
                <span className={styles.dayWeek}>{day === today ? t("ui.promotionCampaigns.jumpToday") : weekday.format(date)}</span>
                <span className={styles.dayNumber}>{Number(day.slice(8))}</span>
                <span className={styles.pips} aria-hidden="true">
                  {count > 3 ? <><i /><i /><b>+{count - 2}</b></> : Array.from({ length: count }, (_, pip) => <i key={pip} />)}
                </span>
              </button>
            );
          })}
        </div>
        <button type="button" className={styles.stripArrow} data-side="right" aria-label={t("ui.promotionCampaigns.laterDates")} tabIndex={-1} hidden={!edges.right} onClick={() => page(1)}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
