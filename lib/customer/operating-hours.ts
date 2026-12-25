import type { OperatingHourWeekday, OperatingHours, OperatingHoursDay, OperatingHoursPeriod } from "@/backend/core/types";

export const DISPLAY_OPERATING_HOUR_WEEKDAYS: OperatingHourWeekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const WEEKDAY_INDEX = new Map<OperatingHourWeekday, number>(["sun", "mon", "tue", "wed", "thu", "fri", "sat"].map((day, index) => [day as OperatingHourWeekday, index]));
const CLOCK_PATTERN = /^(?:([01]\d|2[0-3]):([0-5]\d)|24:00)$/;

export type OperatingHoursCopy = {
  day?: (day: OperatingHourWeekday) => string;
  closed?: string;
  allDay?: string;
  unavailable?: string;
  /** Names a one-off date; without it only the weekly hours are listed. */
  date?: (date: string) => string;
};

export type OperatingHoursFilterOptions = {
  overnight?: boolean;
};

export function parseClockMinutes(value: string | undefined): number | null {
  if (!value || !CLOCK_PATTERN.test(value)) return null;
  if (value === "24:00") return 1440;
  const [, hour, minute] = value.match(CLOCK_PATTERN) ?? [];
  return hour && minute ? Number(hour) * 60 + Number(minute) : null;
}

export function getOperatingHoursPeriods(day: OperatingHoursDay | null | undefined): OperatingHoursPeriod[] {
  if (!day || day.closed) return [];
  if (day.allDay) return [{ open: "00:00", close: "24:00" }];

  const candidates = Array.isArray(day.periods) && day.periods.length > 0
    ? day.periods
    : [{ open: day.open, close: day.close }];
  return candidates.filter((period) => parseClockMinutes(period.open) !== null && parseClockMinutes(period.close) !== null);
}

function isAllDayPeriod(period: OperatingHoursPeriod): boolean {
  return period.open === "00:00" && period.close === "24:00";
}

/** Shops type "open 24 hours" as 00:00–24:00 or 00:00–00:00. */
export function isOpenAllDay(period: OperatingHoursPeriod): boolean {
  return isAllDayPeriod(period) || (period.open === "00:00" && period.close === "00:00");
}

function weekdayAt(index: number): OperatingHourWeekday {
  const normalized = ((index % 7) + 7) % 7;
  return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][normalized] as OperatingHourWeekday;
}

function rangesAroundDay(hours: OperatingHours, day: OperatingHourWeekday) {
  const dayIndex = WEEKDAY_INDEX.get(day) ?? 0;
  return [-1, 0, 1].flatMap((offset) => {
    const sourceDay = weekdayAt(dayIndex + offset);
    return getOperatingHoursPeriods(hours[sourceDay]).flatMap((period) => {
      const open = parseClockMinutes(period.open);
      const close = parseClockMinutes(period.close);
      if (open === null || close === null) return [];
      const start = offset * 1440 + open;
      const end = offset * 1440 + close + (close <= open && !isAllDayPeriod(period) ? 1440 : 0);
      return [{ start, end }];
    });
  });
}

function shiftDateKey(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateException(hours: OperatingHours, dateKey: string): OperatingHoursDay | undefined {
  return hours[dateKey as `${number}-${number}-${number}`] ?? undefined;
}

export function getMalaysiaDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** The weekly hours as they really are around one Malaysia date: a one-off day replaces its weekday on the day before, the day itself and the day after. */
export function getOperatingHoursOnDate<T extends OperatingHours | null | undefined>(hours: T, dateKey: string): T {
  if (!hours) return hours;
  let resolved: OperatingHours | null = null;
  for (const offset of [-1, 0, 1]) {
    const key = shiftDateKey(dateKey, offset);
    const exception = dateException(hours, key);
    if (exception) resolved = { ...(resolved ?? hours), [getMalaysiaTodayKey(new Date(`${key}T12:00:00+08:00`))]: exception };
  }
  return (resolved as T) ?? hours;
}

/** One-off days from `date` up to `days` ahead, earliest first. */
export function getUpcomingSpecialDays(hours: OperatingHours | null | undefined, date: Date = new Date(), days = 30): Array<{ date: string; schedule: OperatingHoursDay }> {
  if (!hours) return [];
  const from = getMalaysiaDateKey(date);
  const until = shiftDateKey(from, days);
  return Object.keys(hours)
    .filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key) && key >= from && key <= until)
    .sort()
    .flatMap((key) => {
      const schedule = dateException(hours, key);
      return schedule ? [{ date: key, schedule }] : [];
    });
}

function selectedDays(days: OperatingHourWeekday[]): OperatingHourWeekday[] {
  return days.length > 0 ? days : DISPLAY_OPERATING_HOUR_WEEKDAYS;
}

