import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TestEvent, findOne, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const mocks = vi.hoisted(() => ({ requireRole: vi.fn(), fetch: vi.fn(), replace: vi.fn() }));
const passThrough = vi.hoisted(() => ({ children }: { children: unknown }) => children);
vi.mock("next/navigation", () => ({ usePathname: () => "/customer", useRouter: () => ({ replace: mocks.replace, push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }) }));
vi.mock("@/components/providers/auth", () => ({ useRequireRole: mocks.requireRole }));
vi.mock("@/components/providers/cart", () => ({ useCart: () => ({ count: 0 }) }));
vi.mock("@/components/providers/wishlist", () => ({ WishlistProvider: passThrough, useWishlist: () => ({ savedIds: new Set() }) }));
vi.mock("@/components/providers/saved-destinations", () => ({ SavedDestinationsProvider: passThrough, useSavedDestinations: () => ({ savedStates: new Set() }) }));
vi.mock("@/components/providers/trip", () => ({ TripProvider: passThrough }));
vi.mock("@/components/providers/support-chat", () => ({ SupportChatProvider: passThrough }));
vi.mock("@/components/customer/customer-capability-gate-dialog", () => ({ CustomerCapabilityGateProvider: passThrough }));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => () => false }));
vi.mock("@/components/customer/use-customer-header-layout", () => ({ useCustomerHeaderLayout: () => undefined }));
vi.mock("@/components/customer/my-pass-dialog", () => ({ MY_PASS_QR_UNDER_MAINTENANCE: true, MyPassDialog: () => null }));
vi.mock("@/components/ui/avatar", () => ({ Avatar: () => null, AvatarFallback: () => null, AvatarImage: () => null }));
vi.mock("@/backend/supabase", () => ({ supabase: { auth: { signOut: vi.fn() } } }));
vi.mock("@/components/shared/notification-bell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/customer/customer-preferences-menu", () => ({ CustomerPreferencesMenu: () => null }));
vi.mock("@/components/customer/customer-site-footer", () => ({ CustomerSiteFooter: () => null }));
vi.mock("@/components/customer/customer-primary-navigation", () => ({ CustomerPrimaryNavigation: () => null }));
vi.mock("@/components/customer/customer-breadcrumbs", () => ({ CustomerBreadcrumbs: () => null }));

import CustomerLayout from "@/app/customer/layout";

let createRoot: typeof import("react-dom/client").createRoot;
let root: ReturnType<typeof import("react-dom/client").createRoot> | undefined;
let document: TestDocument;
let container: TestElement;

const supportRequests = () => mocks.fetch.mock.calls.filter(([url]) => url === "/api/support/unread-count").length;

async function renderAs(currentUser: { id: string; name: string } | null) {
  mocks.requireRole.mockReturnValue({ currentUser, roles: ["customer"], loading: false });
  await act(async () => {
    root?.render(<CustomerLayout><p>page</p></CustomerLayout>);
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe("customer layout support unread count", () => {
  beforeAll(async () => {
    document = installTestDom();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(async () => {
    vi.useFakeTimers();
    mocks.fetch.mockReset();
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ data: { count: 0 } }) });
    vi.stubGlobal("fetch", mocks.fetch);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
    await renderAs({ id: "customer-1", name: "Aisyah" });
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    document.body.removeChild(container);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("does not poll again when the same user's profile reloads", async () => {
    expect(supportRequests()).toBe(1);
    await renderAs({ id: "customer-1", name: "Aisyah" });
    expect(supportRequests()).toBe(1);
  });

  it("polls straight away for a different user", async () => {
    await renderAs({ id: "customer-2", name: "Ben" });
    expect(supportRequests()).toBe(2);
  });

  it("still polls every 30 seconds", async () => {
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(supportRequests()).toBe(2);
  });
});

describe("customer layout sign in", () => {
  it("returns a guest to the whole address, so a voucher in it is not lost", async () => {
    document = installTestDom();
    vi.useFakeTimers();
    vi.stubGlobal("fetch", mocks.fetch);
    Object.assign(window, { location: { pathname: "/customer", search: "?voucher=A10&claim=c1", href: "https://shop.test/customer?voucher=A10&claim=c1" } });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
    const press = async (match: (element: TestElement) => boolean) => act(async () => { findOne(container, match).dispatchEvent(new TestEvent("click", { bubbles: true })); });
    await renderAs(null);
    await press((element) => element.tagName === "BUTTON" && element.getAttribute("aria-label") === "account.guestMenu");
    await press((element) => element.tagName === "BUTTON" && element.textContent === "account.signIn");
    expect(mocks.replace).toHaveBeenCalledWith("/login?next=%2Fcustomer%3Fvoucher%3DA10%26claim%3Dc1");
    act(() => root?.unmount());
    root = undefined;
    document.body.removeChild(container);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
});
