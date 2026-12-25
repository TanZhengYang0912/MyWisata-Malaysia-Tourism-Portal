import { describe, expect, it } from "vitest";
import {
  canMergeCartItemLines,
  cartItemTupleKey,
  cartTotals,
  unitPrice,
} from "../helpers";
import { round2 } from "../money";
import type { Activity, CartItem, PriceRule, Voucher } from "../types";
import { forAll, intBetween, pick } from "@/tests/helpers/property";

function makeActivity(id: string, outletId: string, basePrice: number, rules: PriceRule[]): Activity {
  return {
    id,
    vendorId: "vendor-1",
    outletId,
    name: `Activity ${id}`,
    category: "Food",
    description: "Description",
    image: null,
    price: basePrice,
    rating: 4.5,
    reviews: 10,
    duration: "1h",
    requiresBooking: false,
    variants: [
      { id: "v-std", label: "Standard", priceDelta: 0 },
      { id: "v-vip", label: "VIP", priceDelta: 25 },
    ],
    priceRules: rules,
  };
}

function malaysiaIsoDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return `${parts.find((p) => p.type === "year")?.value}-${parts.find((p) => p.type === "month")?.value}-${parts.find((p) => p.type === "day")?.value}`;
}

function isMalaysiaWeekend(date: Date): boolean {
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kuala_Lumpur",
    weekday: "short",
  }).format(date);
  return weekday === "Sat" || weekday === "Sun";
}

