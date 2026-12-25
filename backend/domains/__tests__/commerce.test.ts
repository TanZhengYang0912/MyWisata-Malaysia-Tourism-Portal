import { describe, expect, it, vi } from "vitest";
import { assertCartItemHasBackingRecord } from "@/backend/core/helpers";
import { mapCartItem } from "@/backend/domains/commerce";

vi.mock("@/lib/supabase/client", () => ({ supabase: {}, createClient: () => ({}) }));

describe("cart item persistence guard", () => {
  it("rejects a cart line that has neither a product variant nor a booking slot", () => {
    expect(() => assertCartItemHasBackingRecord({ variantId: "", slotId: undefined })).toThrow("cart_item_requires_variant_or_slot");
    expect(() => assertCartItemHasBackingRecord({ variantId: "variant-1", slotId: undefined })).not.toThrow();
    expect(() => assertCartItemHasBackingRecord({ variantId: "", slotId: "slot-1" })).not.toThrow();
  });
});

describe("saved cart price", () => {
  const row = {
    id: "line", variant_id: "variant", slot_id: null, outlet_id: "outlet", quantity: 1, nights: 1, unit_price: 18.81,
    stay_details: null, product_variants: { product_id: "product" }, booking_slots: null,
  };

  it("prices ordinary lines from the current listing", () => {
    expect(mapCartItem(row as never).priceOverride).toBeUndefined();
  });

  it("keeps the quoted total of a stay", () => {
    expect(mapCartItem({ ...row, stay_details: { checkIn: "2026-12-26" } } as never).priceOverride).toBe(18.81);
  });
});
