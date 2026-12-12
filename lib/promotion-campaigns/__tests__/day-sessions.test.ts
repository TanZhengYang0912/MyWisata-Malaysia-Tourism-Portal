import { describe, expect, it } from "vitest";
import { getLocationDayState, getLocationsOnDate, getNextSessionDate, getTodaySessions } from "@/lib/promotion-campaigns/locations";

const at = (id: string, startsOn: string, endsOn: string, opensAt = "10:00", closesAt = "22:00") => ({ id, startsOn, endsOn, opensAt, closesAt });
const myt = (value: string) => new Date(`${value}:00+08:00`);

// A season-long stop overlapping a weekend pop-up, plus a later stop in another month.
const central = at("central", "2026-10-10", "2026-12-31");
const penang = at("penang", "2026-11-14", "2026-11-16", "16:00", "23:00");
const jb = at("jb", "2027-01-02", "2027-01-03", "16:00", "23:00");
const tour = [central, penang, jb];

describe("getLocationsOnDate", () => {
  it("lists every overlapping location on a day", () => {
    expect(getLocationsOnDate(tour, "2026-11-15").map((l) => l.id)).toEqual(["central", "penang"]);
    expect(getLocationsOnDate(tour, "2027-01-01")).toEqual([]);
  });

  it("keeps ten locations on the same day as ten rows", () => {
    const ten = Array.from({ length: 10 }, (_, i) => at(`k${i}`, "2026-12-12", i < 4 ? "2026-12-20" : "2026-12-13"));
    expect(getLocationsOnDate(ten, "2026-12-12")).toHaveLength(10);
    expect(getLocationsOnDate(ten, "2026-12-14")).toHaveLength(4);
  });
});

describe("getLocationDayState", () => {
  it("follows today's hours and treats other days by date", () => {
    expect(getLocationDayState(penang, "2026-11-15", myt("2026-11-15T09:00"))).toBe("later");
    expect(getLocationDayState(penang, "2026-11-15", myt("2026-11-15T16:00"))).toBe("open");
    expect(getLocationDayState(penang, "2026-11-15", myt("2026-11-15T23:00"))).toBe("closed");
    expect(getLocationDayState(penang, "2026-11-14", myt("2026-11-15T12:00"))).toBe("closed");
    expect(getLocationDayState(penang, "2026-11-16", myt("2026-11-15T23:30"))).toBe("later");
  });
});

describe("getNextSessionDate", () => {
  it("counts today until the location closes", () => {
    expect(getNextSessionDate([penang], "2026-11-15", myt("2026-11-15T22:59"))).toBe("2026-11-15");
    expect(getNextSessionDate([penang], "2026-11-15", myt("2026-11-15T23:00"))).toBe("2026-11-16");
  });

  it("skips past days and crosses months", () => {
    expect(getNextSessionDate(tour, "2026-10-01", myt("2026-12-31T22:30"))).toBe("2027-01-02");
    expect(getNextSessionDate(tour, "2026-12-01", myt("2026-11-20T12:00"))).toBe("2026-12-01");
  });

  it("is null after the last session closes", () => {
    expect(getNextSessionDate(tour, "2027-01-03", myt("2027-01-03T23:00"))).toBeNull();
  });
});

describe("getTodaySessions", () => {
  it("lists every location open now when stops overlap", () => {
    const result = getTodaySessions(tour, myt("2026-11-15T17:00"));
    expect(result.kind).toBe("open");
    expect(result.kind === "open" && result.locations.map((l) => l.id)).toEqual(["central", "penang"]);
  });

  it("names today's earliest opening before any location opens", () => {
    expect(getTodaySessions(tour, myt("2026-11-15T09:00"))).toEqual({ kind: "later", location: central, count: 2 });
  });

  it("moves to the next session day once today has closed", () => {
    expect(getTodaySessions(tour, myt("2026-12-31T22:30"))).toEqual({ kind: "next", date: "2027-01-02", locations: [jb] });
  });

  it("reports the event over after the last session", () => {
    expect(getTodaySessions(tour, myt("2027-01-04T10:00"))).toEqual({ kind: "over" });
  });
});