describe("checkout pricing and voucher property invariants", () => {
  it("property: across 300 randomized carts, MYT pricing rules, and vouchers, 0 <= discount <= subtotal, 0 <= total <= subtotal, and clock independence holds", async () => {
    const baseMs = Date.parse("2025-05-01T00:00:00Z"); // Well in the past relative to wall-clock Date() to expose clock leaks.

    await forAll(0x20261214, 300, (rng) => {
      const dayOffset = intBetween(rng, 0, 29);
      const hourUtc = pick(rng, [0, 8, 15, 16, 17, 23]);
      const minute = pick(rng, [0, 30, 59]);
      const now = new Date(baseMs + dayOffset * 86_400_000 + hourUtc * 3_600_000 + minute * 60_000);
      const mytDate = malaysiaIsoDate(now);

      const weekendPrice = intBetween(rng, 10, 80);
      const basePrice = weekendPrice + intBetween(rng, 20, 120); // Weekday higher than weekend (historically triggers negative total if clock leaks)
      const rulesA: PriceRule[] = [
        {
          id: "r-wknd",
          productId: "act-a",
          ruleType: "weekend",
          fixedAmount: weekendPrice,
          priority: 10,
          isActive: true,
        },
        {
          id: "r-group",
          productId: "act-a",
          ruleType: "group_size",
          minQuantity: 3,
          multiplier: 0.8,
          priority: 5,
          isActive: true,
        },
      ];
      const rulesB: PriceRule[] = [
        {
          id: "r-date",
          productId: "act-b",
          ruleType: "date_range",
          validFrom: mytDate,
          validUntil: mytDate,
          fixedAmount: intBetween(rng, 15, 90),
          priority: 8,
          isActive: true,
        },
      ];

      const activities = [
        makeActivity("act-a", "out-1", basePrice, rulesA),
        makeActivity("act-b", "out-2", intBetween(rng, 40, 200), rulesB),
      ];
      const itemCount = intBetween(rng, 1, 3);
      const items: CartItem[] = Array.from({ length: itemCount }, (_, idx) => ({
        activityId: idx % 2 === 0 ? "act-a" : "act-b",
        variantId: pick(rng, ["v-std", "v-vip"]),
        outletId: idx % 2 === 0 ? "out-1" : "out-2",
        qty: intBetween(rng, 1, 6),
      }));

      const voucherType = pick(rng, ["percent", "fixed", "bogo"] as const);
      const scopedProduct = pick(rng, [undefined, "act-a", "act-b"] as const);
      const voucher: Voucher = {
        id: "v-1",
        vendorId: rng() < 0.3 ? "vendor-1" : undefined,
        productId: scopedProduct,
        code: "PROP10",
        type: voucherType,
        value: voucherType === "percent" ? intBetween(rng, 1, 100) : intBetween(rng, 1, 300),
        buyQuantity: 2,
        freeQuantity: 1,
        minSpend: intBetween(rng, 0, 50),
        usageCap: 100,
        usageCount: 0,
        expiresAt: new Date(now.getTime() + 86_400_000).toISOString(),
      };

      const platformVoucher: Voucher = {
        id: "v-2",
        code: "PLAT",
        type: "percent",
        value: intBetween(rng, 1, 100),
        platformCap: intBetween(rng, 1, 300),
        minSpend: intBetween(rng, 0, 50),
        usageCap: 100,
        usageCount: 0,
        expiresAt: voucher.expiresAt,
      };

      const res = cartTotals(items, activities, rng() < 0.5 ? [voucher, platformVoucher] : [voucher], now);

      expect(res.subtotal).toBeGreaterThanOrEqual(0);
      expect(res.discount).toBeGreaterThanOrEqual(0);
      expect(res.discount).toBeLessThanOrEqual(res.subtotal);
      expect(res.total).toBeGreaterThanOrEqual(0);
      expect(res.total).toBeLessThanOrEqual(res.subtotal);
      expect(res.total).toBe(round2(res.subtotal - res.discount));
      expect(res.discount).toBe(round2(res.vouchers.reduce((sum, entry) => sum + entry.discount, 0)));
      if (res.subtotal > 0) expect(res.total).toBeGreaterThan(0);
    });
  });

  it("property: across 200 UTC/MYT boundary timestamps, weekend price rules strictly track Asia/Kuala_Lumpur weekday", async () => {
    const startMs = Date.parse("2026-06-01T00:00:00Z");

    await forAll(0x13572468, 200, (rng) => {
      const minuteOffset = intBetween(rng, 0, 30 * 24 * 60);
      const now = new Date(startMs + minuteOffset * 60_000);
      const activity = makeActivity("act-wknd", "out-1", 100, [
        {
          id: "wknd",
          productId: "act-wknd",
          ruleType: "weekend",
          multiplier: 1.5,
          priority: 10,
          isActive: true,
        },
      ]);

      const resolved = unitPrice(activity, "v-std", 1, now, ["act-wknd"]);
      const expected = isMalaysiaWeekend(now) ? 150 : 100;
      expect(resolved).toBe(expected);
    });
  });

  it("property: across 200 arbitrary cart selections, tuple identity preserves outlet/slot/nights separation and stayDetails equality", async () => {
    await forAll(0x98765432, 200, (rng) => {
      const base: CartItem = {
        activityId: pick(rng, ["a1", "a2"]),
        variantId: pick(rng, ["v1", "v2"]),
        outletId: pick(rng, ["o1", "o2", undefined]),
        slotId: pick(rng, ["s1", "s2", undefined]),
        nights: pick(rng, [undefined, 1, 2, 3]),
        qty: intBetween(rng, 1, 4),
        stayDetails: rng() < 0.5 ? {
          primaryGuestName: pick(rng, ["Ali", "Bala"]),
          additionalGuestNames: rng() < 0.5 ? [] : ["Citra"],
          adults: intBetween(rng, 1, 3),
          estimatedArrival: pick(rng, ["unknown", "15:00-18:00", "18:00-21:00", "after-21:00"] as const),
          specialRequest: pick(rng, [undefined, "Quiet room"]),
        } : undefined,
      };
      const modified: CartItem = {
        ...base,
        outletId: pick(rng, ["o1", "o2", undefined]),
        slotId: pick(rng, ["s1", "s2", undefined]),
        nights: pick(rng, [undefined, 1, 2, 3]),
      };

      const keysEqual = cartItemTupleKey(base) === cartItemTupleKey(modified);
      const sameOutlet = (base.outletId ?? "") === (modified.outletId ?? "");
      const sameSlot = (base.slotId ?? "") === (modified.slotId ?? "");
      const sameNights = (base.nights ?? 1) === (modified.nights ?? 1);

      expect(keysEqual).toBe(sameOutlet && sameSlot && sameNights);
      expect(canMergeCartItemLines(base, { ...base, qty: 2 })).toBe(true);
    });
  });
});
