import React, { act } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDom, type TestDocument } from "@/components/shared/__tests__/render-test-dom";
import type { CartItem } from "@/backend/core/types";

const state = vi.hoisted(() => ({
  currentUser: { id: "customer-1" } as { id: string } | null,
  getCart: vi.fn(),
  clearCartItems: vi.fn(),
  getGuestCart: vi.fn(),
  removeGuestCartItem: vi.fn(),
  getActivitiesByIds: vi.fn(),
}));

vi.mock("next/navigation", () => ({ usePathname: () => "/customer/cart" }));
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: state.currentUser }) }));
vi.mock("@/backend/domains/commerce", () => ({
  getCart: state.getCart,
  clearCartItems: state.clearCartItems,
}));
vi.mock("@/lib/customer/guest-cart", () => ({
  getGuestCart: state.getGuestCart,
  removeGuestCartItem: state.removeGuestCartItem,
}));
vi.mock("@/backend/domains/catalogue", () => ({ getActivitiesByIds: state.getActivitiesByIds }));
vi.mock("@/backend/core/helpers", () => ({
  cartItemKey: (item: CartItem) => `${item.activityId}|${item.variantId ?? ""}|${item.slotId ?? ""}|${item.outletId ?? ""}`,
  cartTotals: vi.fn(() => ({ subtotal: 0, discount: 0, total: 0, vouchers: [] })),
}));

