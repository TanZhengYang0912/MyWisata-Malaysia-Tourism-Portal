import React, { act, Profiler, StrictMode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TestEvent, findElements, installTestDom, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import type { Activity, CartItem, Voucher } from "@/backend/core/types";

/**
 * The real cart provider with the real checkout page. Coming back to checkout must keep the customer's vouchers
 * whatever address the way back uses, so a new payment method or link has nothing to remember.
 */
const mocks = vi.hoisted(() => ({
  user: { current: null as { id: string; email: string } | null },
  pathname: { current: "/customer/checkout" },
  lines: { current: [] as unknown[] },
  lookup: vi.fn(),
}));
const user = { id: "u", email: "a@example.com" };
const activities = [
  { id: "p", vendorId: "vendor-a", outletId: "o", name: "Oil", price: 100, variants: [{ id: "v", label: "Standard", priceDelta: 0 }], requiresBooking: false },
] as unknown as Activity[];
const line: CartItem = { cartItemId: "line", activityId: "p", variantId: "v", outletId: "o", qty: 1 };
const voucher = (code: string, rest: Partial<Voucher>): Voucher => ({
  id: code, code, type: "fixed", value: 10, minSpend: 0, usageCap: 10, usageCount: 0, expiresAt: "2099-01-01", ...rest,
});
const VOUCHERS = [voucher("PLAT", { value: 20, platformCap: 20 }), voucher("SAVE10", { vendorId: "vendor-a" }), voucher("OTHER", { vendorId: "vendor-b" })];

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => mocks.pathname.current }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a> }));
vi.mock("react-i18next", () => {
  const t = (key: string, values?: unknown) => values && typeof values === "object" ? `${key}(${Object.values(values).join("|")})` : key;
  return { useTranslation: () => ({ t }) };
});
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: mocks.user.current, capabilities: { checkout: { allowed: true } } }) }));
vi.mock("@/components/providers/reference-currency", () => ({ useReferenceCurrency: () => ({ currency: "MYR", snapshot: null }) }));
vi.mock("@/components/shared/reference-price", () => ({ ReferencePrice: ({ amountMYR }: { amountMYR: number }) => <span>RM{amountMYR.toFixed(2)}</span> }));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => Object.assign(() => true, { handleResponse: async () => false }) }));
vi.mock("@/backend/domains/commerce", () => ({ getCart: async () => mocks.lines.current }));
vi.mock("@/lib/customer/guest-cart", () => ({ getGuestCart: async () => mocks.lines.current }));
vi.mock("@/backend/domains/catalogue", () => ({
  getActivitiesByIds: async () => activities,
  getBookingSlots: async () => [],
  getDiscoveryOutletsByIds: async () => [{ id: "o", name: "Shop" }],
  getVouchersByCodes: mocks.lookup,
  mapWithConcurrencyTwo: async <T, R>(list: T[], run: (item: T) => Promise<R>) => Promise.all(list.map(run)),
}));

import { CartProvider, useCart } from "@/components/providers/cart";
import CheckoutPage from "../page";

let createRoot: typeof import("react-dom/client").createRoot;
let document: ReturnType<typeof installTestDom>;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
let container: TestElement;
let cart: ReturnType<typeof useCart>;
/** What Pay would charge, for every moment it could be pressed. */
let payable: string[];
const fetcher = vi.fn();
const settle = async () => { for (let index = 0; index < 20; index += 1) await Promise.resolve(); };
const buttons = () => findElements(container, (element) => element.tagName === "BUTTON");
const pay = () => buttons().find((element) => element.textContent === "ui.checkout.continueStripe");
const prepared = () => fetcher.mock.calls.filter(([url]) => url === "/api/checkout/prepare").map(([, options]) => JSON.parse(String(options.body)));

