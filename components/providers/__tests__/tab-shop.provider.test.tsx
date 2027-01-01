import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findOne, installTestDom, TestEvent, type TestDocument, type TestNode } from "@/components/shared/__tests__/render-test-dom";

// The real provider and the real request header together. Tested apart they both passed while two tabs
// of one browser saved to each other's shop.
type Listener = (event: string, session: { user: { id: string } } | null) => void;
const mocks = vi.hoisted(() => ({ listener: null as unknown, userId: "user-1", translate: (key: string) => key, replace: vi.fn() }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: mocks.translate }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/vendor/products", useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: mocks.userId } } }),
      getSession: async () => ({ data: { session: { user: { id: mocks.userId } } } }),
      onAuthStateChange: (listener: unknown) => { mocks.listener = listener; return { data: { subscription: { unsubscribe: vi.fn() } } }; },
      signOut: vi.fn(async () => ({ error: null })),
    },
  }),
}));

import { AuthProvider, useAuth } from "@/components/providers/auth";
import { installTabShopHeader, readTabShop, setTabShop } from "@/lib/vendor/tab-shop";

const shop = (name: string) => ({
  key: `outlet:${name}`, role: "outlet_manager", vendorId: `vendor-${name}`, vendorName: name, vendorKind: "shop", vendorStatus: "approved",
  logoUrl: null, outletId: name, outletName: "Ipoh", outletClosed: false, canEnter: true,
});
type Shop = ReturnType<typeof shop>;

let shops: Shop[];
/** What tab 2 chose, for code that still keeps one choice per browser. */
let browserChoice: string;
let isDown: boolean;
let hold: Promise<void> | null;
let sent: Array<{ path: string; shop: string | null }>;
let auth: ReturnType<typeof useAuth>;
let document: TestDocument;
let createRoot: typeof import("react-dom/client").createRoot;
let root: ReturnType<typeof createRoot>;
let container: HTMLElement;
const stored = new Map<string, string>();
const assign = vi.fn();

/** /api/auth/me as the server answers it: by the shop the request names. */
async function server(input: RequestInfo | URL, init?: RequestInit) {
  const path = String(input);
  const named = new Headers(init?.headers).get("x-mw-shop");
  sent.push({ path, shop: named });
  if (path !== "/api/auth/me") return new Response("{}");
  const list = shops;
  if (hold) await hold;
  if (isDown) return new Response(null, { status: 503 });
  const key = named ?? (browserChoice || null);
  const active = key ? list.find((entry) => entry.key === key) : list.length === 1 ? list[0] : undefined;
  const isGone = Boolean(named) && !active;
  return Response.json({
    user: {
      id: mocks.userId, email: "manager@example.test", fullName: "Mei", avatarUrl: null, tier: "verified", roles: ["customer", "outlet_manager"], status: "active",
      workspaces: list, workspaceGone: isGone, workspaceChoiceNeeded: !active && !isGone && list.length > 1, activeWorkspaceKey: active?.key ?? null,
      activeVendorId: active?.vendorId ?? null, activeVendorName: null, activeVendorStatus: active?.vendorStatus ?? null,
      activeOutletIds: active ? [active.outletId] : [], activeOutletName: active?.outletName ?? null,
      capabilities: {}, verificationFacts: {}, entitlementGeneration: 1, staffRoleNames: [], staffPermissionKeys: [], staffModules: [],
    },
  });
}

function ProductForm() {
  const current = useAuth();
  React.useLayoutEffect(() => { auth = current; });
  const [name, setName] = React.useState("");
  return <><output>{current.activeVendorId}</output><button onClick={() => setName("Songket shirt")}>{name}</button></>;
}

const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });
const emit = async (event: string, id = mocks.userId) => {
  await act(async () => { (mocks.listener as Listener)(event, event === "SIGNED_OUT" ? null : { user: { id } }); });
  await settle();
};
async function open() {
  await act(async () => { root.render(<AuthProvider><ProductForm /></AuthProvider>); });
  await settle();
}

