import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TestEvent, findElements, findOne, installTestDom, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import type { Activity, CartItem, Voucher } from "@/backend/core/types";
import { cartTotals } from "@/backend/core/helpers";

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), user: { current: { id: "u", email: "a@example.com" } as { id: string; email: string } | null } }));
const activities = [{ id: "p", vendorId: "vendor-a", outletId: "o", name: "Oil", price: 100, variants: [{ id: "v", label: "Standard", priceDelta: 0 }], requiresBooking: false }] as unknown as Activity[];
const items: CartItem[] = [{ cartItemId: "line", activityId: "p", variantId: "v", outletId: "o", qty: 1 }];
const cart = {
  selectedItems: items, selectedKeys: new Set(["line"]), activities,
  totals: (vouchers?: Voucher[]) => cartTotals(items, activities, vouchers, new Date("2026-07-10T00:00:00Z")),
};
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a> }));
vi.mock("react-i18next", () => {
  const t = (key: string, values?: unknown) => values && typeof values === "object" ? `${key}(${Object.values(values).join("|")})` : key;
  return { useTranslation: () => ({ t }) };
});
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: mocks.user.current, capabilities: { checkout: { allowed: true } } }) }));
vi.mock("@/components/providers/reference-currency", () => ({ useReferenceCurrency: () => ({ currency: "MYR", snapshot: { date: "today" } }) }));
vi.mock("@/components/shared/reference-price", () => ({ ReferencePrice: ({ amountMYR }: { amountMYR: number }) => <span>RM{amountMYR.toFixed(2)}</span> }));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => Object.assign(() => true, { handleResponse: async () => false }) }));
vi.mock("@/components/providers/cart", () => ({ useCart: () => cart }));
vi.mock("@/backend/domains/catalogue", () => ({
  getBookingSlots: async () => [], getDiscoveryOutletsByIds: async () => [{ id: "o", name: "Shop" }],
  getVouchersByCodes: mocks.lookup,
  mapWithConcurrencyTwo: async <T, R>(list: T[], run: (item: T) => Promise<R>) => Promise.all(list.map(run)),
}));

import CheckoutPage from "../page";

const voucher = (code: string, rest: Partial<Voucher> = {}): Voucher => ({
  id: code, code, type: "fixed", value: 10, minSpend: 0, usageCap: 10, usageCount: 0, expiresAt: "2030-01-01", ...rest,
});
const SAVE10 = voucher("SAVE10", { vendorId: "vendor-a" });
const PLAT = voucher("PLAT", { value: 20, platformCap: 20 });

let createRoot: typeof import("react-dom/client").createRoot;
let document: ReturnType<typeof installTestDom>;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
let container: TestElement;
let refusals: Record<string, string>;
const fetcher = vi.fn();
const settle = async () => { for (let index = 0; index < 12; index += 1) await Promise.resolve(); };
const open = async (search: string) => {
  Object.assign(window, { location: { search } });
  container = document.createElement("div");
  root = createRoot(container as unknown as Element);
  await act(async () => { root.render(<CheckoutPage />); await settle(); });
};
const pay = () => findElements(container, (element) => element.tagName === "BUTTON").at(-1)!;
const press = (element: TestElement) => act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); await settle(); });
const calls = (url: string) => fetcher.mock.calls.filter(([called]) => called === url).map(([, options]) => JSON.parse(String(options.body)));

beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import("react-dom/client")); });
beforeEach(() => {
  vi.clearAllMocks();
  refusals = {};
  mocks.user.current = { id: "u", email: "a@example.com" };
  mocks.lookup.mockResolvedValue([SAVE10, PLAT]);
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url !== "/api/vouchers/validate") return new Response("{}", { status: 500 });
    const reasonCode = refusals[JSON.parse(String(options?.body)).code];
    return Response.json({ data: reasonCode ? { valid: false, reasonCode } : { valid: true } });
  });
  vi.stubGlobal("fetch", fetcher);
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

