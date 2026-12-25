"use client";

import { Clock3 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OperatingHourWeekday, OperatingHours, OperatingHoursDay } from "@/backend/core/types";
import { DISPLAY_OPERATING_HOUR_WEEKDAYS, getMalaysiaDateKey, getMalaysiaTodayKey, getOperatingHoursOnDate, getOperatingHoursPeriods, getUpcomingSpecialDays, isOpenAllDay } from "@/lib/customer/operating-hours";

export function formatSpecialDate(date: string, locale = "en") {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
}

export function formatPeriods(hours: OperatingHours | null | undefined, day: OperatingHourWeekday, closedLabel: string, unavailableLabel: string, allDayLabel: string) {
  return formatSchedule(hours?.[day], closedLabel, unavailableLabel, allDayLabel);
}

export function formatSchedule(schedule: OperatingHoursDay | null | undefined, closedLabel: string, unavailableLabel: string, allDayLabel: string) {
  if (!schedule || schedule.closed) return closedLabel;
  const periods = getOperatingHoursPeriods(schedule);
  if (periods.length === 0) return unavailableLabel;
  if (periods.some(isOpenAllDay)) return allDayLabel;
  return periods.map((period) => `${period.open}–${period.close}`).join(", ");
}

export function OperatingHoursSummary({ hours, currentlyOpen, compact = false, inverse = false }: { hours?: OperatingHours | null; currentlyOpen?: boolean; compact?: boolean; inverse?: boolean }) {
  const { t, i18n } = useTranslation("customer");
  if (!hours) return null;

  const today = getMalaysiaTodayKey();
  const todayLabel = formatPeriods(getOperatingHoursOnDate(hours, getMalaysiaDateKey()), today, t("ui.operatingHours.closed"), t("ui.operatingHours.unavailable"), t("ui.operatingHours.allDay"));
  const statusLabel = currentlyOpen === undefined
    ? null
    : currentlyOpen ? t("ui.operatingHours.openNow") : t("ui.operatingHours.closedNow");

  const mutedText = inverse ? "text-white/75" : "text-muted-foreground";
  const strongText = inverse ? "text-white" : "text-foreground";
  const openText = inverse ? "font-semibold text-emerald-300" : "font-semibold text-emerald-700 dark:text-emerald-200";
  const iconText = currentlyOpen ? (inverse ? "text-emerald-300" : "text-emerald-600 dark:text-emerald-300") : mutedText;

  return (
    <details className={compact ? `group text-xs ${inverse ? "text-white/85" : "text-muted-foreground"}` : "rounded-xl border border-border/70 bg-background/60 p-3 text-sm"}>
      <summary className={compact ? "grid cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 gap-y-0.5 [&::-webkit-details-marker]:hidden" : "flex cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden"}>
        <Clock3 size={compact ? 11 : 14} aria-hidden="true" className={iconText} />
        <span className={compact ? "col-start-2 flex min-w-0 flex-wrap items-center gap-x-1" : "contents"}>
          <span className={`font-semibold ${strongText}${compact ? " whitespace-nowrap" : ""}`}>{t("ui.labels.operatingHours")}</span>
          {statusLabel && <span className={`${currentlyOpen ? openText : mutedText}${compact ? " whitespace-nowrap" : ""}`}>· {statusLabel}</span>}
        </span>
        <span className="col-start-2 min-w-0 break-words whitespace-normal leading-snug"><span aria-hidden="true">·</span> {t(`ui.labels.days.${today}`)} {todayLabel}</span>
      </summary>
      <div className={compact ? `mt-2 space-y-1 border-t ${inverse ? "border-white/20" : "border-border/60"} pt-2` : "mt-3 space-y-2 border-t border-border/60 pt-3"}>
        {DISPLAY_OPERATING_HOUR_WEEKDAYS.map((day) => (
          <div key={day} className="flex items-start justify-between gap-4">
            <span className={`font-semibold ${strongText}`}>{t(`ui.labels.days.${day}`)}</span>
            <span className={`text-right ${mutedText}`}>{formatPeriods(hours, day, t("ui.operatingHours.closed"), t("ui.operatingHours.unavailable"), t("ui.operatingHours.allDay"))}</span>
          </div>
        ))}
        {getUpcomingSpecialDays(hours).map(({ date, schedule }) => (
          <div key={date} data-special-day={date} className="flex items-start justify-between gap-4">
            <span className={`font-semibold ${strongText}`}>{formatSpecialDate(date, i18n?.resolvedLanguage)}</span>
            <span className={`text-right ${mutedText}`}>{formatSchedule(schedule, t("ui.operatingHours.closed"), t("ui.operatingHours.unavailable"), t("ui.operatingHours.allDay"))}</span>
          </div>
        ))}
      </div>
    </details>
  );
}