import { CartProvider, useCart } from "@/components/providers/cart";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("CartProvider.removeItems", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    state.currentUser = { id: "customer-1" };
    state.getCart.mockReset();
    state.clearCartItems.mockReset();
    state.getGuestCart.mockReset();
    state.removeGuestCartItem.mockReset();
    state.getActivitiesByIds.mockReset().mockImplementation(async (ids: string[]) => ids.map((id) => ({ id })));
  });

  it("clears deduplicated keys and refreshes the server cart for signed-in users", async () => {
    const activeItem: CartItem = { cartItemId: "c-1", activityId: "act-active", variantId: "v-1", outletId: "outlet-1", qty: 1 };
    const staleA: CartItem = { cartItemId: "c-2", activityId: "act-stale-a", variantId: "v-2", outletId: "outlet-2", qty: 1 };
    const staleB: CartItem = { cartItemId: "c-3", activityId: "act-stale-b", variantId: "v-3", outletId: "outlet-2", qty: 2 };
    state.getCart
      .mockResolvedValueOnce([activeItem, staleA, staleB])
      .mockResolvedValueOnce([activeItem]);
    state.clearCartItems.mockResolvedValue(undefined);

    let cart!: ReturnType<typeof useCart>;
    function Probe() {
      const value = useCart();
      React.useLayoutEffect(() => { cart = value; });
      return null;
    }

    const container = document.createElement("div");
    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(<CartProvider><Probe /></CartProvider>);
      await settle();
    });

    expect(cart.count).toBe(3);

    await act(async () => {
      await cart.removeItems([
        "act-stale-a|v-2||outlet-2",
        "act-stale-b|v-3||outlet-2",
        "act-stale-a|v-2||outlet-2",
      ]);
      await settle();
    });

    expect(state.clearCartItems).toHaveBeenCalledWith("customer-1", [
      "act-stale-a|v-2||outlet-2",
      "act-stale-b|v-3||outlet-2",
    ]);
    expect(state.getCart).toHaveBeenCalledTimes(2);
    expect(cart.count).toBe(1);
    expect(cart.items).toEqual([activeItem]);

    await act(async () => root.unmount());
  });

  it("keeps showing the other products, without reading them again, after a removal", async () => {
    const line = (id: string) => ({ cartItemId: `c-${id}`, activityId: id, variantId: "v", outletId: "o", qty: 1 }) as CartItem;
    state.getCart.mockResolvedValueOnce([line("a"), line("b")]).mockResolvedValueOnce([line("b")]);
    state.clearCartItems.mockResolvedValue(undefined);
    const ready: boolean[] = [];
    let cart!: ReturnType<typeof useCart>;
    function Probe() {
      const value = useCart();
      React.useLayoutEffect(() => { cart = value; if (value.items.length > 0) ready.push(value.activitiesReady); });
      return null;
    }
    const root = createRoot(document.createElement("div") as unknown as Element);
    await act(async () => { root.render(<CartProvider><Probe /></CartProvider>); await settle(); });
    expect(cart.activitiesReady).toBe(true);
    ready.length = 0;

    await act(async () => { await cart.removeItems(["a|v||o"]); await settle(); });
    expect(cart.items).toHaveLength(1);
    expect(ready).not.toContain(false);
    expect(state.getActivitiesByIds).toHaveBeenCalledTimes(1);

    await act(async () => { cart.reloadActivities(); await settle(); });
    expect(state.getActivitiesByIds).toHaveBeenLastCalledWith(["b"]);
    await act(async () => root.unmount());
  });

  it("removes each deduplicated key sequentially for guest carts", async () => {
    state.currentUser = null;
    const activeItem: CartItem = { cartItemId: "g-1", activityId: "act-active", variantId: "v-1", outletId: "outlet-1", qty: 1 };
    const staleA: CartItem = { cartItemId: "g-2", activityId: "act-stale-a", variantId: "v-2", outletId: "outlet-2", qty: 1 };
    const staleB: CartItem = { cartItemId: "g-3", activityId: "act-stale-b", variantId: "v-3", outletId: "outlet-2", qty: 1 };
    state.getGuestCart.mockResolvedValueOnce([activeItem, staleA, staleB]);
    state.removeGuestCartItem
      .mockResolvedValueOnce([activeItem, staleB])
      .mockResolvedValueOnce([activeItem]);

    let cart!: ReturnType<typeof useCart>;
    function Probe() {
      const value = useCart();
      React.useLayoutEffect(() => { cart = value; });
      return null;
    }

    const container = document.createElement("div");
    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(<CartProvider><Probe /></CartProvider>);
      await settle();
    });

    expect(cart.count).toBe(3);

    await act(async () => {
      await cart.removeItems([
        "act-stale-a|v-2||outlet-2",
        "act-stale-b|v-3||outlet-2",
        "act-stale-b|v-3||outlet-2",
      ]);
      await settle();
    });

    expect(state.clearCartItems).not.toHaveBeenCalled();
    expect(state.removeGuestCartItem).toHaveBeenNthCalledWith(1, "act-stale-a|v-2||outlet-2");
    expect(state.removeGuestCartItem).toHaveBeenNthCalledWith(2, "act-stale-b|v-3||outlet-2");
    expect(state.removeGuestCartItem).toHaveBeenCalledTimes(2);
    expect(cart.count).toBe(1);
    expect(cart.items).toEqual([activeItem]);

    await act(async () => root.unmount());
  });

  it.each(["guest", "signed-in", "refresh"])("reconciles %s failures without replaying removals", async (mode) => {
    if (mode === "guest") state.currentUser = null;
    const a = { cartItemId: "1", activityId: "a", qty: 1 };
    const b = { cartItemId: "2", activityId: "b", qty: 1 };
    const read = mode === "guest" ? state.getGuestCart : state.getCart;
    read.mockResolvedValueOnce([a, b]);
    if (mode === "refresh") {
      state.clearCartItems.mockResolvedValueOnce(undefined);
      read.mockRejectedValueOnce(new Error("offline"));
    } else {
      read.mockResolvedValueOnce([]);
      state.clearCartItems.mockRejectedValueOnce(new Error("offline"));
      state.removeGuestCartItem.mockResolvedValueOnce([b]).mockRejectedValueOnce(new Error("offline"));
    }
    let cart!: ReturnType<typeof useCart>;
    function Probe() {
      const value = useCart();
      React.useLayoutEffect(() => { cart = value; });
      return null;
    }
    const root = createRoot(document.createElement("div") as unknown as Element);
    await act(async () => { root.render(<CartProvider><Probe /></CartProvider>); });
    await act(async () => {
      await expect(cart.removeItems(["a|||", "b|||"])).rejects.toThrow("offline");
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(cart.items).toEqual([]);
    expect(state.clearCartItems).toHaveBeenCalledTimes(mode === "guest" ? 0 : 1);
    expect(state.removeGuestCartItem).toHaveBeenCalledTimes(mode === "guest" ? 2 : 0);
    await act(async () => root.unmount());
  });
});