function Probe() {
  const value = useCart();
  React.useLayoutEffect(() => { cart = value; });
  return null;
}
const recordPay = () => {
  const button = pay();
  if (button && !button.hasAttribute("disabled")) payable.push(/ui\.checkout\.total(RM[\d.]+)/.exec(container.textContent)![1]);
};
const tree = (page: React.ReactNode) => <CartProvider><Probe /><Profiler id="checkout" onRender={recordPay}>{page}</Profiler></CartProvider>;
const render = (page: React.ReactNode, wrap = (node: React.ReactNode) => node) => act(async () => { root.render(wrap(tree(page))); await settle(); });
const goTo = (pathname: string, search = "") => {
  mocks.pathname.current = pathname;
  Object.assign(window, { location: { pathname, search, hash: "", href: `https://shop.test${pathname}${search}` } });
};
/** A full page load: nothing in memory survives, the tab's sessionStorage does. */
const load = async (pathname: string, search: string, page: React.ReactNode, wrap?: (node: React.ReactNode) => React.ReactNode) => {
  goTo(pathname, search);
  container = document.createElement("div");
  root = createRoot(container as unknown as Element);
  await render(page, wrap);
};
const leave = () => act(async () => root.unmount());
const chooseInCart = async (codes: string[]) => {
  await load("/customer/cart", "", null);
  await act(async () => { cart.setVoucherCodes(codes); await settle(); });
  await leave();
};

beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import("react-dom/client")); });
beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  };
  const replaceState = (state: unknown, _title: string, url: string) => {
    const next = new URL(url, window.location.href);
    goTo(next.pathname, next.search);
  };
  const history = { state: null, replaceState };
  Object.assign(window, { sessionStorage, history });
  vi.stubGlobal("sessionStorage", sessionStorage);
  vi.stubGlobal("history", history);
  payable = [];
  mocks.user.current = user;
  mocks.lines.current = [line];
  // Database order, not the order of the customer's choice.
  mocks.lookup.mockImplementation(async (codes: string[]) => VOUCHERS.filter((entry) => codes.includes(entry.code)));
  fetcher.mockImplementation(async (url: string) => url === "/api/vouchers/validate"
    ? Response.json({ data: { valid: true } })
    : new Response("{}", { status: 500 }));
  vi.stubGlobal("fetch", fetcher);
});
afterEach(async () => { await leave(); vi.unstubAllGlobals(); });

