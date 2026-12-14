import { describe, expect, it } from "vitest";
import type { BookingSlot, ComputedActivity } from "@/backend/core/types";
import type { TripItem } from "@/backend/domains/trips";
import { countTripPurchasableItems, resolveTripCheckoutLines } from "@/lib/customer/trip-checkout";

function item(id: string, overrides: Partial<TripItem> = {}): TripItem {
  return {
    id,
    trip_id: "trip-1",
    experience_id: id,
    sequence: 0,
    scheduled_date: "2030-10-15",
    scheduled_time: null,
    created_at: "2026-08-01T00:00:00.000Z",
    source: "vendor",
    lat: 5.4,
    lng: 100.3,
    label: id,
    ...overrides,
  };
}

function activity(id: string, overrides: Partial<ComputedActivity> = {}): ComputedActivity {
  return {
    id,
    outletId: "outlet-1",
    name: id,
    category: "Activity",
    description: "",
    image: null,
    price: 50,
    rating: 4.5,
    reviews: 10,
    duration: "2h",
    requiresBooking: false,
    variants: [{ id: "variant-1", label: "Adult", priceDelta: 0 }],
    outlet: {
      id: "outlet-1",
      vendorId: "vendor-1",
      vendorName: "Real Vendor",
      name: "Real Outlet",
      category: "Activity",
      state: "Penang",
      city: "George Town",
      address: "1 Jalan Test",
      lat: 5.4,
      lng: 100.3,
    },
    ...overrides,
  } as ComputedActivity;
}

function slot(id: string, startsAt: string, overrides: Partial<BookingSlot> = {}): BookingSlot {
  return { id, activityId: "petronas", outletId: "outlet-1", startsAt, capacity: 10, booked: 0, status: "available", ...overrides };
}

describe("resolveTripCheckoutLines", () => {
  it("adds a non-booking vendor item as a plain cart line, no slot needed", () => {
    const { lines, needsSlot } = resolveTripCheckoutLines(
      [item("laksa")],
      new Map([["laksa", activity("laksa")]]),
      new Map(),
    );

    expect(lines).toEqual([{ activityId: "laksa", variantId: "variant-1", outletId: "outlet-1", qty: 1 }]);
    expect(needsSlot).toEqual([]);
  });

  it("skips a free self-guided place — nothing to buy", () => {
    const base = activity("trail");
    const publicPlace = activity("trail", {
      price: 0,
      requiresBooking: false,
      typeSlugs: ["nature"],
      outlet: { ...base.outlet, vendorId: "", vendorName: "" },
    });

    const { lines, needsSlot } = resolveTripCheckoutLines([item("trail")], new Map([["trail", publicPlace]]), new Map());

    expect(lines).toEqual([]);
    expect(needsSlot).toEqual([]);
  });

  it("picks the earliest open slot on the scheduled day when the item has no time", () => {
    const petronas = activity("petronas", { requiresBooking: true });
    const slots = new Map([["petronas", [
      slot("late", "2030-10-15T14:00:00+08:00"),
      slot("early", "2030-10-15T09:00:00+08:00"),
    ]]]);

    const { lines } = resolveTripCheckoutLines([item("petronas")], new Map([["petronas", petronas]]), slots);

    expect(lines).toEqual([{ activityId: "petronas", variantId: "variant-1", outletId: "outlet-1", slotId: "early", qty: 1 }]);
  });

  it("books exactly the slot at the item's planned time", () => {
    const petronas = activity("petronas", { requiresBooking: true });
    const slots = new Map([["petronas", [
      slot("morning", "2030-10-15T09:00:00+08:00"),
      slot("afternoon", "2030-10-15T15:00:00+08:00"),
    ]]]);

    const { lines } = resolveTripCheckoutLines(
      [item("petronas", { scheduled_time: "15:00:00" })],
      new Map([["petronas", petronas]]),
      slots,
    );

    expect(lines[0].slotId).toBe("afternoon");
  });

  it("asks for a slot instead of buying a different time than planned", () => {
    const petronas = activity("petronas", { requiresBooking: true });
    const slots = new Map([["petronas", [slot("afternoon", "2030-10-15T15:00:00+08:00")]]]);

    const { lines, needsSlot } = resolveTripCheckoutLines(
      [item("petronas", { scheduled_time: "14:30" })],
      new Map([["petronas", petronas]]),
      slots,
    );

    expect(lines).toEqual([]);
    expect(needsSlot).toEqual([{ itemId: "petronas", label: "petronas" }]);
  });

  it("uses the outlet the stop was planned at, and only that outlet's slots", () => {
    const petronas = activity("petronas", { requiresBooking: true });
    const slots = new Map([["petronas", [
      slot("outlet-1-morning", "2030-10-15T09:00:00+08:00"),
      slot("outlet-2-noon", "2030-10-15T12:00:00+08:00", { outletId: "outlet-2" }),
    ]]]);

    const { lines } = resolveTripCheckoutLines(
      [item("petronas", { outlet_id: "outlet-2" })],
      new Map([["petronas", petronas]]),
      slots,
    );

    expect(lines).toEqual([{ activityId: "petronas", variantId: "variant-1", outletId: "outlet-2", slotId: "outlet-2-noon", qty: 1 }]);
  });

  it("reports a non-booking item as unavailable when its planned outlet has no stock", () => {
    const laksa = activity("laksa", { stockByOutlet: { "outlet-1": 5, "outlet-2": 0 } });

    const { lines, unavailable } = resolveTripCheckoutLines(
      [item("laksa", { outlet_id: "outlet-2" })],
      new Map([["laksa", laksa]]),
      new Map(),
    );

    expect(lines).toEqual([]);
    expect(unavailable).toEqual([{ itemId: "laksa", label: "laksa" }]);
  });

  it("reports needsSlot instead of fabricating a slot on a different day", () => {
    const petronas = activity("petronas", { requiresBooking: true });
    const slots = new Map([["petronas", [slot("next-day", "2030-10-16T09:00:00+08:00")]]]);

    const { lines, needsSlot } = resolveTripCheckoutLines([item("petronas")], new Map([["petronas", petronas]]), slots);

    expect(lines).toEqual([]);
    expect(needsSlot).toEqual([{ itemId: "petronas", label: "petronas" }]);
  });

  it("treats a fully-booked slot as unavailable, same as no slot at all", () => {
    const petronas = activity("petronas", { requiresBooking: true });
    const slots = new Map([["petronas", [slot("full", "2030-10-15T09:00:00+08:00", { booked: 10, status: "full" })]]]);

    const { lines, needsSlot } = resolveTripCheckoutLines([item("petronas")], new Map([["petronas", petronas]]), slots);

    expect(lines).toEqual([]);
    expect(needsSlot).toEqual([{ itemId: "petronas", label: "petronas" }]);
  });

  it("books a slot-only product with zero variants — real catalogue data, this was the bug", () => {
    // Reproduces real seed data: several booking-required products (e.g.
    // "Standard Entrance Pass", "Adult Admission") have no product_variants
    // row at all — the slot alone is meant to back the cart line.
    const petronas = activity("petronas", { requiresBooking: true, variants: [] });
    const slots = new Map([["petronas", [slot("morning", "2030-10-15T09:00:00+08:00")]]]);

    const { lines, needsSlot } = resolveTripCheckoutLines([item("petronas")], new Map([["petronas", petronas]]), slots);

    expect(lines).toEqual([{ activityId: "petronas", variantId: "", outletId: "outlet-1", slotId: "morning", qty: 1 }]);
    expect(needsSlot).toEqual([]);
  });

  it("skips a non-booking product with zero variants — genuinely nothing to back the line", () => {
    const noVariant = activity("no-variant", { variants: [] });

    const { lines, needsSlot, unavailable } = resolveTripCheckoutLines([item("no-variant")], new Map([["no-variant", noVariant]]), new Map());

    expect(lines).toEqual([]);
    expect(needsSlot).toEqual([]);
    expect(unavailable).toEqual([{ itemId: "no-variant", label: "no-variant" }]);
  });

  it("skips a custom location stop with no experience_id", () => {
    const { lines, needsSlot } = resolveTripCheckoutLines(
      [item("hotel", { experience_id: null, source: "location" })],
      new Map(),
      new Map(),
    );

    expect(lines).toEqual([]);
    expect(needsSlot).toEqual([]);
  });
});

