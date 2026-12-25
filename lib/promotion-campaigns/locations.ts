import { formatDate } from "@/lib/i18n/format";
import type { AppLocale } from "@/lib/i18n/locale";
import type { PromotionCampaignPublic, PromotionCampaignPublicLocation } from "./types";
import { addMalaysiaCalendarDays, getMalaysiaDateTimeLocalValue } from "@/lib/datetime/date-input";
import { malaysiaDateTimeLocalToIso } from "@/lib/datetime/malaysia";

export type AdminEventScheduleStatus = 'unconfigured' | 'upcoming' | 'operating' | 'between_sessions' | 'ended';
export function getAdminEventScheduleStatus(campaign: { starts_at: string; ends_at: string; locations?: { status?: string; starts_on: string; ends_on: string; opens_at: string; closes_at: string }[] }, now = new Date()): AdminEventScheduleStatus {
  if (Date.parse(campaign.ends_at) <= now.getTime()) return 'ended';
  const active = (campaign.locations ?? []).filter(location => location.status !== 'cancelled');
  if (!active.length) return 'unconfigured';
  const local = getMalaysiaDateTimeLocalValue(now), day = local.slice(0, 10), time = local.slice(11, 16);
  const windows = active.map(location => ({ location,
    start: Date.parse(malaysiaDateTimeLocalToIso(`${location.starts_on}T${location.opens_at.slice(0, 5)}`)),
    end: Date.parse(malaysiaDateTimeLocalToIso(`${location.ends_on}T${location.closes_at.slice(0, 5)}`)),
  }));
  if (windows.every(window => window.end <= now.getTime())) return 'ended';
  if (Date.parse(campaign.starts_at) > now.getTime() || windows.every(window => window.start > now.getTime())) return 'upcoming';
  return active.some(location => day >= location.starts_on && day <= location.ends_on && time >= location.opens_at.slice(0, 5) && time < location.closes_at.slice(0, 5)) ? 'operating' : 'between_sessions';
}

/** The session a visitor can go to next: today's if it has not closed yet, otherwise the earliest upcoming one. */
export function getNextEventSession(locations: PromotionCampaignPublicLocation[], now = new Date()): { location: PromotionCampaignPublicLocation; date: string; openNow: boolean } | null {
  const local = getMalaysiaDateTimeLocalValue(now), day = local.slice(0, 10), time = local.slice(11, 16);
  const tomorrow = addMalaysiaCalendarDays(day, 1);
  let next: { location: PromotionCampaignPublicLocation; date: string; openNow: boolean } | null = null;
  for (const location of locations) {
    const opens = location.opensAt.slice(0, 5), closes = location.closesAt.slice(0, 5);
    let candidate: { date: string; openNow: boolean } | null = null;
    if (day < location.startsOn) candidate = { date: location.startsOn, openNow: false };
    else if (day <= location.endsOn && time < closes) candidate = { date: day, openNow: time >= opens };
    else if (day <= location.endsOn && tomorrow <= location.endsOn) candidate = { date: tomorrow, openNow: false };
    if (candidate && (!next || `${candidate.date}T${opens}` < `${next.date}T${next.location.opensAt.slice(0, 5)}`)) next = { location, ...candidate };
  }
  return next;
}

/** True when any location runs on `day` (YYYY-MM-DD, Malaysia date). */
export function campaignRunsOn(campaign: Pick<PromotionCampaignPublic, "locations">, day: string): boolean {
  return campaign.locations.some((location) => location.startsOn <= day && day <= location.endsOn);
}

/** True when any location overlaps the inclusive range `from`..`to` (YYYY-MM-DD, Malaysia dates). */
export function campaignRunsBetween(campaign: Pick<PromotionCampaignPublic, "locations">, from: string, to: string): boolean {
  return campaign.locations.some((location) => location.startsOn <= to && from <= location.endsOn);
}

/** The session to show for `day`: among locations running that day, the one open now (today only), else the
 * first that has not closed yet today, else the earliest opening. openNow is only set when `day` is today in `now`. */
