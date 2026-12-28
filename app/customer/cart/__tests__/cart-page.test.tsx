import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TestEvent, findElements, findOne, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import { cartItemKey, cartTotals } from "@/backend/core/helpers";
import type { Activity, CartItem, Voucher } from "@/backend/core/types";

const mocks = vi.hoisted(() => ({ confirm: vi.fn(), cart: { current: {} as Record<string, unknown> }, vouchers: [] as unknown[], byCodes: vi.fn() }));
vi.mock("next/link", () => ({ default: ({ children, transitionTypes: _types, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { transitionTypes?: unknown }) => <a {...props}>{children}</a> }));
vi.mock("react-i18next", () => {
  const t = (key: string, values?: Record<string, unknown>) => (values ? `${key}(${Object.values(values).join("|")})` : key);
  return { useTranslation: () => ({ t, i18n: { resolvedLanguage: "en" } }) };
});
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: { id: "customer-1" } }) }));
vi.mock("@/components/providers/app-dialog", () => ({ useAppDialog: () => ({ confirm: mocks.confirm }) }));
vi.mock("@/components/providers/cart", async () => ({ useCart: () => mocks.cart.current, cartItemKey: (await import("@/backend/core/helpers")).cartItemKey }));
vi.mock("@/components/shared/reference-price", () => ({ ReferencePrice: ({ amountMYR }: { amountMYR: number }) => <span>RM{amountMYR.toFixed(2)}</span> }));
vi.mock("@/components/customer/stay-guest-details-dialog", () => ({ StayGuestDetailsDialog: () => null }));
vi.mock("@/components/ui/dialog", () => ({ Dialog: () => null, DialogContent: () => null, DialogDescription: () => null, DialogFooter: () => null, DialogHeader: () => null, DialogTitle: () => null }));
vi.mock("@/backend/domains/catalogue", () => ({
  getBookingSlots: async () => [], getBookingSlotsByIds: async () => [{ id: "past", activityId: "room", outletId: "o3", startsAt: "2020-01-01T07:00:00Z", capacity: 5, booked: 0, status: "available" }], getVouchers: async () => mocks.vouchers, getVouchersByCodes: mocks.byCodes,
  mapWithConcurrencyTwo: async <T, R>(list: T[], run: (item: T) => Promise<R>) => Promise.all(list.map(run)),
  // "closed" is not readable by customers, like any outlet that has closed.
  getDiscoveryOutletsByIds: async (ids: string[]) => ids.filter((id) => id !== "closed").map((id) => ({ id, name: `Outlet ${id}`, vendorId: id === "o3" ? "vendor-b" : "vendor-a", vendorName: id === "o3" ? "Vendor B" : "Vendor A" })),
}));

import CartPage from "../page";

const product = (id: string, vendorId: string, outletId: string, price: number, availableStock = 20) =>
  ({ id, vendorId, outletId, name: `Product ${id}`, price, availableStock, variants: [{ id: "v", label: "Box of 12", priceDelta: 0 }], requiresBooking: false }) as unknown as Activity;
const activities = [product("a", "vendor-a", "o1", 100), product("b", "vendor-a", "o2", 30), product("c", "vendor-b", "o3", 50), product("gone", "vendor-b", "o3", 10, 0),
  { ...product("room", "vendor-b", "o3", 80), requiresBooking: true } as Activity];
