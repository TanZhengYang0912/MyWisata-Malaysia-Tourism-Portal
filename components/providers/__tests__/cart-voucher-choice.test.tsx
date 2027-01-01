import React, { StrictMode, act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDom, type TestDocument } from "@/components/shared/__tests__/render-test-dom";
import { canMergeCartItemLines } from "@/backend/core/helpers";
import type { CartItem, Voucher } from "@/backend/core/types";

const server = vi.hoisted(() => ({
  pathname: "/customer/cart",
  currentUser: null as { id: string } | null,
  lines: [] as CartItem[],
  read: vi.fn(),
  byCodes: vi.fn(),
}));

vi.mock("next/navigation", () => ({ usePathname: () => server.pathname }));
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: server.currentUser }) }));
vi.mock("@/backend/domains/catalogue", () => ({
  getActivitiesByIds: vi.fn(async () => []), getVouchers: async () => [], getVouchersByCodes: server.byCodes,
  mapWithConcurrencyTwo: async <T, R>(list: T[], run: (item: T) => Promise<R>) => Promise.all(list.map(run)),
}));
vi.mock("@/backend/domains/commerce", () => ({
  getCart: (userId: string) => server.read(userId),
  addToCart: async (_userId: string, item: CartItem) => {
    if (!server.lines.some((line) => canMergeCartItemLines(line, item))) server.lines = [...server.lines, { ...item, cartItemId: `c-${item.activityId}` }];
    return { items: [...server.lines] };
  },
  removeFromCart: async (_userId: string, cartItemId: string) => {
    server.lines = server.lines.filter((line) => line.cartItemId !== cartItemId);
    return [...server.lines];
  },
  clearCartItems: async (_userId: string, keys: string[]) => {
    server.lines = server.lines.filter((line) => !keys.includes(`cart-item:${line.cartItemId}`));
  },
}));
vi.mock("@/lib/customer/guest-cart", () => ({ getGuestCart: async () => [] }));

import { useCartVouchers } from "@/app/customer/cart/use-cart-vouchers";
import { CartProvider, useCart } from "@/components/providers/cart";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
let cart: ReturnType<typeof useCart>;
let storage: Map<string, string>;
/** Every value the page was given, so a value shown for one render only is caught too. */
let seen: { user: string; codes: string[] }[];

const line = (id: string): CartItem => ({ cartItemId: `c-${id}`, activityId: id, variantId: `v-${id}`, outletId: "o1", qty: 1 });
const wanted = (id: string): CartItem => ({ activityId: id, variantId: `v-${id}`, outletId: "o1", qty: 1 });
const settle = async () => { for (let index = 0; index < 10; index += 1) await Promise.resolve(); };
const block = () => {
  const refuse = () => { throw new Error("blocked"); };
  vi.stubGlobal("sessionStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
};

function Probe() {
  const value = useCart();
  React.useLayoutEffect(() => { cart = value; seen.push({ user: server.currentUser?.id ?? "guest", codes: value.voucherCodes }); });
  return null;
}
/** The part of the cart page that reads the vouchers; its effects run before the provider's. */
function CartVouchers() {
  const { items, voucherCodes, setVoucherCodes } = useCart();
  useCartVouchers({
    customerId: server.currentUser?.id, vendorIds: ["vendor-a"], codes: voucherCodes, onCodesChange: setVoucherCodes,
    items: items.map((item) => ({ productId: item.activityId, quantity: item.qty, unitPrice: 10 })),
    price: (vouchers) => ({ subtotal: 20, discount: 0, total: 20, vouchers: (vouchers ?? []).map((voucher) => ({ voucher, discount: 1 })) }),
  });
  return null;
}
const app = () => <StrictMode><CartProvider><Probe />{server.pathname === "/customer/cart" && <CartVouchers />}</CartProvider></StrictMode>;
/** A client navigation, or an account change, in the page that is already open. */
async function open(address: string, userId: string | null = "u1") {
  const [pathname, search] = address.split("?");
  Object.assign(window.location, { pathname, search: search ? `?${search}` : "" });
  server.pathname = pathname;
  server.currentUser = userId ? { id: userId } : null;
  await act(async () => { root.render(app()); await settle(); });
}
/** A full page load: nothing in memory is left, and the account is known only after the first render. */
async function reload(address: string, userId: string | null = "u1") {
  if (root) await act(async () => root.unmount());
  root = createRoot(document.createElement("div") as unknown as Element);
  await open(address, null);
  await open(`${window.location.pathname}${window.location.search}`, userId);
}
/** From a product page, as the customer does: the cart page is where the earlier choice comes back. */
async function buyNow(id: string) {
  await open("/customer/activity/p1");
  await act(async () => cart.buyNow(wanted(id)));
}
const choose = (...codes: string[]) => act(async () => cart.setVoucherCodes(codes));

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});
beforeEach(async () => {
  storage = new Map();
  seen = [];
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  });
  const location = { pathname: "/customer/cart", search: "" };
  Object.assign(window, {
    location,
    history: { replaceState: vi.fn((_state: unknown, _title: string, address: string) => {
      const [pathname, search] = address.split("?");
      Object.assign(location, { pathname, search: search ? `?${search}` : "" });
    }) },
  });
  server.lines = [line("a"), line("b")];
  server.byCodes.mockReset().mockResolvedValue([]);
  server.read.mockReset().mockImplementation(async () => [...server.lines]);
  await reload("/customer/cart");
});
afterEach(async () => {
  await act(async () => root.unmount());
  root = undefined as unknown as typeof root;
  vi.unstubAllGlobals();
});