describe("a tab keeps its shop", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    shops = [shop("batik"), shop("durian")];
    browserChoice = "";
    isDown = false;
    hold = null;
    sent = [];
    stored.clear();
    assign.mockReset();
    mocks.userId = "user-1";
    const storage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) };
    Object.defineProperty(window, "sessionStorage", { configurable: true, value: storage });
    Object.defineProperty(window, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } });
    Object.defineProperty(window, "location", { configurable: true, value: { pathname: "/vendor/products", search: "", origin: "https://shop.test", href: "https://shop.test/vendor/products", assign } });
    Reflect.deleteProperty(globalThis, Symbol.for("mw.tab-shop-header"));
    vi.stubGlobal("fetch", vi.fn(server));
    installTabShopHeader();
    container = document.createElement("div") as unknown as HTMLElement;
    document.body.appendChild(container as unknown as TestNode);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    document.body.removeChild(container as unknown as TestNode);
    vi.unstubAllGlobals();
  });

  it("when another tab chooses another shop: same shop, same text, and the save goes there", async () => {
    setTabShop("user-1", "outlet:batik");
    browserChoice = "outlet:batik";
    await open();
    expect(container.textContent).toBe("vendor-batik");
    act(() => { findOne(container as unknown as TestNode, (element) => element.nodeName === "BUTTON").dispatchEvent(new TestEvent("click", { bubbles: true })); });

    browserChoice = "outlet:durian";
    for (const event of ["SIGNED_IN", "TOKEN_REFRESHED"]) await emit(event);
    await act(async () => { await auth.refreshUser(); });

    expect(container.textContent).toBe("vendor-batikSongket shirt");
    await fetch(`/api/vendors/${auth.activeVendorId}/products`, { method: "POST" });
    expect(sent.at(-1)).toEqual({ path: "/api/vendors/vendor-batik/products", shop: "outlet:batik" });
  });

  it("when the server is down for a moment", async () => {
    setTabShop("user-1", "outlet:batik");
    await open();
    isDown = true;
    await emit("TOKEN_REFRESHED");
    isDown = false;
    await emit("SIGNED_IN");
    expect(auth.activeVendorId).toBe("vendor-batik");
  });

  it("when the only shop gets company later", async () => {
    shops = [shop("batik")];
    await open();
    expect(readTabShop()).toEqual({ userId: "user-1", key: "outlet:batik" });
    shops = [shop("batik"), shop("durian")];
    await emit("SIGNED_IN");
    expect(auth.activeVendorId).toBe("vendor-batik");
  });

  it("until the person signs out or somebody else signs in", async () => {
    setTabShop("user-1", "outlet:batik");
    await open();
    await emit("SIGNED_OUT");
    expect(readTabShop()).toBeNull();

    setTabShop("user-1", "outlet:batik");
    mocks.userId = "user-2";
    await emit("SIGNED_IN");
    expect(sent.at(-1)).toEqual({ path: "/api/auth/me", shop: null });
    expect(auth.workspaceChoiceNeeded).toBe(true);
  });

  it("and a late answer never undoes a new choice", async () => {
    setTabShop("user-1", "outlet:batik");
    await open();
    let release!: () => void;
    hold = new Promise((resolve) => { release = resolve; });
    shops = [shop("durian")];
    await emit("SIGNED_IN");
    setTabShop("user-1", "outlet:durian");
    release();
    await settle();
    expect(readTabShop()?.key).toBe("outlet:durian");
    expect(assign).not.toHaveBeenCalled();
  });

  it("loads the portal again when the shop is lost, and never shows the other one in this page", async () => {
    setTabShop("user-1", "outlet:batik");
    await open();
    shops = [shop("durian")];
    await emit("SIGNED_IN");
    expect(assign.mock.calls).toEqual([["/vendor"]]);
    expect(readTabShop()).toBeNull();
    expect(container.textContent).toBe("vendor-batik");
  });

  it.each(["/customer/checkout", "/vendor/choose"])("stays on %s when the shop is lost, and asks again without it", async (pathname) => {
    Object.assign(window.location, { pathname });
    setTabShop("user-1", "outlet:batik");
    shops = [shop("durian"), shop("songket")];
    await open();
    expect(assign).not.toHaveBeenCalled();
    expect(sent.map((request) => request.shop)).toEqual(["outlet:batik", null]);
    expect(auth).toMatchObject({ loading: false, workspaceChoiceNeeded: true });
  });
});
