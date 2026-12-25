import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDom, type TestDocument } from "@/components/shared/__tests__/render-test-dom";
import { canMergeCartItemLines } from "@/backend/core/helpers";
import type { CartItem } from "@/backend/core/types";

/** A small server: adding merges into a matching line, as both cart APIs do, and every write returns all lines. */
const server = vi.hoisted(() => ({
  pathname: "/customer/activity/p1",
  currentUser: null as { id: string } | null,
  lines: [] as CartItem[],
  read: vi.fn(),
  add: vi.fn(),
  setQty: vi.fn(),
}));

vi.mock("next/navigation", () => ({ usePathname: () => server.pathname }));
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: server.currentUser }) }));
vi.mock("@/backend/domains/catalogue", () => ({ getActivitiesByIds: vi.fn(async () => []) }));
vi.mock("@/backend/domains/commerce", () => ({
  getCart: () => server.read(),
  addToCart: async (_userId: string, item: CartItem) => ({ items: await server.add(item) }),
  updateCartQty: (_userId: string, cartItemId: string, qty: number) => server.setQty(cartItemId, qty),
}));
vi.mock("@/lib/customer/guest-cart", () => ({
  getGuestCart: () => server.read(),
  addGuestCartItem: (item: CartItem) => server.add(item),
  updateGuestCartQty: (key: string, qty: number) => server.setQty(key.replace("cart-item:", ""), qty),
}));

import { CartProvider, useCart } from "@/components/providers/cart";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
let cart: ReturnType<typeof useCart>;
let storage: Map<string, string>;

const line = (id: string, qty = 1): CartItem => ({ cartItemId: `c-${id}`, activityId: id, variantId: `v-${id}`, outletId: "o1", qty });
const wanted = (id: string, qty = 1): CartItem => ({ activityId: id, variantId: `v-${id}`, outletId: "o1", qty });
const ticked = () => cart.selectedItems.map((item) => item.activityId).sort();
const qtyOf = (id: string) => cart.items.find((item) => item.activityId === id)?.qty;

function Probe() {
  const value = useCart();
  React.useLayoutEffect(() => { cart = value; });
  return null;
}
async function open(pathname: string) {
  server.pathname = pathname;
  await act(async () => root.render(<CartProvider><Probe /></CartProvider>));
}
async function mount(pathname = "/customer/activity/p1") {
  root = createRoot(document.createElement("div") as unknown as Element);
  await open(pathname);
}

