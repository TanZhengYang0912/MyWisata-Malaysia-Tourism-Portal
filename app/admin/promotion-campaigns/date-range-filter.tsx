"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { adminFilterControlClassName } from "@/components/admin/filter-bar";
import { addMalaysiaCalendarDays } from "@/lib/datetime/date-input";
import { nextDateRange, type DateRange } from "@/lib/customer/explore-events";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { formatEventDateRange } from "@/lib/promotion-campaigns/locations";

// The popover is about 330 px tall; it opens upward when less room is left below the trigger.
const POPOVER_HEIGHT = 340;

function formatDay(day: string, locale: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

/**
 * The Events list "Dates" filter: one button and a month calendar. Two days pick a range (the same rules as Explore's
 * range calendar, `nextDateRange`); picking a single chosen day again clears it. Past days stay selectable for admins.
 */
export function DateRangeFilter({ value, onChange, today, disabled = false }: {
  value: DateRange | null;
  onChange: (next: DateRange | null) => void;
  today: string;
  disabled?: boolean;
}) {
  const { t, i18n } = useTranslation("admin");
  const { t: tCommon } = useTranslation("common");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [open, setOpen] = useState(false);
  const [upward, setUpward] = useState(false);
  const [month, setMonth] = useState(`${today.slice(0, 7)}-01`);
  const labelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  function close(refocus: boolean) {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function toggle() {
    if (open) { close(false); return; }
    const rect = triggerRef.current?.getBoundingClientRect();
    setUpward(Boolean(rect) && window.innerHeight - rect!.bottom < POPOVER_HEIGHT && rect!.top > POPOVER_HEIGHT);
    setMonth(`${(value?.from ?? today).slice(0, 7)}-01`);
    setOpen(true);
  }

  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(5, 7)) - 1;
  // Weeks start on Monday, as in the customer calendars.
  const leadingBlanks = (new Date(Date.UTC(year, monthIndex, 1)).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const days = Array.from({ length }, (_, index) => addMalaysiaCalendarDays(month, index));
  const weekdays = Array.from({ length: 7 }, (_, index) => formatDay(addMalaysiaCalendarDays("2024-01-01", index), locale, { weekday: "short" }));
  const shiftMonth = (step: number) => setMonth(new Date(Date.UTC(year, monthIndex + step, 1)).toISOString().slice(0, 10));

  return (
    <div ref={wrapperRef} className="flex items-center text-xs text-muted-foreground">
      <span id={labelId}>{t("promotionCampaigns.list.dates")}</span>
      <div className="relative ml-2">
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-labelledby={`${labelId} ${labelId}-value`}
          onClick={toggle}
          className={`${adminFilterControlClassName} inline-flex min-w-[220px] items-center gap-2 text-left ${value ? "pr-9" : ""}`}
        >
          <CalendarDays size={15} aria-hidden="true" className="shrink-0" />
          <span id={`${labelId}-value`} className={`min-w-0 truncate ${value ? "text-foreground" : "text-muted-foreground"}`}>
            {value ? formatEventDateRange(value.from, value.to, locale) : t("promotionCampaigns.list.anyDates")}
          </span>
        </button>
        {value && (
          <button
            type="button"
            disabled={disabled}
            aria-label={t("promotionCampaigns.list.clearDates")}
            onClick={() => onChange(null)}
            className="absolute right-2.5 top-1/2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
          >
            <X size={12} aria-hidden="true" />
          </button>
        )}
        {open && (
          <div
            role="dialog"
            aria-label={t("promotionCampaigns.list.chooseDates")}
            className={`absolute right-0 z-30 w-[272px] rounded-xl border border-border bg-card p-2.5 text-foreground shadow-[0_12px_30px_rgba(15,27,76,0.14)] ${upward ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]"}`}
          >
            <div className="mb-1 flex items-center justify-between">
              <Button type="button" variant="ghost" size="icon" className="size-8 rounded-full" aria-label={t("promotionCampaigns.list.previousMonth")} onClick={() => shiftMonth(-1)}>
                <ChevronLeft size={16} aria-hidden="true" />
              </Button>
              <strong aria-live="polite" className="text-[13.5px] font-semibold">{formatDay(month, locale, { month: "long", year: "numeric" })}</strong>
              <Button type="button" variant="ghost" size="icon" className="size-8 rounded-full" aria-label={t("promotionCampaigns.list.nextMonth")} onClick={() => shiftMonth(1)}>
                <ChevronRight size={16} aria-hidden="true" />
              </Button>
            </div>
            <div className="grid grid-cols-7 gap-y-0.5 text-center">
              {weekdays.map((weekday) => <span key={weekday} aria-hidden="true" className="pb-0.5 pt-1 text-[11px] text-muted-foreground">{weekday}</span>)}
              {Array.from({ length: leadingBlanks }, (_, index) => <span key={`blank-${index}`} />)}
              {days.map((day, index) => {
                const chosen = day === value?.from || day === value?.to;
                const between = !chosen && Boolean(value && day > value.from && day < value.to);
                return (
                  <button
                    key={day}
                    type="button"
                    data-day={day}
                    data-in-range={between || undefined}
                    aria-pressed={chosen}
                    aria-label={formatDay(day, locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
                    onClick={() => onChange(nextDateRange(value, day))}
                    className={`h-[34px] text-[13px] tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${chosen
                      ? "rounded-lg bg-primary font-semibold text-primary-foreground"
                      : between ? "rounded-none bg-primary/[0.07]" : "rounded-lg hover:bg-secondary"} ${day === today && !chosen ? "font-semibold ring-1 ring-inset ring-border" : ""}`}
                  >
                    {index + 1}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-border pt-2">
              <Button type="button" variant="ghost" size="sm" disabled={!value} onClick={() => onChange(null)}>{tCommon("filters.clear")}</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => close(true)}>{t("promotionCampaigns.list.done")}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
