import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetOpenMeteoCacheForTests,
  getOpenMeteoForecast,
} from "@/lib/weather/open-meteo";
import {
  __resetOpenMeteoOverlayCacheForTests,
  getOpenMeteoOverlay,
} from "@/lib/weather/open-meteo-overlay";
import { evaluateForecastRisk, evaluateForecastRiskAtHour } from "@/lib/weather/risk";

/** Deterministic seeded PRNG (Mulberry32) for reproducible property-based tests. */
function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function formatUtcDate(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

function formatMalaysiaDate(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(isoDate: string, deltaDays: number) {
  return formatUtcDate(Date.parse(`${isoDate}T00:00:00Z`) + deltaDays * 86_400_000);
}

describe("Open-Meteo property-based invariants", () => {
  beforeEach(() => {
    __resetOpenMeteoCacheForTests();
    __resetOpenMeteoOverlayCacheForTests();
  });

  it("property: across 300 random UTC/MYT instants and date offsets, past dates never fetch (unavailable_past) and beyond-UTC-horizon dates never fetch (unavailable_yet)", async () => {
    const rng = makeRng(0x20261213);
    const baseMs = Date.parse("2026-01-01T00:00:00.000Z");

    for (let trial = 0; trial < 300; trial += 1) {
      // Sample across the full 2026 calendar including leap/month boundaries and 16:00-23:59Z where MYT is next day.
      const randomMinuteOffset = Math.floor(rng() * 365 * 24 * 60);
      const now = new Date(baseMs + randomMinuteOffset * 60_000);
      const todayMYT = formatMalaysiaDate(now);
      const todayUTC = now.toISOString().slice(0, 10);
      const offsetDays = Math.floor(rng() * 51) - 20; // -20 .. +30 relative to MYT
      const targetDate = addDays(todayMYT, offsetDays);
      const daysMYT = Math.round((Date.parse(`${targetDate}T00:00:00Z`) - Date.parse(`${todayMYT}T00:00:00Z`)) / 86_400_000);
      const daysUTC = Math.round((Date.parse(`${targetDate}T00:00:00Z`) - Date.parse(`${todayUTC}T00:00:00Z`)) / 86_400_000);
      const hour = Math.floor(rng() * 24);

      if (daysMYT < 0 || daysMYT > 15 || daysUTC > 15) {
        const forecastFetcher = vi.fn();
        const overlayFetcher = vi.fn();
        const [forecast, overlay] = await Promise.all([
          getOpenMeteoForecast(
            { latitude: 5.4488, longitude: 100.2156, date: targetDate },
            { fetcher: forecastFetcher as typeof fetch, now: () => now },
          ),
          getOpenMeteoOverlay(
            { coordinates: [{ latitude: 5.4488, longitude: 100.2156 }], date: targetDate, hour },
            { fetcher: overlayFetcher as typeof fetch, now: () => now },
          ),
        ]);

        const expected = daysMYT < 0 ? "unavailable_past" : "unavailable_yet";
        expect(forecast.availability).toBe(expected);
        expect(overlay.availability).toBe(expected);
        expect(forecastFetcher).not.toHaveBeenCalled();
        expect(overlayFetcher).not.toHaveBeenCalled();

        // Risk safety invariant: non-forecast availability must never be classified as low risk ("none").
        expect(evaluateForecastRisk(forecast).level).toBe("unknown");
        expect(evaluateForecastRiskAtHour(forecast, hour).level).toBe("unknown");
      } else {
        // Partition invariant: any date passing both guards is guaranteed to be within [0, 15] in both MYT and UTC.
        expect(daysMYT).toBeGreaterThanOrEqual(0);
        expect(daysMYT).toBeLessThanOrEqual(15);
        expect(daysUTC).toBeGreaterThanOrEqual(0);
        expect(daysUTC).toBeLessThanOrEqual(15);
      }
    }
  });

  it("property: across invalid calendar dates (Feb 29 non-leap, Feb 30, Apr 31, month 13, malformed), adapters fail closed as unavailable with zero fetches", async () => {
    const invalidDates = [
      "2026-02-29",
      "2026-02-30",
      "2026-04-31",
      "2026-06-31",
      "2026-09-31",
      "2026-11-31",
      "2026-13-01",
      "2026-00-10",
      "2026-12-00",
      "2026-12-32",
      "2026-12-13T12:00",
      "not-a-date",
      "",
    ];
    const now = new Date("2026-02-28T10:00:00.000Z");

    for (const badDate of invalidDates) {
      const forecastFetcher = vi.fn();
      const overlayFetcher = vi.fn();
      const [forecast, overlay] = await Promise.all([
        getOpenMeteoForecast(
          { latitude: 5.4, longitude: 100.3, date: badDate },
          { fetcher: forecastFetcher as typeof fetch, now: () => now },
        ),
        getOpenMeteoOverlay(
          { coordinates: [{ latitude: 5.4, longitude: 100.3 }], date: badDate, hour: 12 },
          { fetcher: overlayFetcher as typeof fetch, now: () => now },
        ),
      ]);

      expect(forecast.availability).toBe("unavailable");
      expect(overlay.availability).toBe("unavailable");
      expect(forecastFetcher).not.toHaveBeenCalled();
      expect(overlayFetcher).not.toHaveBeenCalled();
    }
  });

  it("property: across 60 random in-horizon future dates, an Open-Meteo out-of-range 400 always maps to unavailable_yet", async () => {
    const rng = makeRng(0x400f00d1);
    const now = new Date("2026-12-13T01:00:00.000Z");
    const reasons = [
      "Parameter 'start_date' is out of allowed range from 2026-09-10 to 2026-12-27",
      "Out of allowed range",
      "parameter 'end_date' is OUT OF ALLOWED RANGE",
    ];

    for (let trial = 0; trial < 60; trial += 1) {
      const dayOffset = Math.floor(rng() * 16); // 0 .. 15
      const targetDate = addDays("2026-12-13", dayOffset);
      const lat = Number((1.2 + rng() * 5.2).toFixed(4));
      const lng = Number((99.8 + rng() * 18.5).toFixed(4));
      const reason = reasons[trial % reasons.length];

      const forecastFetcher = vi.fn(async () => new Response(JSON.stringify({ error: true, reason }), { status: 400 }));
      const overlayFetcher = vi.fn(async () => new Response(JSON.stringify({ error: true, reason }), { status: 400 }));

      const [forecast, overlay] = await Promise.all([
        getOpenMeteoForecast(
          { latitude: lat, longitude: lng, date: targetDate },
          { fetcher: forecastFetcher as typeof fetch, now: () => now },
        ),
        getOpenMeteoOverlay(
          { coordinates: [{ latitude: lat, longitude: lng }], date: targetDate, hour: trial % 24 },
          { fetcher: overlayFetcher as typeof fetch, now: () => now },
        ),
      ]);

      expect(forecast.availability).toBe("unavailable_yet");
      expect(overlay.availability).toBe("unavailable_yet");
    }
  });

  it("property: across 60 random snapped/duplicate Open-Meteo grid responses, overlay cells are deduplicated and precipitationMm is always non-negative", async () => {
    const rng = makeRng(0x621d0003);
    const now = new Date("2026-12-13T01:00:00.000Z");

    for (let trial = 0; trial < 60; trial += 1) {
      const date = addDays("2026-12-13", trial % 14);
      const hour = Math.floor(rng() * 24);
      const hourStr = `${date}T${String(hour).padStart(2, "0")}:00`;
      const baseLat = 4.5 + rng() * 1.5;
      const baseLng = 100.1 + rng() * 1.5;
      const requested = Array.from({ length: 6 }, (_, index) => ({
        latitude: Number((baseLat + (index % 3) * 0.02).toFixed(4)),
        longitude: Number((baseLng + Math.floor(index / 3) * 0.02).toFixed(4)),
      }));

      const payload = requested.map((point, index) => {
        // Force frequent duplicate snapped cells within 0.25 degrees.
        const snappedLat = Number((point.latitude + (index % 2 === 0 ? 0 : -0.02)).toFixed(4));
        const snappedLng = Number((point.longitude + (index % 3 === 0 ? 0 : -0.01)).toFixed(4));
        const rawPrecip = rng() < 0.2 ? -0.01 : Number((rng() * 12).toFixed(2));
        return {
          latitude: snappedLat,
          longitude: snappedLng,
          timezone: "Asia/Kuala_Lumpur",
          hourly: {
            time: [hourStr],
            precipitation: [rawPrecip],
            precipitation_probability: [Math.round(rng() * 100)],
            weather_code: [61],
            cloud_cover: [Math.round(rng() * 100)],
            wind_speed_10m: [Number((rng() * 35).toFixed(1))],
            wind_direction_10m: [Math.round(rng() * 359)],
          },
        };
      });

      const fetcher = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
      const result = await getOpenMeteoOverlay(
        { coordinates: requested, date, hour },
        { fetcher: fetcher as typeof fetch, now: () => now },
      );

      expect(result.availability).toBe("forecast");
      expect(result.samples.length).toBeGreaterThanOrEqual(1);
      expect(result.samples.length).toBeLessThanOrEqual(requested.length);

      const seenCoords = new Set<string>();
      for (const sample of result.samples) {
        expect(sample.precipitationMm).toBeGreaterThanOrEqual(0);
        const key = `${sample.latitude}:${sample.longitude}`;
        expect(seenCoords.has(key)).toBe(false);
        seenCoords.add(key);
      }
    }
  });
});
