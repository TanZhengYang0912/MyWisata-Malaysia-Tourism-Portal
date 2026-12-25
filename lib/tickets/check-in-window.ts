/** Guests normally arrive before their session, so the door opens an hour ahead of the booked time. */
export const CHECK_IN_OPENS_MINUTES_BEFORE = 60;

export function isBeforeCheckInWindow(startsAt: string, nowMs = Date.now()): boolean {
  return new Date(startsAt).getTime() - CHECK_IN_OPENS_MINUTES_BEFORE * 60_000 > nowMs;
}
