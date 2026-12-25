import { describe, expect, it } from "vitest";
import { canUseGenericFoodFulfilment, hasOpenBooking } from "@/lib/food/generic-fulfil-policy";

describe("generic vendor fulfilment policy", () => {
  it("keeps food items on the signed outlet QR path until the scanner records arrival", () => {
    expect(canUseGenericFoodFulfilment({ categorySlug: "food", scannedAt: null })).toBe(false);
    expect(canUseGenericFoodFulfilment({ categorySlug: "food", scannedAt: "2026-09-25T00:00:00Z" })).toBe(true);
  });

  it("does not change generic fulfilment for non-food items", () => {
    expect(canUseGenericFoodFulfilment({ categorySlug: "ticket", scannedAt: null })).toBe(true);
    expect(canUseGenericFoodFulfilment({ categorySlug: null, scannedAt: null })).toBe(true);
  });

  it("completes a booked visit only by checking the guest in", () => {
    expect(canUseGenericFoodFulfilment({ categorySlug: "accommodation", scannedAt: null, awaitsCheckIn: hasOpenBooking([{ status: "confirmed" }]) })).toBe(false);
    expect(canUseGenericFoodFulfilment({ categorySlug: "activity", scannedAt: null, awaitsCheckIn: hasOpenBooking({ status: "in_use" }) })).toBe(false);
    expect(hasOpenBooking([{ status: "checked_in" }])).toBe(false);
    expect(hasOpenBooking([{ status: "cancelled" }])).toBe(false);
    expect(hasOpenBooking(null)).toBe(false);
  });

  it("requires the separate signed retail pickup proof for retail goods", () => {
    const ordinaryRetail = { categorySlug: "retail", productType: "product", requiresBooking: false, isEventPickup: false, scannedAt: null };
    expect(canUseGenericFoodFulfilment(ordinaryRetail)).toBe(false);
    expect(canUseGenericFoodFulfilment({ ...ordinaryRetail, retailScannedAt: null })).toBe(false);
    expect(canUseGenericFoodFulfilment({ ...ordinaryRetail, retailScannedAt: "2026-10-27T00:00:00Z" })).toBe(true);
    expect(canUseGenericFoodFulfilment({ ...ordinaryRetail, productType: "activity", retailScannedAt: null })).toBe(true);
  });
});
