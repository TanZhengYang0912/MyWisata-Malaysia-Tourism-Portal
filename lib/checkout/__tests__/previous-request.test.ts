// Temporary: delete together with lib/checkout/previous-request.ts, which says when.
import { describe, expect, it } from "vitest";
import { checkoutPrepareSchema } from "@/lib/validation/schemas";

/** What the checkout page of 4b4d428b sends; both voucher fields are always there. */
const previousBody = {
  selectedKeys: ["cart-item:11111111-1111-4111-8111-111111111111"],
  expectedTotalRm: 90,
  voucherCode: null as unknown,
  claimId: null as unknown,
  contact: { email: "customer@example.com", name: "Test Customer", phone: null },
  foodServiceModes: [{ outletId: "22222222-2222-4222-8222-222222222222", mode: "dine_in" }],
  paymentMethod: "stripe_card",
  paymentProvider: null,
  idempotencyKey: "33333333-3333-4333-8333-333333333333",
};
const claimId = "44444444-4444-4444-8444-444444444444";

describe("checkout pages opened before several vouchers were allowed", () => {
  it.each([
    ["with a claimed voucher", { voucherCode: "A10", claimId }, ["A10"]],
    ["with a typed voucher", { voucherCode: "A10" }, ["A10"]],
    ["without a voucher", {}, undefined],
    ["from a guest", { contact: { email: "guest@example.com", name: "Guest", phone: "+60123456789" } }, undefined],
  ])("can still pay %s", (_name, fields, voucherCodes) => {
    const parsed = checkoutPrepareSchema.safeParse({ ...previousBody, ...fields });
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(parsed.data?.voucherCodes).toEqual(voucherCodes);
    expect(parsed.data).toMatchObject({ expectedTotalRm: 90, paymentMethod: "stripe_card" });
    expect(parsed.data).not.toHaveProperty("voucherCode");
    expect(parsed.data).not.toHaveProperty("claimId");
  });

  it.each([
    ["a voucher of the wrong type", { voucherCode: 10 }],
    ["an empty value of the wrong type", { voucherCode: false }],
    ["an unknown field", { voucherCode: "A10", total: 1 }],
    ["both shapes together", { voucherCode: "A10", voucherCodes: ["B5"] }],
  ])("refuses %s", (_name, fields) => {
    expect(checkoutPrepareSchema.safeParse({ ...previousBody, ...fields }).success).toBe(false);
  });

  it("leaves today's request as it is", () => {
    const { voucherCode: _voucherCode, claimId: _claimId, ...today } = previousBody;
    expect(checkoutPrepareSchema.parse({ ...today, voucherCodes: ["A10", "PLAT"] })).toEqual({ ...today, voucherCodes: ["A10", "PLAT"] });
    expect(checkoutPrepareSchema.safeParse(null).success).toBe(false);
  });
});