describe("countTripPurchasableItems", () => {
  it("counts only scheduled stops checkout can put in the cart", () => {
    const base = activity("trail");
    const activities = new Map([
      ["laksa", activity("laksa")],
      ["petronas", activity("petronas", { requiresBooking: true, variants: [] })],
      ["stay", activity("stay", { categorySlug: "accommodation", requiresBooking: true })],
      ["no-variant", activity("no-variant", { variants: [] })],
      ["trail", activity("trail", { price: 0, typeSlugs: ["nature"], outlet: { ...base.outlet, vendorId: "", vendorName: "" } })],
    ]);
    const items = [
      item("laksa"),
      item("petronas"),
      item("stay"),
      item("no-variant"),
      item("trail"),
      item("unscheduled-laksa", { experience_id: "laksa", scheduled_date: null }),
      item("hotel", { experience_id: null, source: "location" }),
    ];

    expect(countTripPurchasableItems(items, activities)).toBe(2);
  });
});

it("marks inactive outlet offers as unavailable before adding to cart", () => {
  const act = activity("inactive-outlet", {
    offers: [{ outletId: "outlet-1", status: "inactive", price: 50 }],
  });
  const result = resolveTripCheckoutLines([item("inactive-outlet")], new Map([["inactive-outlet", act]]), new Map());
  expect(result.lines).toEqual([]);
  expect(result.unavailable).toEqual([{ itemId: "inactive-outlet", label: "inactive-outlet" }]);
});

it("requires explicit variant choice and reports a missing saved listing",()=>{
  const result=resolveTripCheckoutLines([item("multi"),item("missing")],new Map([["multi",activity("multi",{variants:[{id:"a",label:"Adult",priceDelta:0},{id:"b",label:"Child",priceDelta:-10}]})]]),new Map());
  expect(result.lines).toEqual([]);
  expect(result.needsSelection).toEqual([{itemId:"multi",label:"multi"}]);
  expect(result.unavailable).toEqual([{itemId:"missing",label:"missing"}]);
});