describe("vouchers at checkout", () => {
  it("charges and sends every voucher from the cart", async () => {
    await open("?voucher=SAVE10&voucher=PLAT");
    expect(container.textContent).toContain("strictMigration.checkout.discountWithCode(SAVE10)−RM10.00");
    expect(container.textContent).toContain("strictMigration.checkout.discountWithCode(PLAT)−RM20.00");
    expect(container.textContent).toContain("RM70.00");
    expect(container.textContent).not.toContain("vouchersNotApplied");
    expect(calls("/api/vouchers/validate")).toMatchObject([{ code: "SAVE10", intent: "view", vendorDiscount: 10 }, { code: "PLAT", intent: "view", vendorDiscount: 10 }]);

    await press(pay());
    const [body] = calls("/api/checkout/prepare");
    expect(body).toMatchObject({ voucherCodes: ["SAVE10", "PLAT"], expectedTotalRm: 70 });
    expect(body).not.toHaveProperty("voucherCode");
    expect(body).not.toHaveProperty("claimId");
  });

  it("leaves out what the server refuses and names it", async () => {
    refusals = { PLAT: "customerLimit" };
    await open("?voucher=SAVE10&voucher=PLAT");
    expect(container.textContent).toContain("ui.checkout.vouchersNotApplied(PLAT)");
    expect(container.textContent).toContain("RM90.00");
    await press(pay());
    expect(calls("/api/checkout/prepare")[0]).toMatchObject({ voucherCodes: ["SAVE10"], expectedTotalRm: 90 });
  });

  it("leaves out an unknown code and one that no longer qualifies", async () => {
    mocks.lookup.mockResolvedValue([{ ...SAVE10, minSpend: 500 }]);
    await open("?voucher=SAVE10&voucher=GONE");
    expect(container.textContent).toContain("ui.checkout.vouchersNotApplied(SAVE10, GONE)");
    await press(pay());
    expect(calls("/api/checkout/prepare")[0]).toMatchObject({ voucherCodes: [], expectedTotalRm: 100 });
  });

  it("does not let the customer pay before the vouchers are known", async () => {
    let answer!: (vouchers: Voucher[]) => void;
    mocks.lookup.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await open("?voucher=SAVE10");
    expect(pay().getAttribute("disabled")).not.toBeNull();
    await press(pay());
    expect(calls("/api/checkout/prepare")).toEqual([]);

    await act(async () => { answer([SAVE10]); await settle(); });
    expect(pay().getAttribute("disabled")).toBeNull();
  });

  it("keeps Pay closed when the vouchers cannot be read, until a retry works", async () => {
    mocks.lookup.mockResolvedValue([SAVE10]).mockRejectedValueOnce(new Error("offline"));
    await open("?voucher=SAVE10");
    expect(container.textContent).toContain("ui.cart.voucherCheckFailed");
    expect(container.textContent).not.toContain("vouchersNotApplied");
    expect(pay().getAttribute("disabled")).not.toBeNull();

    const alert = findOne(container, (element) => element.getAttribute("role") === "alert" && element.textContent.includes("voucherCheckFailed"));
    await press(findOne(alert, (element) => element.tagName === "BUTTON"));
    expect(container.textContent).not.toContain("voucherCheckFailed");
    await press(pay());
    expect(calls("/api/checkout/prepare")[0]).toMatchObject({ voucherCodes: ["SAVE10"], expectedTotalRm: 90 });
  });

  it("keeps the vouchers when the customer goes back to the cart", async () => {
    refusals = { PLAT: "customerLimit" };
    await open("?voucher=SAVE10&voucher=PLAT");
    const links = findElements(container, (element) => element.tagName === "A" && (element.getAttribute("href") ?? "").startsWith("/customer/cart"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/customer/cart?voucher=SAVE10&voucher=PLAT"]);
  });

  it("ignores vouchers for a guest", async () => {
    mocks.user.current = null;
    await open("?voucher=SAVE10");
    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(calls("/api/vouchers/validate")).toEqual([]);
    expect(container.textContent).toContain("RM100.00");
    expect(container.textContent).not.toContain("vouchersNotApplied");
  });
});