const line = (id: string, outletId: string, qty = 1): CartItem => ({ cartItemId: `line-${id}`, activityId: id, variantId: "v", outletId, qty });

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
const removeItem = vi.fn(async () => undefined);
const updateQty = vi.fn(async () => undefined);
const settle = async () => { for (let index = 0; index < 20; index += 1) await Promise.resolve(); };
const setCart = (items: CartItem[]) => {
  const buyable = items.filter((item) => item.activityId !== "gone" && item.activityId !== "missing");
  mocks.cart.current = {
    items, itemsLoading: false, itemsLoadError: false, reloadItems: vi.fn(), activities, activitiesReady: true, activitiesFailed: false, reloadActivities: vi.fn(),
    selectedKeys: new Set(buyable.map(cartItemKey)), selectedItems: buyable, toggleSelected: vi.fn(), setAllSelected: vi.fn(), setGroupSelected: vi.fn(),
    updateQty, removeItem, removeItems: vi.fn(), updateStayDetails: vi.fn(), voucherCodes: [], setVoucherCodes: vi.fn(),
    totals: (vouchers?: Voucher[]) => cartTotals(buyable, activities, vouchers, new Date("2026-07-10T00:00:00Z")),
  };
};
const voucher = (code: string, rest: Partial<Voucher>): Voucher => ({ id: code, code, type: "fixed", value: 10, minSpend: 0, usageCap: 10, usageCount: 0, expiresAt: "2030-01-31", ...rest });
const render = () => act(async () => { root.render(<CartPage />); await settle(); });
const press = (element: TestElement) => act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); await settle(); });
const labelled = (label: string) => findOne(container, (element) => element.getAttribute("aria-label") === label);
const links = () => findElements(container, (element) => element.tagName === "A").map((element) => element.getAttribute("href") ?? "");

beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import("react-dom/client")); });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.vouchers = [];
  mocks.byCodes.mockImplementation(async () => mocks.vouchers);
  Object.assign(window, { location: { search: "", pathname: "/customer/cart" }, history: { replaceState: vi.fn() } });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: { valid: true } })));
  setCart([line("a", "o1"), line("c", "o3"), line("b", "o2")]);
  container = document.createElement("div");
  root = createRoot(container as unknown as Element);
  Object.assign(document, {
    querySelectorAll: () => findElements(container, (element) => element.getAttribute("data-cart-minus") !== null),
    querySelector: () => null,
  });
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

