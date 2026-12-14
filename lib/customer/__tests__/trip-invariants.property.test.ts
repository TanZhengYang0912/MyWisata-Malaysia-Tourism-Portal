import { describe, expect, it } from "vitest";
import { buildRouteDepartureTime } from "@/lib/routing";
import { MAX_TRIP_DAYS, tripDuration } from "../trip-name";
import {
  getTripDayDates,
  getTripItemTimeBounds,
  groupTripItemsByDay,
  hasChronologicalTripTimes,
} from "../trip-planner";
import type { TripItem } from "@/backend/domains/trips";
import { forAll, intBetween, pick, randomIsoDate, randomTime } from "@/tests/helpers/property";

function makeItem(id: string, sequence: number, scheduled_date: string | null, scheduled_time: string | null): TripItem {
  return {
    id,
    trip_id: "trip-1",
    experience_id: `exp-${id}`,
    sequence,
    scheduled_date,
    scheduled_time,
    created_at: "2026-01-01T00:00:00Z",
    source: "vendor",
    lat: 3.14,
    lng: 101.69,
    label: `Stop ${id}`,
  };
}

describe("trip planner and routing property invariants", () => {
  it("property: across 300 valid and invalid date pairs, getTripDayDates agrees strictly with tripDuration calendar bounds and MAX_TRIP_DAYS=90", async () => {
    const invalidDates = [
      "2026-02-29",
      "2026-02-30",
      "2026-04-31",
      "2026-13-01",
      "not-a-date",
    ];

    await forAll(0x74726901, 300, (rng) => {
      if (rng() < 0.2) {
        const bad = pick(rng, invalidDates);
        const good = "2026-05-05";
        expect(() => tripDuration(bad, good)).toThrow(RangeError);
        expect(getTripDayDates({ start_date: bad, end_date: good })).toEqual([]);
        expect(buildRouteDepartureTime(bad, ["10:00"], new Date("2026-01-01T00:00:00Z"))).toBeUndefined();
        return;
      }

      const start = randomIsoDate(rng, 2025, 2027);
      const spanDays = intBetween(rng, -5, 130);
      const endMs = Date.parse(`${start}T00:00:00Z`) + spanDays * 86_400_000;
      const end = new Date(endMs).toISOString().slice(0, 10);

      const days = getTripDayDates({ start_date: start, end_date: end });
      if (spanDays < 0 || spanDays + 1 > MAX_TRIP_DAYS) {
        expect(() => tripDuration(start, end)).toThrow(RangeError);
        expect(days).toEqual([]);
      } else {
        const dur = tripDuration(start, end);
        expect(days).toHaveLength(dur.days);
        expect(days[0]).toBe(start);
        expect(days[days.length - 1]).toBe(end);
      }
    });
  });

  it("property: across 200 arbitrary trip item lists, groupTripItemsByDay is an exact sequence-ordered partition", async () => {
    await forAll(0x74726902, 200, (rng) => {
      const trip = { start_date: "2026-07-01", end_date: "2026-07-04" };
      const candidateDates = ["2026-07-01", "2026-07-02", "2026-07-03", "2026-07-04", "2026-07-10", null];
      const count = intBetween(rng, 0, 18);
      const items: TripItem[] = Array.from({ length: count }, (_, idx) =>
        makeItem(`i-${idx}`, intBetween(rng, 0, 500), pick(rng, candidateDates), rng() < 0.5 ? randomTime(rng, true) : null),
      );

      const grouped = groupTripItemsByDay(trip, items);
      const flattened = [...grouped.days.flatMap((d) => d.items), ...grouped.unscheduled];

      expect(flattened).toHaveLength(items.length);
      expect(new Set(flattened.map((i) => i.id)).size).toBe(items.length);
      for (const day of grouped.days) {
        for (let i = 1; i < day.items.length; i += 1) {
          expect(day.items[i].sequence).toBeGreaterThanOrEqual(day.items[i - 1].sequence);
        }
      }
    });
  });

  it("property: across 200 valid chronological schedules, every time inside getTripItemTimeBounds [min, max] preserves chronological validity", async () => {
    await forAll(0x74726903, 200, (rng) => {
      const totalItems = intBetween(rng, 2, 7);
      const minuteMarks = new Set<number>();
      while (minuteMarks.size < totalItems) {
        minuteMarks.add(intBetween(rng, 0, 23 * 60 + 59));
      }
      const sortedMinutes = [...minuteMarks].sort((a, b) => a - b);
      const items: TripItem[] = sortedMinutes.map((mins, idx) => {
        const hh = String(Math.floor(mins / 60)).padStart(2, "0");
        const mm = String(mins % 60).padStart(2, "0");
        const timeStr = rng() < 0.25 ? null : rng() < 0.5 ? `${hh}:${mm}` : `${hh}:${mm}:${String(intBetween(rng, 0, 59)).padStart(2, "0")}`;
        return makeItem(`stop-${idx}`, idx + 1, "2026-08-15", timeStr);
      });

      expect(hasChronologicalTripTimes(items)).toBe(true);

      const targetIndex = intBetween(rng, 0, items.length - 1);
      const targetId = items[targetIndex].id;
      const bounds = getTripItemTimeBounds(items, targetId);

      if (!bounds.disabled) {
        const minMins = bounds.min ? Number(bounds.min.slice(0, 2)) * 60 + Number(bounds.min.slice(3, 5)) : 0;
        const maxMins = bounds.max ? Number(bounds.max.slice(0, 2)) * 60 + Number(bounds.max.slice(3, 5)) : 23 * 60 + 59;
        expect(minMins).toBeLessThanOrEqual(maxMins);
        const chosenMins = intBetween(rng, minMins, maxMins);
        const chosenTime = `${String(Math.floor(chosenMins / 60)).padStart(2, "0")}:${String(chosenMins % 60).padStart(2, "0")}:00`;
        const updated = items.map((item) => item.id === targetId ? { ...item, scheduled_time: chosenTime } : item);
        expect(hasChronologicalTripTimes(updated)).toBe(true);
      }
    });
  });

  it("property: across 200 random schedules and MYT instants, buildRouteDepartureTime returns either undefined or a future UTC timestamp for earliest valid HH:MM[:SS]", async () => {
    const startMs = Date.parse("2026-09-01T00:00:00Z");

    await forAll(0x74726904, 200, (rng) => {
      const now = new Date(startMs + intBetween(rng, 0, 60 * 24 * 60) * 60_000);
      const targetDate = randomIsoDate(rng, 2026, 2026);
      const times = Array.from({ length: intBetween(rng, 0, 4) }, () =>
        rng() < 0.2 ? "invalid-time" : randomTime(rng, rng() < 0.5),
      );

      const result = buildRouteDepartureTime(targetDate, times, now);
      if (result !== undefined) {
        const parsed = new Date(result);
        expect(Number.isFinite(parsed.getTime())).toBe(true);
        expect(parsed.getTime()).toBeGreaterThan(now.getTime());
      }
    });
  });
});
