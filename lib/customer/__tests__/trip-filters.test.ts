import { describe, expect, it } from "vitest";
import type { Trip } from "@/backend/domains/trips";
import { filterTrips, type TripFilters } from "../trip-filters";

const trips: Trip[] = [
  {
    id: "penang",
    user_id: "user-1",
    name: "Penang Weekend Gateway",
    start_date: "2026-09-20",
    end_date: "2026-09-22",
    created_at: "2026-08-01T00:00:00.000Z",
    updated_at: "2026-09-10T00:00:00.000Z",
  },
  {
    id: "melaka",
    user_id: "user-1",
    name: "Melaka Food Trail",
    start_date: "2026-08-01",
    end_date: "2026-08-03",
    created_at: "2026-07-01T00:00:00.000Z",
    updated_at: "2026-08-02T00:00:00.000Z",
  },
  {
    id: "flexible",
    user_id: "user-1",
    name: "Flexible Malaysia Ideas",
    start_date: null,
    end_date: null,
    created_at: "2026-09-01T00:00:00.000Z",
    updated_at: "2026-09-01T00:00:00.000Z",
  },
];

const filters = (overrides: Partial<TripFilters> = {}): TripFilters => ({
  query: "",
  status: "all",
  from: "",
  to: "",
  sort: "newest",
  ...overrides,
});

describe("filterTrips", () => {
  it("matches trip names case-insensitively and filters by status", () => {
    expect(filterTrips(trips, filters({ query: "PENANG" }), "2026-09-12").map((trip) => trip.id)).toEqual(["penang"]);
    expect(filterTrips(trips, filters({ status: "upcoming" }), "2026-09-12").map((trip) => trip.id)).toEqual(["penang"]);
    expect(filterTrips(trips, filters({ status: "past" }), "2026-09-12").map((trip) => trip.id)).toEqual(["melaka"]);
    expect(filterTrips(trips, filters({ status: "unscheduled" }), "2026-09-12").map((trip) => trip.id)).toEqual(["flexible"]);
  });

  it("keeps trips that overlap the selected date range and excludes undated trips", () => {
    expect(filterTrips(trips, filters({ from: "2026-09-21", to: "2026-09-25" }), "2026-09-12").map((trip) => trip.id)).toEqual(["penang"]);
    expect(filterTrips(trips, filters({ from: "2026-09-25" }), "2026-09-12").map((trip) => trip.id)).toEqual([]);
  });

  it("uses the available endpoint when a trip has only one date", () => {
    const oneDateTrips: Trip[] = [
      { ...trips[0], id: "start-only", start_date: "2026-09-20", end_date: null },
      { ...trips[0], id: "end-only", start_date: null, end_date: "2026-09-20" },
      { ...trips[2], id: "undated" },
    ];

    expect(filterTrips(oneDateTrips, filters({ from: "2026-09-20", to: "2026-09-20" }), "2026-09-12")
      .map((trip) => trip.id).sort()).toEqual(["end-only", "start-only"]);
  });

  it("returns no trips for a reversed date range", () => {
    expect(filterTrips(trips, filters({ from: "2026-09-25", to: "2026-09-21" }), "2026-09-12")).toEqual([]);
  });

  it("sorts by recent changes, creation age, or trip date", () => {
    expect(filterTrips(trips, filters({ sort: "newest" }), "2026-09-12").map((trip) => trip.id)).toEqual(["penang", "flexible", "melaka"]);
    expect(filterTrips(trips, filters({ sort: "oldest" }), "2026-09-12").map((trip) => trip.id)).toEqual(["melaka", "penang", "flexible"]);
    expect(filterTrips(trips, filters({ sort: "tripDate" }), "2026-09-12").map((trip) => trip.id)).toEqual(["melaka", "penang", "flexible"]);
  });

  it("uses stable IDs after equal newest, oldest, and trip-date sort keys", () => {
    const tiedTrips: Trip[] = [
      { ...trips[0], id: "trip-b", name: "Same name", created_at: "2026-09-01T00:00:00.000Z", updated_at: "2026-09-02T00:00:00.000Z" },
      { ...trips[0], id: "trip-a", name: "Same name", created_at: "2026-09-01T00:00:00.000Z", updated_at: "2026-09-02T00:00:00.000Z" },
    ];

    expect(filterTrips(tiedTrips, filters({ sort: "newest" }), "2026-09-12").map((trip) => trip.id)).toEqual(["trip-a", "trip-b"]);
    expect(filterTrips(tiedTrips, filters({ sort: "oldest" }), "2026-09-12").map((trip) => trip.id)).toEqual(["trip-a", "trip-b"]);
    expect(filterTrips(tiedTrips, filters({ sort: "tripDate" }), "2026-09-12").map((trip) => trip.id)).toEqual(["trip-a", "trip-b"]);
  });
});
