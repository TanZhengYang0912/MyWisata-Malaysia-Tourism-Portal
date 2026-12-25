import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TestEvent, findElements, findOne, installTestDom, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import type { Activity, CartItem, Voucher } from "@/backend/core/types";
import { cartTotals, type CartTotals } from "@/backend/core/helpers";

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), user: { current: { id: "u", email: "a@example.com" } as { id: string; email: string } | null } }));
const activities = [{ id: "p", vendorId: "vendor-a", outletId: "o", name: "Oil", price: 100, variants: [{ id: "v", label: "Standard", priceDelta: 0 }], requiresBooking: false }] as unknown as Activity[];
const items: CartItem[] = [{ cartItemId: "line", activityId: "p", variantId: "v", outletId: "o", qty: 1 }];
const cart = {
  voucherCodes: [] as string[],
  selectedItems: items, selectedKeys: new Set(["line"]), activities,
  totals: (vouchers?: Voucher[]): CartTotals => cartTotals(cart.selectedItems, activities, vouchers, new Date("2026-07-10T00:00:00Z")),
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
const ORDER = "11111111-1111-4111-8111-111111111111";
const PLAT = voucher("PLAT", { value: 20, platformCap: 20 });

let createRoot: typeof import("react-dom/client").createRoot;
let document: ReturnType<typeof installTestDom>;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
let container: TestElement;
let refusals: Record<string, string>;
let hold: string | null;
const fetcher = vi.fn();
const settle = async () => { for (let index = 0; index < 12; index += 1) await Promise.resolve(); };
const open = async (codes: string[]) => {
  cart.voucherCodes = codes;
  Object.assign(window, { location: { search: "" } });
  container = document.createElement("div");
  root = createRoot(container as unknown as Element);
  await act(async () => { root.render(<CheckoutPage />); await settle(); });
};
const pay = () => findElements(container, (element) => element.tagName === "BUTTON").at(-1)!;
const press = (element: TestElement) => act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); await settle(); });
/** The page looks for an unpaid order in a timer. */
const holdFound = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); await settle(); });
const releaseButton = () => findOne(container, (element) => element.tagName === "BUTTON" && element.textContent === "ui.checkout.cancelHoldAndRetry");
const calls = (url: string) => fetcher.mock.calls.filter(([called]) => called === url).map(([, options]) => JSON.parse(String(options.body)));

beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import("react-dom/client")); });
beforeEach(() => {
  vi.clearAllMocks();
  refusals = {};
  hold = null;
  cart.selectedItems = items;
  mocks.user.current = { id: "u", email: "a@example.com" };
  mocks.lookup.mockReset().mockResolvedValue([SAVE10, PLAT]);
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url === "/api/customer/orders?status=PENDING_PAYMENT") return Response.json({ data: { orders: hold ? [{ id: hold }] : [] } });
    if (url === `/api/customer/orders/${hold}/payment-session?cancel=1`) {
      hold = null;
      refusals = {};
      return Response.json({ data: { canReviewCart: true } });
    }
    if (url !== "/api/vouchers/validate") return new Response("{}", { status: 500 });
    const reasonCode = refusals[JSON.parse(String(options?.body)).code];
    return Response.json({ data: reasonCode ? { valid: false, reasonCode } : { valid: true } });
  });
  vi.stubGlobal("fetch", fetcher);
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

