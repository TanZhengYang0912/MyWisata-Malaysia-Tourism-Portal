import { describe, expect, it } from "vitest";
import { voucherDiscount } from "@/backend/core/helpers";
import { platformVoucherRequest } from "./platform";

const terms = {
  name: "Weekend", code: "weekend10", voucher_type: "percent", discount_value: 10,
  platform_cap: 20, min_spend: 50, max_uses: 100, per_customer_limit: 1,
  valid_from: "2035-01-01T00:00:00.000Z", valid_until: "2099-02-01T00:00:00.000Z",
};

describe("platform offers", () => {
  it("normalizes codes and protects server-owned fields", () => {
    expect(platformVoucherRequest.parse({ action: "create", terms })).toMatchObject({ terms: { code: "WEEKEND10" } });
    expect(platformVoucherRequest.safeParse({ action: "create", terms, created_by: "user" }).success).toBe(false);
  });

  it.each([
    { platform_cap: -1 }, { discount_value: 0 }, { discount_value: 101 }, { max_uses: 0 },
    { min_spend: -0.01 }, { min_spend: 0.001 }, { per_customer_limit: 101 }, { vendor_id: "merchant" },
    { valid_until: terms.valid_from }, { voucher_type: "fixed" }, { code: "A%_" }, { platform_state: "published" },
  ])("rejects invalid terms %o", (change) => {
    expect(platformVoucherRequest.safeParse({ action: "create", terms: { ...terms, ...change } }).success).toBe(false);
  });

  it("caps the entire basket once, rounding to sen", () => {
    const voucher = { id: "v", code: "SAVE", type: "percent" as const, value: 15, platformCap: 20, minSpend: 0,
      usageCap: 10, usageCount: 0, expiresAt: terms.valid_until };
    expect(voucherDiscount(voucher, 14.50)).toBe(2.18);
    expect(voucherDiscount({ ...voucher, value: 29 }, 0.50)).toBe(0.15);
    expect(voucherDiscount(voucher, 1000)).toBe(20);
    expect(voucherDiscount(voucher, 101.20)).toBe(15.18);
    expect(voucherDiscount({ ...voucher, platformCap: -1 }, 100)).toBe(0);
    expect(voucherDiscount({ ...voucher, platformCap: undefined }, 1000)).toBe(150);
  });
});