export function formatOperatingHours(hours: OperatingHours | null | undefined, copy: OperatingHoursCopy = {}): string {
  const unavailable = copy.unavailable || "Hours unavailable";
  if (!hours || typeof hours !== "object") return unavailable;

  const row = (label: string, schedule: OperatingHoursDay | undefined) => {
    if (!schedule) return `${label}: ${unavailable}`;
    if (schedule.closed) return `${label}: ${copy.closed || "Closed"}`;
    const periods = getOperatingHoursPeriods(schedule);
    if (periods.length === 0) return `${label}: ${unavailable}`;
    if (periods.some(isOpenAllDay)) return `${label}: ${copy.allDay || "Open 24 hours"}`;
    return `${label}: ${periods.map((period) => `${period.open}–${period.close}`).join(", ")}`;
  };
  const rows = DISPLAY_OPERATING_HOUR_WEEKDAYS.map((day) => row(copy.day?.(day) || day, hours[day]));
  const dateLabel = copy.date;
  const specialDays = dateLabel ? getUpcomingSpecialDays(hours).map(({ date, schedule }) => row(dateLabel(date), schedule)) : [];
  return [...rows, ...specialDays].join(" · ");
}

export function getMalaysiaTodayKey(date: Date = new Date()): OperatingHourWeekday {
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "Asia/Kuala_Lumpur" }).format(date).toLowerCase().slice(0, 3);
  return weekday === "sun" || weekday === "mon" || weekday === "tue" || weekday === "wed" || weekday === "thu" || weekday === "fri" || weekday === "sat"
    ? weekday
    : "mon";
}

function getMalaysiaTime(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Kuala_Lumpur" }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

function isOperatingHoursMinuteAvailable(point: number, hours: OperatingHours | null | undefined, days: OperatingHourWeekday[] = []): boolean {
  if (!hours) return false;
  return selectedDays(days).some((day) => rangesAroundDay(hours, day).some((range) => point >= range.start && point < range.end));
}

export function isOperatingHoursAtAvailable(time: string, hours: OperatingHours | null | undefined, days: OperatingHourWeekday[] = []): boolean {
  const point = parseClockMinutes(time);
  if (point === null || !hours) return false;
  return isOperatingHoursMinuteAvailable(point, hours, days);
}

export function isOperatingHoursWindowAvailable(
  timeFrom: string,
  timeTo: string,
  hours: OperatingHours | null | undefined,
  days: OperatingHourWeekday[] = [],
  options: OperatingHoursFilterOptions = {},
): boolean {
  const from = parseClockMinutes(timeFrom);
  const to = parseClockMinutes(timeTo);
  if (from === null || to === null || !hours || from === to) return false;
  if (to < from && !options.overnight) return false;
  const end = to < from ? to + 1440 : to;
  return selectedDays(days).some((day) => rangesAroundDay(hours, day).some((range) => from >= range.start && end <= range.end));
}

export function isOperatingHoursOpenNow(hours: OperatingHours | null | undefined, date: Date = new Date()): boolean {
  return isOperatingHoursMinuteAvailable(getMalaysiaTime(date), getOperatingHoursOnDate(hours, getMalaysiaDateKey(date)), [getMalaysiaTodayKey(date)]);
}

/** Open stretches inside one day, in minutes 0–1440: a period from the night before shows from 00:00, one past midnight stops at 24:00. */
export function getDayTrackSegments(hours: OperatingHours, day: OperatingHourWeekday): Array<{ start: number; end: number }> {
  const clipped = rangesAroundDay(hours, day)
    .map((range) => ({ start: Math.max(range.start, 0), end: Math.min(range.end, 1440) }))
    .filter((range) => range.start < range.end)
    .sort((left, right) => left.start - right.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of clipped) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

/** The next opening after `date` in Malaysia time, up to a week ahead; offsetDays 0 is later today. */
export function getNextOpening(hours: OperatingHours | null | undefined, date: Date = new Date()): { day: OperatingHourWeekday; time: string; offsetDays: number } | null {
  if (!hours) return null;
  const now = getMalaysiaTime(date);
  const todayIndex = WEEKDAY_INDEX.get(getMalaysiaTodayKey(date)) ?? 0;
  const todayKey = getMalaysiaDateKey(date);
  for (let offsetDays = 0; offsetDays <= 7; offsetDays += 1) {
    const day = weekdayAt(todayIndex + offsetDays);
    const opening = getOperatingHoursPeriods(dateException(hours, shiftDateKey(todayKey, offsetDays)) ?? hours[day])
      .map((period) => ({ time: period.open ?? "", minutes: parseClockMinutes(period.open) ?? 0 }))
      .filter((period) => offsetDays > 0 || period.minutes > now)
      .sort((left, right) => left.minutes - right.minutes)[0];
    if (opening) return { day, time: opening.time, offsetDays };
  }
  return null;
}

export type OutletContentHoursCopy = {
  scheduleUnavailable?: string;
  closed?: string;
  allDay?: string;
  day?: (day: string) => string;
  date?: (date: string) => string;
};

export function formatHours(hours: unknown, copy: OutletContentHoursCopy = {}): string {
  return formatOperatingHours(hours as OperatingHours | null, {
    unavailable: copy.scheduleUnavailable || "Check the outlet schedule before booking.",
    closed: copy.closed || "Closed",
    allDay: copy.allDay || "Open 24 hours",
    day: (day) => copy.day?.(day) || day.slice(0, 3).toUpperCase(),
    date: copy.date,
  });
}
