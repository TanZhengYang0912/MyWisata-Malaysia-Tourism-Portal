import type { AppLocale } from "@/lib/i18n/locale";

const RAW_UUID_PATTERN = /\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/**
 * Replaces raw 36-character UUIDs embedded in legacy notification copy with a
 * readable 8-character uppercase short reference (e.g. `#82AE26C2`).
 */
export function humanizeNotificationText(text: string): string {
  if (!text) return text;
  return text.replace(RAW_UUID_PATTERN, (_, prefix: string) => `#${prefix.toUpperCase()}`);
}

export type RelativeTimeTranslator = (
  key: string,
  options?: { count?: number },
) => string;

/**
 * Formats a notification timestamp into a compact relative label (`2h ago`,
 * `3d ago`) for recent entries and a calm short date (`Sep 8`) for older ones.
 */
export function formatNotificationTime(
  isoDate: string,
  locale: AppLocale,
  translate: RelativeTimeTranslator,
  nowMs: number = Date.now(),
): string {
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) return "";

  const diffSeconds = Math.floor((nowMs - parsed) / 1000);
  if (diffSeconds >= 0 && diffSeconds < 60) {
    return translate("ui.place.localNotes.justNow");
  }
  if (diffSeconds >= 60 && diffSeconds < 3600) {
    const minutes = Math.floor(diffSeconds / 60);
    return translate("ui.place.localNotes.minutesAgo", { count: minutes });
  }
  if (diffSeconds >= 3600 && diffSeconds < 86_400) {
    const hours = Math.floor(diffSeconds / 3600);
    return translate("ui.place.localNotes.hoursAgo", { count: hours });
  }
  if (diffSeconds >= 86_400 && diffSeconds < 7 * 86_400) {
    const days = Math.floor(diffSeconds / 86_400);
    return translate("ui.place.localNotes.daysAgo", { count: days });
  }

  const targetDate = new Date(parsed);
  const currentYear = new Date(nowMs).getFullYear();
  const options: Intl.DateTimeFormatOptions = targetDate.getFullYear() === currentYear
    ? { month: "short", day: "numeric" }
    : { month: "short", day: "numeric", year: "numeric" };

  return new Intl.DateTimeFormat(locale, options).format(targetDate);
}
