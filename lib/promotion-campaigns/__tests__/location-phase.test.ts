import { describe, expect, it } from "vitest";
import { formatEventShortDateRange, getDefaultStopId, getEventLocationPhase, getStopListWindow, type EventLocationPhase } from "@/lib/promotion-campaigns/locations";

describe("getEventLocationPhase", () => {
  const stop = { startsOn: "2026-10-03", endsOn: "2026-10-08", closesAt: "23:00" };
  const at = (iso: string) => getEventLocationPhase(stop, new Date(iso));

  it("is upcoming before the first day", () => {
    expect(at("2026-10-02T23:59:00+08:00")).toBe("upcoming");
  });
  it("is running from the first day, even before opening", () => {
    expect(at("2026-10-03T08:00:00+08:00")).toBe("running");
  });
  it("is running on the last day until closing, then ended", () => {
    expect(at("2026-10-08T22:59:00+08:00")).toBe("running");
    expect(at("2026-10-08T23:00:00+08:00")).toBe("ended");
    expect(at("2026-10-09T10:00:00+08:00")).toBe("ended");
  });
  it("uses the Malaysia calendar day, not UTC", () => {
    // 2026-10-02 16:30 UTC is already 2026-10-03 00:30 in Malaysia.
    expect(at("2026-10-02T16:30:00Z")).toBe("running");
  });
});

describe("formatEventShortDateRange", () => {
  it("uses plain spaces, so the server and the browser render the same text", () => {
    expect(formatEventShortDateRange("2026-12-23", "2026-12-27", "en")).toBe("Dec 23 – 27");
    expect(formatEventShortDateRange("2026-12-26", "2027-01-02", "en")).toBe("Dec 26, 2026 – Jan 2, 2027");
  });

  it("omits the year and collapses a one-day range", () => {
    expect(formatEventShortDateRange("2026-10-03", "2026-10-08", "en")).not.toMatch(/2026/);
    expect(formatEventShortDateRange("2026-10-03", "2026-10-08", "en")).toMatch(/3.*8/);
    expect(formatEventShortDateRange("2026-11-14", "2026-11-14", "en")).toBe("Nov 14");
  });

  it("keeps the year off a range that crosses the new year only when asked", () => {
    expect(formatEventShortDateRange("2026-12-26", "2027-01-02", "en", { omitYear: true })).toBe("Dec 26 – Jan 2");
    expect(formatEventShortDateRange("2026-12-26", "2027-01-02", "en")).toMatch(/2027/);
    expect(formatEventShortDateRange("2026-10-03", "2026-10-08", "en", { omitYear: true })).toBe(formatEventShortDateRange("2026-10-03", "2026-10-08", "en"));
  });
});

describe("getStopListWindow", () => {
  const phases = (...list: EventLocationPhase[]) => list;
  const repeat = (phase: EventLocationPhase, count: number) => Array.from({ length: count }, () => phase);

  it("shows three stops or fewer in full", () => {
    expect(getStopListWindow(phases("upcoming", "upcoming"))).toEqual({ start: 0, end: 2 });
  });
  it("starts at the first stop that has not ended", () => {
    expect(getStopListWindow([...repeat("ended", 5), ...repeat("upcoming", 5)])).toEqual({ start: 5, end: 8 });
    expect(getStopListWindow(repeat("upcoming", 10))).toEqual({ start: 0, end: 3 });
  });
  it("shows the last three once every stop has ended", () => {
    expect(getStopListWindow(repeat("ended", 10))).toEqual({ start: 7, end: 10 });
  });
  it("never folds a single stop", () => {
    expect(getStopListWindow(phases("ended", "running", "upcoming", "upcoming", "upcoming"))).toEqual({ start: 0, end: 5 });
    expect(getStopListWindow(repeat("upcoming", 4))).toEqual({ start: 0, end: 4 });
    expect(getStopListWindow(phases("ended", "ended", "ended", "upcoming", "upcoming"))).toEqual({ start: 2, end: 5 });
  });
});

describe("getDefaultStopId", () => {
  const stops = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const pick = (phases: string[]) => getDefaultStopId(stops, new Map(stops.map((stop, index) => [stop.id, phases[index] as "ended" | "running" | "upcoming"])));

  it("prefers the running stop, then the next upcoming one, then the last", () => {
    expect(pick(["ended", "running", "upcoming"])).toBe("b");
    expect(pick(["ended", "upcoming", "upcoming"])).toBe("b");
    expect(pick(["ended", "ended", "ended"])).toBe("c");
    expect(getDefaultStopId([], new Map())).toBeNull();
  });
});