describe.each([["signed in", { id: "u1" }], ["guest", null]] as const)("CartProvider.buyNow, %s", (_name, user) => {
  const savedKey = `customer-cart-selection-before-buy-now-${user?.id ?? "guest"}`;
  const selectionKey = `customer-cart-selection-${user?.id ?? "guest"}`;

  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    storage = new Map();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
    });
    server.currentUser = user;
    server.lines = [line("a", 2), line("b")];
    server.read.mockReset().mockImplementation(async () => [...server.lines]);
    server.add.mockReset().mockImplementation(async (item: CartItem) => {
      const existing = server.lines.find((candidate) => canMergeCartItemLines(candidate, item));
      server.lines = existing
        ? server.lines.map((candidate) => (candidate === existing ? { ...existing, qty: existing.qty + item.qty } : candidate))
        : [...server.lines, { ...item, cartItemId: `c-${item.activityId}` }];
      return [...server.lines];
    });
    server.setQty.mockReset().mockImplementation(async (cartItemId: string, qty: number) => {
      server.lines = server.lines.map((candidate) => (candidate.cartItemId === cartItemId ? { ...candidate, qty } : candidate));
      return [...server.lines];
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it("adds a new item once and ticks only that line", async () => {
    await mount();
    await act(async () => cart.buyNow(wanted("p1", 3)));
    expect(server.add).toHaveBeenCalledTimes(1);
    expect(server.setQty).not.toHaveBeenCalled();
    expect(ticked()).toEqual(["p1"]);
    expect([qtyOf("p1"), qtyOf("a"), qtyOf("b")]).toEqual([3, 2, 1]);
  });

  it("sets a line that is already in the cart to the chosen quantity", async () => {
    await mount();
    await act(async () => cart.buyNow(wanted("a", 5)));
    expect(server.add).not.toHaveBeenCalled();
    expect(server.setQty).toHaveBeenCalledExactlyOnceWith("c-a", 5);
    expect(ticked()).toEqual(["a"]);
    expect([qtyOf("a"), qtyOf("b")]).toEqual([5, 1]);
  });

  it("writes nothing when the quantity is already right", async () => {
    await mount();
    await act(async () => cart.buyNow(wanted("a", 2)));
    expect(server.add).not.toHaveBeenCalled();
    expect(server.setQty).not.toHaveBeenCalled();
    expect(ticked()).toEqual(["a"]);
  });

  it("corrects the quantity when the server merged a line added in another tab", async () => {
    await mount();
    server.lines = [...server.lines, line("p1", 4)];
    await act(async () => cart.buyNow(wanted("p1", 2)));
    expect(server.setQty).toHaveBeenCalledExactlyOnceWith("c-p1", 2);
    expect(qtyOf("p1")).toBe(2);
    expect(ticked()).toEqual(["p1"]);
  });

  it("ticks the earlier lines again, plus this one, once when the cart opens", async () => {
    await mount();
    await act(async () => cart.toggleSelected("cart-item:c-b"));
    await act(async () => cart.buyNow(wanted("p1")));
    await open("/customer/checkout");
    expect(ticked()).toEqual(["p1"]);
    await open("/customer/cart");
    expect(ticked()).toEqual(["a", "p1"]);
    expect(storage.has(savedKey)).toBe(false);

    await act(async () => cart.toggleSelected("cart-item:c-a"));
    await open("/customer/checkout");
    await open("/customer/cart");
    expect(ticked()).toEqual(["p1"]);
  });

  it("keeps the first saved ticks through a second Buy now", async () => {
    await mount();
    await act(async () => cart.buyNow(wanted("p1")));
    await act(async () => cart.buyNow(wanted("p2")));
    expect(ticked()).toEqual(["p2"]);
    await open("/customer/cart");
    expect(ticked()).toEqual(["a", "b", "p1", "p2"]);
  });

  it("handles two presses at once as one line with the chosen quantity", async () => {
    await mount();
    await act(async () => { await Promise.all([cart.buyNow(wanted("p1", 2)), cart.buyNow(wanted("p1", 2))]); });
    expect(server.add).toHaveBeenCalledTimes(1);
    expect(qtyOf("p1")).toBe(2);
    expect(ticked()).toEqual(["p1"]);
  });

  it("uses the quantity left by a change that is still being saved", async () => {
    await mount();
    await act(async () => { await Promise.all([cart.updateQty(0, 9), cart.buyNow(wanted("a", 2))]); });
    expect(qtyOf("a")).toBe(2);
  });

  it("leaves the ticks alone and rejects when adding fails", async () => {
    await mount();
    server.add.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { await expect(cart.buyNow(wanted("p1"))).rejects.toThrow("offline"); });
    expect(ticked()).toEqual(["a", "b"]);
    expect(storage.has(savedKey)).toBe(false);
  });

  it("shows the added line but keeps the ticks when correcting its quantity fails", async () => {
    await mount();
    server.lines = [...server.lines, line("p1", 4)];
    server.setQty.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { await expect(cart.buyNow(wanted("p1"))).rejects.toThrow("offline"); });
    expect(qtyOf("p1")).toBe(5);
    expect(ticked()).toEqual(["a", "b"]);
  });

  it("reloads the cart first after a failed load, and rejects when that fails too", async () => {
    server.read.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("still offline"));
    await mount();
    expect(cart.itemsLoadError).toBe(true);
    await act(async () => { await expect(cart.buyNow(wanted("a", 2))).rejects.toThrow("still offline"); });
    expect(server.add).not.toHaveBeenCalled();

    await act(async () => cart.buyNow(wanted("a", 2)));
    expect(server.add).not.toHaveBeenCalled();
    expect(cart.itemsLoadError).toBe(false);
    expect(ticked()).toEqual(["a"]);
  });

  it("rejects without writing while the cart is still loading", async () => {
    let finish!: (lines: CartItem[]) => void;
    server.read.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await mount();
    await act(async () => { await expect(cart.buyNow(wanted("p1"))).rejects.toThrow("cart_not_loaded"); });
    expect(server.add).not.toHaveBeenCalled();
    await act(async () => finish([...server.lines]));
    expect(ticked()).toEqual(["a", "b"]);
  });

  it("restores the ticks on a hard reload of the cart only after the items have loaded", async () => {
    server.lines = [...server.lines, line("p1")];
    storage.set(selectionKey, JSON.stringify(["cart-item:c-p1"]));
    storage.set(savedKey, JSON.stringify(["cart-item:c-a", "cart-item:c-gone"]));
    let finish!: (lines: CartItem[]) => void;
    server.read.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await mount("/customer/cart");
    expect(storage.has(savedKey)).toBe(true);
    await act(async () => finish([...server.lines]));
    expect(ticked()).toEqual(["a", "p1"]);
    expect(storage.has(savedKey)).toBe(false);
  });

  it("keeps the saved ticks when the cart fails to load", async () => {
    storage.set(savedKey, JSON.stringify(["cart-item:c-a"]));
    server.read.mockRejectedValueOnce(new Error("offline"));
    await mount("/customer/cart");
    expect(storage.has(savedKey)).toBe(true);
  });

  it("does not add the earlier ticks to a selection replaced by the trip planner", async () => {
    await mount();
    await act(async () => cart.buyNow(wanted("p1")));
    await act(async () => cart.setSelectedKeys(["cart-item:c-b"]));
    await open("/customer/cart");
    expect(ticked()).toEqual(["b"]);
  });

  it("still restores the earlier ticks after another line was added to the selection", async () => {
    await mount();
    await act(async () => cart.toggleSelected("cart-item:c-b"));
    await act(async () => cart.buyNow(wanted("p1")));
    await act(async () => cart.setSelectedKeys([...cart.selectedKeys, "cart-item:c-b"]));
    await open("/customer/cart");
    expect(ticked()).toEqual(["a", "b", "p1"]);
  });

  it("works without session storage", async () => {
    vi.stubGlobal("sessionStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } });
    await mount();
    await act(async () => cart.buyNow(wanted("p1")));
    expect(ticked()).toEqual(["p1"]);
  });
});
