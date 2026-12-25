import { afterEach, describe, expect, it, vi } from "vitest";
import { cartTotals } from "@/backend/core/helpers";
import type { Activity, Voucher } from "@/backend/core/types";
import { PLATFORM_SLOT, checkVoucher, mergeVoucherCodes, readVoucherCodes, voucherChoices, voucherHref, voucherSlot, vouchersInUse } from "../cart-vouchers";

const product = (id: string, vendorId: string, price: number) =>
  ({ id, vendorId, outletId: `${id}-outlet`, price, variants: [], name: id }) as unknown as Activity;
const activities = [product("a", "vendor-a", 100), product("b", "vendor-b", 50)];
const items = [{ activityId: "a", variantId: "", qty: 1 }, { activityId: "b", variantId: "", qty: 1 }];
const now = new Date("2026-07-10T00:00:00Z");
const price = (vouchers: Voucher[]) => cartTotals(items, activities, vouchers, now);
const make = (id: string, rest: Partial<Voucher>): Voucher => ({
  id, code: id.toUpperCase(), type: "fixed", value: 10, minSpend: 0, usageCap: 10, usageCount: 0, expiresAt: "2026-12-31", ...rest,
});

describe("voucher slots", () => {
  it("gives each vendor one slot and the platform its own", () => {
    expect(voucherSlot(make("a", { vendorId: "vendor-a", outletId: "x" }))).toBe("vendor-a");
    expect(voucherSlot(make("p", {}))).toBe(PLATFORM_SLOT);
  });
});

describe("voucherChoices", () => {
  const applied = make("a-now", { vendorId: "vendor-a", value: 30 });
  const platform = make("plat", { value: 20, platformCap: 20 });

  it("prices each voucher in the place of the one applied now, best saving first", () => {
    const late = make("a-late", { vendorId: "vendor-a", value: 40, expiresAt: "2026-12-30" });
    const soon = make("a-soon", { vendorId: "vendor-a", value: 40, expiresAt: "2026-08-01" });
    const tooHigh = make("a-min", { vendorId: "vendor-a", value: 90, minSpend: 500 });
    const other = make("b-one", { vendorId: "vendor-b" });

    const choices = voucherChoices("vendor-a", [tooHigh, late, applied, other, soon, platform], [applied, platform], price);

    expect(choices.map((choice) => [choice.voucher.id, choice.discount])).toEqual([["a-soon", 40], ["a-late", 40], ["a-now", 30], ["a-min", 0]]);
    expect(choices[3].problem).toEqual({ code: "minSpend", missingRm: 400 });
  });

  it("measures platform vouchers after the vendor vouchers in use", () => {
    const choices = voucherChoices(PLATFORM_SLOT, [make("plat", { value: 20, platformCap: 20, minSpend: 100 })], [make("a60", { vendorId: "vendor-a", value: 60 })], price);
    expect(choices).toMatchObject([{ discount: 0, problem: { code: "minSpend", missingRm: 10 } }]);
  });
});

describe("the chosen vouchers", () => {
  it("puts new codes first, once, up to the limit of an order", () => {
    expect(mergeVoucherCodes(["NEW", "B"], ["A", "B"])).toEqual(["NEW", "B", "A"]);
    expect(mergeVoucherCodes([], ["A"])).toEqual(["A"]);
    const many = Array.from({ length: 30 }, (_, index) => `C${index}`);
    expect(mergeVoucherCodes(["NEW"], many)).toEqual(["NEW", ...many.slice(0, 29)]);
  });

  it("uses the first code of each slot, whatever order the vouchers were found in", () => {
    const a10 = make("a10", { vendorId: "vendor-a" });
    const a15 = make("a15", { vendorId: "vendor-a" });
    const b5 = make("b5", { vendorId: "vendor-b" });
    const plat = make("plat", {});
    const found = [a10, plat, b5, a15, a15];
    expect(vouchersInUse(["PLAT", "A15", "GONE", "A10"], found)).toEqual([plat, a15]);
    expect(vouchersInUse(["A10", "A15", "B5"], found)).toEqual([a10, b5]);
    expect(vouchersInUse(["A10"], [])).toEqual([]);
  });
});

describe("voucher addresses", () => {
  it("reads every code once", () => {
    expect(readVoucherCodes("?voucher=a&voucher=B&voucher=A&voucher=%20&claim=x")).toEqual(["A", "B"]);
    expect(readVoucherCodes("")).toEqual([]);
    expect(readVoucherCodes(Array.from({ length: 40 }, (_, index) => `voucher=c${index}`).join("&"))).toHaveLength(30);
  });

  it("writes codes that can be read back", () => {
    expect(voucherHref("/customer/checkout", [])).toBe("/customer/checkout");
    const href = voucherHref("/customer/cart", ["A&B", "PLAT"]);
    expect(href).toBe("/customer/cart?voucher=A%26B&voucher=PLAT");
    expect(readVoucherCodes(href.split("?")[1])).toEqual(["A&B", "PLAT"]);
  });
});

describe("checkVoucher", () => {
  const input = { code: "PLAT", intent: "view" as const, cartSubtotal: 150, vendorDiscount: 30, items: [{ productId: "a", quantity: 1, unitPrice: 100 }] };
  afterEach(() => vi.unstubAllGlobals());

  it("asks the server with what vendor vouchers already take off", async () => {
    const fetcher = vi.fn(async () => Response.json({ data: { valid: true } }));
    vi.stubGlobal("fetch", fetcher);
    await expect(checkVoucher(input)).resolves.toEqual({ valid: true });
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/vouchers/validate");
    expect(JSON.parse(String(options.body))).toEqual(input);
  });

  it("returns why the server refuses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: { valid: false, reasonCode: "customerLimit" } })));
    await expect(checkVoucher(input)).resolves.toEqual({ valid: false, problem: "customerLimit" });
  });

  it.each([
    ["an error", () => Response.json({ error: "x" }, { status: 503 })],
    ["an empty answer", () => Response.json({})],
  ])("does not turn %s into a refusal", async (_name, answer) => {
    vi.stubGlobal("fetch", vi.fn(async () => answer()));
    await expect(checkVoucher(input)).rejects.toThrow();
  });
});
