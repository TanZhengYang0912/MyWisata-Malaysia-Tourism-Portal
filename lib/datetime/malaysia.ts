const MALAYSIA_OFFSET_MILLISECONDS = 8 * 60 * 60 * 1000;
const LOCAL_DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type DateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function parseLocalDateTime(value: string): DateTimeParts {
  const match = LOCAL_DATE_TIME_PATTERN.exec(value);
  if (!match) throw new RangeError("Invalid local date-time value");

  const [, year, month, day, hour, minute, second = "00"] = match;
  const parts = {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
  };
  const malaysiaTimestamp = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const reconstructed = new Date(malaysiaTimestamp);

  if (
    reconstructed.getUTCFullYear() !== parts.year
    || reconstructed.getUTCMonth() !== parts.month - 1
    || reconstructed.getUTCDate() !== parts.day
    || reconstructed.getUTCHours() !== parts.hour
    || reconstructed.getUTCMinutes() !== parts.minute
    || reconstructed.getUTCSeconds() !== parts.second
  ) {
    throw new RangeError("Invalid local date-time value");
  }

  return parts;
}

function malaysiaTimestamp(value: string) {
  const parts = parseLocalDateTime(value);
  return Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  ) - MALAYSIA_OFFSET_MILLISECONDS;
}

/** Converts an HTML datetime-local wall time in Malaysia (UTC+08:00) to UTC ISO. */
export function malaysiaDateTimeLocalToIso(value: string) {
  return new Date(malaysiaTimestamp(value)).toISOString();
}

/** Inclusive calendar-day boundaries for an HTML date in Malaysia time. */
export function malaysiaCalendarDateToIso(value: string, boundary: "start" | "end") {
  const start = malaysiaTimestamp(`${value}T00:00`);
  return new Date(start + (boundary === "end" ? 24 * 60 * 60 * 1000 - 1 : 0)).toISOString();
}

/** Returns YYYY-MM-DD in Asia/Kuala_Lumpur (UTC+08:00). */
export function getMalaysiaTodayDate(date: Date = new Date()): string {
  return new Date(date.getTime() + MALAYSIA_OFFSET_MILLISECONDS).toISOString().slice(0, 10);
}

/** Shifts a calendar date in Asia/Kuala_Lumpur by offsetDays and returns YYYY-MM-DD. */
export function shiftMalaysiaDate(offsetDays: number, baseDate: Date = new Date()): string {
  return getMalaysiaTodayDate(new Date(baseDate.getTime() + offsetDays * 86_400_000));
}

/** Converts bare YYYY-MM-DD into inclusive MYT day-start ISO; passes full timestamps through. */
export function malaysiaDateStartIso(value: string): string {
  const trimmed = value.trim();
  if (!DATE_ONLY_PATTERN.test(trimmed)) return trimmed;
  return malaysiaCalendarDateToIso(trimmed, "start");
}

/** Converts bare YYYY-MM-DD into inclusive MYT day-end ISO; passes full timestamps through. */
export function malaysiaDateEndIso(value: string): string {
  const trimmed = value.trim();
  if (!DATE_ONLY_PATTERN.test(trimmed)) return trimmed;
  return malaysiaCalendarDateToIso(trimmed, "end");
}

export type MalaysiaDateFilterResult =
  | { ok: true; iso: string | null }
  | { ok: false };

const ISO_TIMESTAMP_WITH_OFFSET_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/i;

/**
 * Validates and normalizes a query-string date filter (`YYYY-MM-DD` or ISO-8601
 * timestamp with timezone offset) into a UTC ISO string using Malaysia calendar
 * day boundaries for bare dates. Rejects impossible dates and malformed inputs.
 */
export function parseMalaysiaDateFilterParam(
  value: string | null | undefined,
  boundary: "start" | "end",
): MalaysiaDateFilterResult {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return { ok: true, iso: null };

  if (DATE_ONLY_PATTERN.test(trimmed)) {
    try {
      return { ok: true, iso: malaysiaCalendarDateToIso(trimmed, boundary) };
    } catch {
      return { ok: false };
    }
  }

  const isoMatch = ISO_TIMESTAMP_WITH_OFFSET_PATTERN.exec(trimmed);
  if (!isoMatch) return { ok: false };
  const year = Number(isoMatch[1]);
  const month = Number(isoMatch[2]);
  const day = Number(isoMatch[3]);
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year
    || calendarCheck.getUTCMonth() !== month - 1
    || calendarCheck.getUTCDate() !== day
  ) {
    return { ok: false };
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isFinite(timestamp)) return { ok: false };
  return { ok: true, iso: new Date(timestamp).toISOString() };
}

export function isInvalidMalaysiaDateRange(startsOn: string, endsOn: string) {
  if (!startsOn || !endsOn) return false;
  try {
    return malaysiaCalendarDateToIso(endsOn, "start") < malaysiaCalendarDateToIso(startsOn, "start");
  } catch {
    return true;
  }
}

export function isMalaysiaFullDayRange(startsAt: string, endsAt: string) {
  if (!startsAt || !endsAt) return false;
  try {
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return false;
    const startDate = new Date(start.getTime() + MALAYSIA_OFFSET_MILLISECONDS).toISOString().slice(0, 10);
    const endDate = new Date(end.getTime() + MALAYSIA_OFFSET_MILLISECONDS).toISOString().slice(0, 10);
    return start.getTime() === Date.parse(malaysiaCalendarDateToIso(startDate, "start"))
      && end.getTime() === Date.parse(malaysiaCalendarDateToIso(endDate, "end"));
  } catch {
    return false;
  }
}

/** Incomplete ranges remain valid while the user is still filling the form. */
export function isInvalidDateTimeRange(startsAt: string, endsAt: string) {
  if (!startsAt || !endsAt) return false;
  try {
    return malaysiaTimestamp(endsAt) <= malaysiaTimestamp(startsAt);
  } catch {
    return true;
  }
}

/** Start of a rolling year in whole Malaysian months: the current month plus the 11 before it. */
export function malaysiaTwelveMonthStart(now: Date): Date {
  const local = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 11, 1) - 8 * 60 * 60 * 1000);
}

/** "2026-12-28 22:30" in Malaysia time: sortable in a spreadsheet and the same whatever the shop computer is set to. */
export function malaysiaCsvDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${getMalaysiaTodayDate(date)} ${date.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit' })}`;
}