export function getEventSessionOn(locations: PromotionCampaignPublicLocation[], day: string, now?: Date): { location: PromotionCampaignPublicLocation; openNow?: boolean } | null {
  const running = locations
    .filter((location) => location.startsOn <= day && day <= location.endsOn)
    .sort((a, b) => a.opensAt.slice(0, 5).localeCompare(b.opensAt.slice(0, 5)));
  if (!running.length) return null;
  const local = now ? getMalaysiaDateTimeLocalValue(now) : null;
  if (!local || local.slice(0, 10) !== day) return { location: running[0] };
  const time = local.slice(11, 16);
  const open = running.find((location) => location.opensAt.slice(0, 5) <= time && time < location.closesAt.slice(0, 5));
  if (open) return { location: open, openNow: true };
  return { location: running.find((location) => time < location.closesAt.slice(0, 5)) ?? running[0], openNow: false };
}

type LocationHours = Pick<PromotionCampaignPublicLocation, "startsOn" | "endsOn" | "opensAt" | "closesAt">;

function malaysiaDayAndTime(now: Date) {
  const local = getMalaysiaDateTimeLocalValue(now);
  return { today: local.slice(0, 10), time: local.slice(11, 16) };
}

/** Locations that run on `day` (YYYY-MM-DD, Malaysia date), in the given order. Stops may overlap, so this can be many. */
export function getLocationsOnDate<T extends LocationHours>(locations: T[], day: string): T[] {
  return locations.filter((location) => location.startsOn <= day && day <= location.endsOn);
}

export type LocationDayState = "open" | "later" | "closed";

/** One location on one day it runs: closed once that day has passed or closed, open during today's hours, otherwise later. */
export function getLocationDayState(location: LocationHours, day: string, now = new Date()): LocationDayState {
  const { today, time } = malaysiaDayAndTime(now);
  if (day < today || (day === today && time >= location.closesAt.slice(0, 5))) return "closed";
  if (day > today || time < location.opensAt.slice(0, 5)) return "later";
  return "open";
}

/** First day on or after `fromDay` with a session a visitor can still go to (today counts until that location closes). */
export function getNextSessionDate(locations: LocationHours[], fromDay: string, now = new Date()): string | null {
  const { today, time } = malaysiaDayAndTime(now);
  let next: string | null = null;
  for (const location of locations) {
    let day = [fromDay, today, location.startsOn].reduce((a, b) => (a > b ? a : b));
    if (day === today && time >= location.closesAt.slice(0, 5)) day = addMalaysiaCalendarDays(day, 1);
    if (day <= location.endsOn && (!next || day < next)) next = day;
  }
  return next;
}

export type TodaySessions<T> =
  | { kind: "open"; locations: T[] }
  | { kind: "later"; location: T; count: number }
  | { kind: "next"; date: string; locations: T[] }
  | { kind: "over" };

/** Summary for the event header: every location open now (stops overlap), else today's next opening, else the next session day. */
export function getTodaySessions<T extends LocationHours>(locations: T[], now = new Date()): TodaySessions<T> {
  const { today } = malaysiaDayAndTime(now);
  const todays = getLocationsOnDate(locations, today).filter((location) => getLocationDayState(location, today, now) !== "closed");
  const openNow = todays.filter((location) => getLocationDayState(location, today, now) === "open");
  if (openNow.length) return { kind: "open", locations: openNow };
  if (todays.length) {
    const first = todays.reduce((a, b) => (b.opensAt.slice(0, 5) < a.opensAt.slice(0, 5) ? b : a));
    return { kind: "later", location: first, count: todays.length };
  }
  const date = getNextSessionDate(locations, today, now);
  return date ? { kind: "next", date, locations: getLocationsOnDate(locations, date) } : { kind: "over" };
}

/** Approved stalls at one location (each vendor stall whose locationId matches). */
export function countLocationStalls(campaign: Pick<PromotionCampaignPublic, "vendors">, locationId: string): number {
  return campaign.vendors.reduce((count, vendor) => count + vendor.stalls.filter((stall) => stall.locationId === locationId).length, 0);
}

export type EventLocationPhase = "ended" | "running" | "upcoming";

/** Date-based phase of one location in Malaysia time: ended once its last day has closed, upcoming before its first day. */
export function getEventLocationPhase(location: Pick<PromotionCampaignPublicLocation, "startsOn" | "endsOn" | "closesAt">, now = new Date()): EventLocationPhase {
  const local = getMalaysiaDateTimeLocalValue(now), day = local.slice(0, 10), time = local.slice(11, 16);
  if (day > location.endsOn || (day === location.endsOn && time >= location.closesAt.slice(0, 5))) return "ended";
  return day < location.startsOn ? "upcoming" : "running";
}