describe("vouchers at checkout", () => {
  it("charges and sends every voucher from the cart", async () => {
    await open(["SAVE10", "PLAT"]);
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
    await open(["SAVE10", "PLAT"]);
    expect(container.textContent).toContain("ui.checkout.vouchersNotApplied(PLAT)");
    expect(container.textContent).toContain("RM90.00");
    await press(pay());
    expect(calls("/api/checkout/prepare")[0]).toMatchObject({ voucherCodes: ["SAVE10"], expectedTotalRm: 90 });
  });

  it("leaves out an unknown code and one that no longer qualifies", async () => {
    mocks.lookup.mockResolvedValue([{ ...SAVE10, minSpend: 500 }]);
    await open(["SAVE10", "GONE"]);
    expect(container.textContent).toContain("ui.checkout.vouchersNotApplied(SAVE10, GONE)");
    await press(pay());
    expect(calls("/api/checkout/prepare")[0]).toMatchObject({ voucherCodes: [], expectedTotalRm: 100 });
  });

  it("names only vouchers that matter for this order", async () => {
    const other = voucher("OTHER5", { vendorId: "vendor-b" });
    mocks.lookup.mockResolvedValue([other, { ...SAVE10, minSpend: 500 }, { ...PLAT, minSpend: 500 }]);
    await open(["OTHER5", "SAVE10", "PLAT", "GONE"]);
    expect(container.textContent).toContain("ui.checkout.vouchersNotApplied(SAVE10, PLAT, GONE)");
    await press(pay());
    expect(calls("/api/checkout/prepare")[0]).toMatchObject({ voucherCodes: [], expectedTotalRm: 100 });
  });

  it("uses the voucher chosen first when two take the same place", async () => {
    const other = voucher("A5", { vendorId: "vendor-a", value: 5 });
    mocks.lookup.mockResolvedValue([other, SAVE10]);
    await open(["SAVE10", "A5"]);
    expect(container.textContent).toContain("ui.checkout.vouchersNotApplied(A5)");
    await press(pay());
    expect(calls("/api/checkout/prepare")[0]).toMatchObject({ voucherCodes: ["SAVE10"], expectedTotalRm: 90 });
  });

  it("does not let the customer pay before the vouchers are known", async () => {
    let answer!: (vouchers: Voucher[]) => void;
    mocks.lookup.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await open(["SAVE10"]);
    expect(pay().getAttribute("disabled")).not.toBeNull();
    await press(pay());
    expect(calls("/api/checkout/prepare")).toEqual([]);

    await act(async () => { answer([SAVE10]); await settle(); });
    expect(pay().getAttribute("disabled")).toBeNull();
  });

  it("keeps Pay closed when the vouchers cannot be read, until a retry works", async () => {
    mocks.lookup.mockResolvedValue([SAVE10]).mockRejectedValueOnce(new Error("offline"));
    await open(["SAVE10"]);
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
    await open(["SAVE10", "PLAT"]);
    const links = findElements(container, (element) => element.tagName === "A" && (element.getAttribute("href") ?? "").startsWith("/customer/cart"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/customer/cart"]);
  });

  it("ignores vouchers for a guest", async () => {
    mocks.user.current = null;
    await open(["SAVE10"]);
    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(calls("/api/vouchers/validate")).toEqual([]);
    expect(container.textContent).toContain("RM100.00");
    expect(container.textContent).not.toContain("vouchersNotApplied");
  });

  it("checks a refused voucher again after the hold is released", async () => {
    // The customer's own unpaid order counts as a use of the voucher.
    hold = ORDER;
    mocks.lookup.mockResolvedValue([SAVE10]);
    refusals = { SAVE10: "customerLimit" };
    await open(["SAVE10"]);
    await holdFound();
    expect(container.textContent).toContain("ui.checkout.vouchersNotApplied(SAVE10)");

    let answer!: (vouchers: Voucher[]) => void;
    mocks.lookup.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await press(releaseButton());
    expect(container.textContent).toContain("ui.checkout.holdReleasedNotice");
    expect(container.textContent).not.toContain("vouchersNotApplied");
    expect(pay().getAttribute("disabled")).not.toBeNull();

    await act(async () => { answer([SAVE10]); await settle(); });
    expect(container.textContent).not.toContain("vouchersNotApplied");
    expect(container.textContent).toContain("strictMigration.checkout.discountWithCode(SAVE10)−RM10.00");
    expect(calls("/api/vouchers/validate")).toHaveLength(2);
    expect(pay().getAttribute("disabled")).toBeNull();
    await press(pay());
    expect(calls("/api/checkout/prepare")[0]).toMatchObject({ voucherCodes: ["SAVE10"], expectedTotalRm: 90 });
  });

  it("ignores a refusal that arrives after the release", async () => {
    hold = ORDER;
    mocks.lookup.mockResolvedValue([SAVE10]);
    let answerOldCheck!: (response: Response) => void;
    const respond = fetcher.getMockImplementation()!;
    let checks = 0;
    fetcher.mockImplementation((url: string, options?: RequestInit) => url === "/api/vouchers/validate" && ++checks === 1
      ? new Promise<Response>((resolve) => { answerOldCheck = resolve; })
      : respond(url, options));
    await open(["SAVE10"]);
    await holdFound();
    await press(releaseButton());
    await act(async () => { answerOldCheck(Response.json({ data: { valid: false, reasonCode: "customerLimit" } })); await settle(); });

    expect(container.textContent).not.toContain("vouchersNotApplied");
    await press(pay());
    expect(calls("/api/checkout/prepare")[0]).toMatchObject({ voucherCodes: ["SAVE10"], expectedTotalRm: 90 });
  });

  it("releases the hold from a checkout without items", async () => {
    hold = ORDER;
    mocks.lookup.mockResolvedValue([SAVE10]);
    cart.selectedItems = [];
    await open(["SAVE10"]);
    await holdFound();
    await press(releaseButton());
    expect(hold).toBeNull();
    expect(container.textContent).not.toContain("ui.checkout.activeHoldTitle");
    expect(container.textContent).toContain("ui.checkout.nothing");
    expect(calls("/api/vouchers/validate")).toEqual([]);
  });
});