describe("vouchers on the way back to checkout", () => {
  it.each(["", "?stripe_cancelled=1", "?a_future_provider=1"])("keeps the discount when checkout opens at %s", async (search) => {
    await chooseInCart(["SAVE10", "PLAT"]);
    await load("/customer/checkout", search, <CheckoutPage />);

    expect(container.textContent).toContain("strictMigration.checkout.discountWithCode(SAVE10)−RM10.00");
    expect(container.textContent).toContain("strictMigration.checkout.discountWithCode(PLAT)−RM20.00");
    expect(container.textContent).not.toContain("vouchersNotApplied");
    await act(async () => { pay()!.dispatchEvent(new TestEvent("click", { bubbles: true })); await settle(); });
    expect(prepared()).toMatchObject([{ voucherCodes: ["SAVE10", "PLAT"], expectedTotalRm: 70 }]);
    expect(new Set(payable)).toEqual(new Set(["RM70.00"]));
  });

  it("takes vouchers from an old link and keeps the ones chosen before", async () => {
    await chooseInCart(["PLAT"]);
    await load("/customer/checkout", "?voucher=SAVE10", <CheckoutPage />);
    expect(container.textContent).toContain("RM70.00");
    expect(new Set(payable)).toEqual(new Set(["RM70.00"]));
  });

  it("keeps Pay closed until the choice is known when sign-in resolves on the open page", async () => {
    await chooseInCart(["SAVE10", "PLAT"]);
    mocks.user.current = null;
    await load("/customer/checkout", "", <CheckoutPage />);
    // Still a guest, who has no vouchers.
    expect(new Set(payable)).toEqual(new Set(["RM100.00"]));
    payable = [];
    mocks.user.current = user;
    await render(<CheckoutPage />);
    expect(container.textContent).toContain("RM70.00");
    expect(new Set(payable)).toEqual(new Set(["RM70.00"]));
  });

  it("keeps Pay closed for vouchers that arrive with a link inside the site", async () => {
    await load("/customer/trip", "", null);
    goTo("/customer/checkout", "?voucher=SAVE10&voucher=PLAT");
    await render(<CheckoutPage />);
    expect(container.textContent).toContain("RM70.00");
    expect(new Set(payable)).toEqual(new Set(["RM70.00"]));
  });

  it("works with effects that run twice", async () => {
    await chooseInCart(["SAVE10", "PLAT"]);
    await load("/customer/checkout", "?stripe_cancelled=1", <CheckoutPage />, (node) => <StrictMode>{node}</StrictMode>);
    expect(container.textContent).toContain("RM70.00");
    expect(new Set(payable)).toEqual(new Set(["RM70.00"]));
  });

  describe("after Buy now, which sets the chosen vouchers aside", () => {
    const notice = (codes: string) => `ui.checkout.vouchersKeptForCart(${codes})`;
    const buyNow = async (codes: string[]) => {
      await load("/customer/activity/p", "", null);
      await act(async () => { cart.setVoucherCodes(codes); await settle(); });
      await act(async () => { await cart.buyNow(line); await settle(); });
      goTo("/customer/checkout");
      await render(<CheckoutPage />);
    };

    it("names them, charges the full price and gives them back in the cart", async () => {
      await buyNow(["SAVE10", "PLAT"]);
      expect(container.textContent).toContain(notice("SAVE10, PLAT"));
      expect(buttons().some((element) => element.textContent === "strictMigration.checkout.returnToCart")).toBe(true);
      expect(new Set(payable)).toEqual(new Set(["RM100.00"]));
      await act(async () => { pay()!.dispatchEvent(new TestEvent("click", { bubbles: true })); await settle(); });
      expect(prepared()).toMatchObject([{ voucherCodes: [], expectedTotalRm: 100 }]);
      goTo("/customer/cart");
      await render(null);
      expect(cart.voucherCodes).toEqual(["SAVE10", "PLAT"]);
    });

    it("still names them after a reload", async () => {
      await buyNow(["SAVE10"]);
      await leave();
      await load("/customer/checkout", "?stripe_cancelled=1", <CheckoutPage />);
      expect(container.textContent).toContain(notice("SAVE10"));
    });

    it("does not name a voucher of a vendor outside this order", async () => {
      await buyNow(["OTHER"]);
      expect(mocks.lookup).toHaveBeenCalled();
      expect(container.textContent).not.toContain("vouchersKeptForCart");
      await leave();
      await buyNow(["OTHER", "PLAT"]);
      expect(container.textContent).toContain(notice("PLAT"));
    });

    it("names them and keeps Pay open when they cannot be looked up", async () => {
      mocks.lookup.mockRejectedValue(new Error("offline"));
      await buyNow(["SAVE10"]);
      expect(container.textContent).toContain(notice("SAVE10"));
      expect(container.textContent).not.toContain("voucherCheckFailed");
      expect(pay()!.hasAttribute("disabled")).toBe(false);
    });

    it("never closes Pay while they are being looked up", async () => {
      mocks.lookup.mockReturnValue(new Promise(() => undefined));
      await buyNow(["SAVE10"]);
      expect(pay()!.hasAttribute("disabled")).toBe(false);
      expect(container.textContent).not.toContain("vouchersKeptForCart");
    });

    it("never shows them to the next customer or a guest", async () => {
      await buyNow(["SAVE10"]);
      for (const next of [{ id: "u2", email: "b@example.com" }, null]) {
        mocks.user.current = next;
        await render(<CheckoutPage />);
        expect(container.textContent).not.toContain("vouchersKeptForCart");
      }
    });
  });

  it("says nothing about vouchers kept for the cart when none were set aside", async () => {
    await chooseInCart(["SAVE10"]);
    await load("/customer/checkout", "", <CheckoutPage />);
    expect(container.textContent).not.toContain("vouchersKeptForCart");
  });
});