/**
 * Rows of a folded stop list (`end` exclusive): every stop when there are `foldAt` or fewer, else `foldAt` rows from the
 * first stop that has not ended (the last ones once all have ended). Folding away a single stop saves no space, so it never happens.
 */
export function getStopListWindow(phases: EventLocationPhase[], foldAt = 3): { start: number; end: number } {
  const count = phases.length;
  if (count <= foldAt) return { start: 0, end: count };
  const firstLive = phases.findIndex((phase) => phase !== "ended");
  let start = Math.min(firstLive < 0 ? count - foldAt : firstLive, count - foldAt);
  let end = start + foldAt;
  if (start === 1) start = 0;
  if (count - end === 1) end = count;
  return { start, end };
}

/** Status label for a location's phase (stops stepper, stall page "Also at"). */
export const PHASE_LABEL_KEY: Record<EventLocationPhase, string> = {
  ended: "ui.promotionCampaigns.locationEnded",
  running: "ui.promotionCampaigns.live",
  upcoming: "ui.promotionCampaigns.upcoming",
};

/** Running stop first, else the next stop to start, else the last one (every stop has ended). `locations` must be in date order. */
export function getDefaultStopId(locations: Pick<PromotionCampaignPublicLocation, "id">[], phases: Map<string, EventLocationPhase>): string | null {
  return locations.find((location) => phases.get(location.id) === "running")?.id
    ?? locations.find((location) => phases.get(location.id) === "upcoming")?.id
    ?? locations.at(-1)?.id
    ?? null;
}

export function getEventOperationalLabelKey(campaign: Pick<PromotionCampaignPublic, "visibility" | "operationalStatus">): string {
  // Customers never see "between sessions"; the event is simply on (the detail page shows today's hours).
  if (campaign.operationalStatus === "between_sessions") return "ui.promotionCampaigns.ongoing";
  if (campaign.operationalStatus === "operating") return "ui.promotionCampaigns.operating";
  if (campaign.operationalStatus === "upcoming") return "ui.promotionCampaigns.upcoming";
  return campaign.visibility === "live" ? "ui.promotionCampaigns.live" : "ui.promotionCampaigns.upcoming";
}

// Location dates are plain calendar dates (YYYY-MM-DD) and hours are plain
// wall-clock times (HH:MM), both already in Malaysia time. Formatting them in
// UTC stops the browser's own timezone from shifting the day or hour.

export function formatEventDate(isoDate: string, locale: AppLocale): string {
  return formatDate(`${isoDate}T00:00:00Z`, locale, { timeZone: "UTC" });
}

export function formatEventDateRange(startsOn: string, endsOn: string, locale: AppLocale): string {
  return startsOn === endsOn
    ? formatEventDate(startsOn, locale)
    : `${formatEventDate(startsOn, locale)} – ${formatEventDate(endsOn, locale)}`;
}

/** Day and month only ("Oct 3 – 8"), for compact lists where the year is shown elsewhere. */
export function formatEventShortDateRange(startsOn: string, endsOn: string, locale: AppLocale, { omitYear = false }: { omitYear?: boolean } = {}): string {
  const format = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const start = new Date(`${startsOn}T00:00:00Z`), end = new Date(`${endsOn}T00:00:00Z`);
  if (startsOn === endsOn) return format.format(start);
  // formatRange adds both years once a range crosses the new year; a stop list beside the full dates does not need them.
  if (omitYear && startsOn.slice(0, 4) !== endsOn.slice(0, 4)) return `${format.format(start)} – ${format.format(end)}`;
  // Node joins a range with thin spaces and browsers use plain ones; the difference breaks React hydration.
  return format.formatRange(start, end).replace(/[\u2009\u202f]/g, " ");
}

export function formatEventTime(hhmm: string, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" })
    .format(new Date(`1970-01-01T${hhmm.slice(0, 5)}:00Z`));
}

export function formatEventHours(opensAt: string, closesAt: string, locale: AppLocale): string {
  return `${formatEventTime(opensAt, locale)} – ${formatEventTime(closesAt, locale)}`;
}