describe("cart page", () => {
  it("groups items by vendor and keeps products that no longer exist last", async () => {
    setCart([line("missing", "o9"), line("a", "o1"), line("c", "o3"), line("b", "o2")]);
    await render();
    const groups = findElements(container, (element) => element.getAttribute("data-cart-group") !== null);
    expect(groups.map((group) => group.getAttribute("data-cart-group"))).toEqual(["vendor-a", "vendor-b", "unavailable"]);
    expect(groups[0].textContent).toContain("Product a");
    expect(groups[0].textContent).toContain("Outlet o2");
    expect(links()).toEqual(expect.arrayContaining(["/customer/vendors/vendor-a", "/customer/vendors/vendor-b"]));
  });

  it("moves an item from a closed outlet to the unavailable items and never lets it be bought", async () => {
    setCart([line("a", "o1"), line("b", "closed")]);
    await render();
    const groups = findElements(container, (element) => element.getAttribute("data-cart-group") !== null);
    expect(groups.map((group) => group.getAttribute("data-cart-group"))).toEqual(["vendor-a", "unavailable"]);
    expect(groups[1].textContent).toContain("Product b");
    expect(groups[1].textContent).toContain("ui.cart.outletClosed");
    expect(groups[1].textContent).not.toContain("ui.cart.unavailableProduct");
    const closedKey = cartItemKey(line("b", "closed"));
    expect(mocks.cart.current.toggleSelected).toHaveBeenCalledWith(closedKey);
    await press(findOne(groups[1], (element) => element.tagName === "BUTTON" && element.textContent === "ui.cart.removeAllUnavailable"));
    expect(mocks.cart.current.removeItems).toHaveBeenCalledWith([closedKey]);
  });

  it("shows the same label and title while the cart loads and after", async () => {
    const heading = () => findOne(container, (element) => element.getAttribute("data-customer-title") !== null).textContent;
    mocks.cart.current = { ...mocks.cart.current, items: [], itemsLoading: true };
    await render();
    expect(heading()).toBe("accountGroups.paymentsVerificationui.cart.title");
    expect(container.textContent).toContain("ui.cart.loadingItems");
    setCart([line("a", "o1")]);
    await render();
    expect(heading()).toBe("accountGroups.paymentsVerificationui.cart.title");
  });

  it("reads today's prices when the cart opens", async () => {
    await render();
    expect(mocks.cart.current.reloadActivities).toHaveBeenCalled();
  });

  it("keeps the item when the customer cancels", async () => {
    mocks.confirm.mockResolvedValue(false);
    await render();
    await press(labelled("ui.cart.removeItem(Product a)"));
    expect(mocks.confirm).toHaveBeenCalledWith("ui.cart.removeConfirm(Product a)", { confirmLabel: "ui.cart.remove" });
    expect(removeItem).not.toHaveBeenCalled();
    expect((labelled("ui.cart.quantityOf(Product a)") as unknown as { value: string }).value).toBe("1");
  });

  it("removes the item the customer confirmed, even if the list moved", async () => {
    let answer!: (confirmed: boolean) => void;
    mocks.confirm.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await render();
    await press(labelled("ui.cart.removeItem(Product b)"));
    setCart([line("c", "o3"), line("b", "o2")]);
    await render();
    await act(async () => { answer(true); await settle(); });
    expect(removeItem.mock.calls).toEqual([[1]]);
  });

  it("moves the focus to the next item after a removal", async () => {
    mocks.confirm.mockResolvedValue(true);
    await render();
    // Shown order is a, b (vendor A), c (vendor B).
    await press(labelled("ui.cart.removeItem(Product b)"));
    const focused: string[] = [];
    findElements(container, (element) => element.getAttribute("data-cart-minus") !== null)
      .forEach((step) => { step.focus = () => { focused.push(step.getAttribute("aria-label") ?? ""); }; });
    expect(focused).toEqual([]);
    setCart([line("a", "o1"), line("c", "o3")]);
    await render();
    expect(focused).toEqual(["ui.cart.removeItem(Product c)"]);
  });

  it("does not remove anything when the item is already gone", async () => {
    let answer!: (confirmed: boolean) => void;
    mocks.confirm.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await render();
    await press(labelled("ui.cart.removeItem(Product b)"));
    setCart([line("a", "o1")]);
    await render();
    await act(async () => { answer(true); await settle(); });
    expect(removeItem).not.toHaveBeenCalled();
  });

  it("only lets a sold out item be removed", async () => {
    setCart([line("a", "o1"), line("gone", "o3", 3)]);
    await render();
    expect(labelled("ui.cart.quantityOf(Product gone)").getAttribute("disabled")).not.toBeNull();
    expect(container.textContent).toContain("ui.cart.outOfStock");
    mocks.confirm.mockResolvedValue(true);
    await press(labelled("ui.cart.removeItem(Product gone)"));
    expect(removeItem).toHaveBeenCalledWith(1);
  });

  it("says that a booking whose date has passed is expired", async () => {
    setCart([line("a", "o1"), { ...line("room", "o3"), slotId: "past" }]);
    await render();
    expect(container.textContent).toContain("ui.cart.slotExpired");
    expect(container.textContent).not.toContain("ui.cart.slotUnavailable");
    expect(labelled("ui.cart.quantityOf(Product room)").getAttribute("disabled")).not.toBeNull();
  });

  it("sends every chosen voucher to checkout and shows which one does not count", async () => {
    mocks.vouchers = [voucher("A10", { vendorId: "vendor-a" }), voucher("PLAT", { value: 20, platformCap: 20, minSpend: 500 })];
    mocks.cart.current.voucherCodes = ["A10", "PLAT"];
    await render();
    expect(links()).toContain("/customer/checkout?voucher=A10&voucher=PLAT");
    expect(container.textContent).toContain("RM170.00");
    expect(container.textContent).toContain("ui.cart.voucherProblem.minSpend");
    expect(mocks.cart.current.setVoucherCodes).not.toHaveBeenCalled();
  });

  it("Check Out carries the chosen vouchers before products or vouchers have loaded", async () => {
    mocks.byCodes.mockImplementation(() => new Promise(() => undefined));
    Object.assign(mocks.cart.current, { activities: [], activitiesReady: false, voucherCodes: ["A10", "PLAT"] });
    await render();
    expect(links()).toContain("/customer/checkout?voucher=A10&voucher=PLAT");
  });

  it("reports no voucher as unfitting when the products cannot be read", async () => {
    mocks.vouchers = [voucher("A10", { vendorId: "vendor-a" })];
    Object.assign(mocks.cart.current, { activities: [], activitiesFailed: true, voucherCodes: ["A10"] });
    await render();
    expect(container.textContent).not.toContain("ui.checkout.vouchersNotApplied");
    expect(links()).toContain("/customer/checkout?voucher=A10");
  });
});