describe("the vouchers the customer chose", () => {
  it("keeps the vouchers across a full reload at an address without them", async () => {
    await choose("A10", "PLAT");
    await reload("/customer/checkout");
    expect(cart.voucherCodes).toEqual(["A10", "PLAT"]);
    await reload("/customer/cart");
    expect(cart.voucherCodes).toEqual(["A10", "PLAT"]);
  });

  it("takes codes from the address once, ahead of the saved ones", async () => {
    await choose("PLAT");
    await reload("/customer/checkout?voucher=a10&stripe_cancelled=1");
    expect(cart.voucherCodes).toEqual(["A10", "PLAT"]);
    expect(window.location).toMatchObject({ pathname: "/customer/checkout", search: "?stripe_cancelled=1" });
    // Next.js adds its own state to the entry only when it is given none.
    expect(window.history.replaceState).toHaveBeenCalledExactlyOnceWith(null, "", "/customer/checkout?stripe_cancelled=1");
    await choose("PLAT");
    await reload(`${window.location.pathname}${window.location.search}`);
    expect(cart.voucherCodes).toEqual(["PLAT"]);
  });

  it("takes codes from the address on a client navigation, and only on the cart and checkout", async () => {
    await choose("PLAT");
    await open("/customer/vouchers?voucher=A10");
    expect(cart.voucherCodes).toEqual(["PLAT"]);
    await open("/customer/checkout?voucher=A10&claim=claim-1");
    expect(cart.voucherCodes).toEqual(["A10", "PLAT"]);
    expect(window.location.search).toBe("?claim=claim-1");
  });

  it("leaves the codes in the address until a guest has signed in", async () => {
    await reload("/customer/checkout?voucher=A10", null);
    expect(cart.voucherCodes).toEqual([]);
    expect(window.location.search).toBe("?voucher=A10");
    await open("/customer/checkout?voucher=A10");
    expect(cart.voucherCodes).toEqual(["A10"]);
    expect(window.location.search).toBe("");
  });

  it("keeps the vouchers when the customer removes the last item and adds another", async () => {
    await choose("A10");
    await act(async () => cart.removeItem(0));
    await act(async () => cart.removeItem(0));
    expect(cart.items).toEqual([]);
    expect(cart.voucherCodes).toEqual(["A10"]);
    await reload("/customer/cart");
    await act(async () => { await cart.addItem(wanted("c")); });
    expect(cart.voucherCodes).toEqual(["A10"]);
  });

  it("keeps the vouchers when the customer removes the last ticked item", async () => {
    await act(async () => cart.toggleSelected("cart-item:c-b"));
    await choose("A10");
    await act(async () => cart.removeItem(0));
    expect(cart.items).toHaveLength(1);
    expect(cart.voucherCodes).toEqual(["A10"]);
  });

  it("keeps the vouchers when the customer clears several items at once", async () => {
    await choose("A10");
    await act(async () => cart.removeItems(["cart-item:c-a", "cart-item:c-b"]));
    expect(cart.items).toEqual([]);
    expect(cart.voucherCodes).toEqual(["A10"]);
  });

  describe("forgets the vouchers once every ticked line was bought", () => {
    it("live, also when the codes came with the link to checkout", async () => {
      await open("/customer/checkout?voucher=A10");
      expect(cart.voucherCodes).toEqual(["A10"]);
      server.lines = [];
      await open("/customer/orders/o1");
      expect(cart.items).toEqual([]);
      expect(cart.voucherCodes).toEqual([]);
    });

    it("live, but not while a ticked line is still in the cart", async () => {
      await choose("A10");
      await open("/customer/checkout");
      server.lines = [line("b")];
      await open("/customer/orders/o1");
      expect(cart.items).toHaveLength(1);
      expect(cart.voucherCodes).toEqual(["A10"]);
    });

    it("after a reload", async () => {
      await choose("A10");
      server.lines = [line("b")];
      await reload("/customer/orders/o1");
      expect(cart.voucherCodes).toEqual(["A10"]);
      server.lines = [];
      await reload("/customer/orders/o1");
      expect(cart.voucherCodes).toEqual([]);
    });

    it("but keeps a voucher that came with the address of that same reload", async () => {
      await choose("A10");
      server.lines = [line("c")];
      await reload("/customer/cart?voucher=NEW&claim=claim-1");
      expect(cart.voucherCodes).toEqual(["NEW"]);
    });

    it("but not when the ticks were removed, or the cart never had any", async () => {
      await act(async () => cart.setAllSelected(false));
      await choose("A10");
      await act(async () => cart.removeItem(0));
      expect(cart.voucherCodes).toEqual(["A10"]);

      server.lines = [];
      storage.clear();
      await reload("/customer/cart?voucher=A10");
      expect(cart.voucherCodes).toEqual(["A10"]);
      await act(async () => cart.addItem(wanted("a")));
      expect(cart.voucherCodes).toEqual(["A10"]);
      await reload("/customer/cart");
      expect(cart.voucherCodes).toEqual(["A10"]);
    });

    it("but not while the cart is loading, or when reading it fails", async () => {
      await choose("A10");
      let finish!: (lines: CartItem[]) => void;
      server.read.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
      await reload("/customer/checkout");
      expect(cart.itemsLoading).toBe(true);
      expect(cart.voucherCodes).toEqual(["A10"]);
      await act(async () => { finish([...server.lines]); await settle(); });
      expect(cart.voucherCodes).toEqual(["A10"]);

      server.read.mockRejectedValue(new Error("offline"));
      await reload("/customer/checkout");
      expect(cart.itemsLoadError).toBe(true);
      expect(cart.voucherCodes).toEqual(["A10"]);
      server.read.mockImplementation(async () => [...server.lines]);
      await act(async () => { cart.reloadItems(); await settle(); });
      expect(cart.voucherCodes).toEqual(["A10"]);
    });
  });

  it("sets vouchers aside for Buy now and restores them in the cart", async () => {
    await choose("A10", "PLAT");
    await buyNow("p1");
    expect(cart.voucherCodes).toEqual([]);
    await buyNow("p2");
    await reload("/customer/checkout");
    expect(cart.voucherCodes).toEqual([]);

    // The separate purchase is paid: its line leaves the cart, the vouchers set aside do not.
    server.lines = [line("a"), line("b")];
    await reload("/customer/orders/o1");
    expect(cart.voucherCodes).toEqual([]);
    await open("/customer/cart");
    expect(cart.voucherCodes).toEqual(["A10", "PLAT"]);

    await choose("PLAT");
    await reload("/customer/cart");
    expect(cart.voucherCodes).toEqual(["PLAT"]);
  });

  it("restores the vouchers set aside even when trip checkout replaced the ticks", async () => {
    await choose("A10");
    await buyNow("p1");
    await act(async () => cart.setSelectedKeys(["cart-item:c-b"]));
    await open("/customer/cart?voucher=NEW");
    expect(cart.voucherCodes).toEqual(["NEW", "A10"]);
  });

  it("never shows one customer's vouchers to another customer or a guest", async () => {
    await choose("A10");
    await buyNow("p1");
    await choose("PLAT");
    seen = [];
    await open("/customer/cart", null);
    await choose("GUEST");
    expect(cart.voucherCodes).toEqual([]);
    server.lines = [line("x")];
    await open("/customer/cart", "u2");
    expect(cart.voucherCodes).toEqual([]);
    expect(seen.filter((entry) => entry.codes.length > 0)).toEqual([]);

    await choose("B5");
    server.lines = [line("a"), line("b"), line("p1")];
    await open("/customer/checkout", "u1");
    expect(cart.voucherCodes).toEqual(["PLAT"]);
    await open("/customer/cart", "u1");
    expect(cart.voucherCodes).toEqual(["PLAT", "A10"]);
  });

  it("does not end the next customer's choice with an answer meant for the previous one", async () => {
    await choose("A10");
    await open("/customer/checkout", "u2");
    await choose("B5");
    let finish!: (lines: CartItem[]) => void;
    server.read.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await open("/customer/orders/o1", "u2");
    await open("/customer/checkout", "u1");
    await act(async () => { finish([]); await settle(); });
    expect(cart.items).toHaveLength(2);
    expect(cart.voucherCodes).toEqual(["A10"]);
  });

  it("does not end the next customer's choice when the last line leaves as the customer changes", async () => {
    storage.set("customer-cart-vouchers-u2", JSON.stringify(["B5"]));
    server.lines = [line("a")];
    await reload("/customer/cart");
    await act(async () => {
      await cart.removeItem(0);
      server.currentUser = { id: "u2" };
      root.render(app());
    });
    expect(cart.voucherCodes).toEqual(["B5"]);
  });

  it("keeps the choice in memory when storage is blocked", async () => {
    block();
    await choose("A10");
    await open("/customer/activity/p1");
    await open("/customer/checkout?voucher=PLAT");
    expect(cart.voucherCodes).toEqual(["PLAT", "A10"]);
    await buyNow("p1");
    expect(cart.voucherCodes).toEqual([]);
    await open("/customer/cart");
    expect(cart.voucherCodes).toEqual(["PLAT", "A10"]);
  });

  it("applies the voucher used on the voucher page and keeps the others, in the real order of effects", async () => {
    const voucher = (code: string, vendorId?: string) => ({ id: code, code, vendorId }) as Voucher;
    const fetcher = vi.fn(async (..._request: [string, RequestInit]) => Response.json({ data: { valid: true } }));
    vi.stubGlobal("fetch", fetcher);
    server.byCodes.mockImplementation(async (codes: string[]) => [voucher("A10", "vendor-a"), voucher("PLAT"), voucher("A15", "vendor-a")].filter((entry) => codes.includes(entry.code)));
    await open("/customer/vouchers");
    await choose("A10", "PLAT");
    await open("/customer/cart?voucher=A15&claim=claim-1");
    expect(cart.voucherCodes).toEqual(["A15", "PLAT"]);
    expect(storage.get("customer-cart-vouchers-u1")).toBe(JSON.stringify(["A15", "PLAT"]));
    expect(window.location).toMatchObject({ pathname: "/customer/cart", search: "" });
    const checked = fetcher.mock.calls.map(([, options]) => JSON.parse(String(options.body)) as { code: string; intent: string });
    expect(checked.map(({ code, intent }) => [code, intent])).toEqual([["A15", "apply"], ["PLAT", "view"]]);
  });

  it("ignores saved vouchers it cannot read", async () => {
    storage.set("customer-cart-vouchers-u1", "{\"broken\"");
    await reload("/customer/checkout?voucher=A10");
    expect(cart.voucherCodes).toEqual(["A10"]);
  });
});
