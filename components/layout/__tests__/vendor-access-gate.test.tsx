import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDom, type TestDocument, type TestNode } from "@/components/shared/__tests__/render-test-dom";

const routerReplace = vi.fn();
const routerRefresh = vi.fn();
const authState = vi.hoisted(() => ({
  loading: false,
  user: null as { id: string; roles: string[]; vendorKind?: "shop" | "event"; activeVendorStatus?: string | null; activeOutletClosed?: boolean } | null,
  pathname: "/vendor/dashboard",
  workspaces: [] as unknown[],
  activeWorkspaceKey: null as string | null,
  activeWorkspace: null as { informationDueAt: string | null } | null,
  workspaceChoiceNeeded: false,
  vendorHomeHref: "/vendor/dashboard" as string | null,
  isVendor: false,
  isVendorOwner: false,
  isOutletManager: false,
  isEventVendor: false,
  isInternalStaff: false,
  isCustomer: false,
  revalidateUser: vi.fn(),
}));

const router = { replace: routerReplace, refresh: routerRefresh };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => authState.pathname,
}));

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => authState,
}));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, values?: { date?: string }) => [key, values?.date].filter(Boolean).join(" "), i18n: { resolvedLanguage: "en" } }) }));

import VendorAccessGate from "@/components/layout/vendor-access-gate";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLElement | null = null;

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("VendorAccessGate", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    routerReplace.mockReset();
    authState.loading = false;
    authState.pathname = "/vendor/dashboard";
    routerRefresh.mockReset();
    authState.workspaces = [];
    authState.activeWorkspaceKey = null;
    authState.activeWorkspace = null;
    authState.workspaceChoiceNeeded = false;
    authState.vendorHomeHref = "/vendor/dashboard";
    authState.user = { id: "user-1", roles: ["customer"] };
    authState.isVendor = false;
    authState.isVendorOwner = false;
    authState.isOutletManager = false;
    authState.isEventVendor = false;
    authState.isInternalStaff = false;
    authState.isCustomer = true;
    authState.revalidateUser = vi.fn();
    container = document.createElement("div") as unknown as HTMLElement;
    document.body.appendChild(container as unknown as TestNode);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root?.unmount());
    if (container) document.body.removeChild(container as unknown as TestNode);
    root = null;
    container = null;
  });

  it("performs one silent revalidation for a stale customer session and unlocks vendor access when approved", async () => {
    let resolveRevalidation!: (value: { user: { id: string }; roles: string[] }) => void;
    authState.revalidateUser.mockImplementation(() => new Promise((resolve) => {
      resolveRevalidation = resolve;
    }));

    await act(async () => {
      root?.render(<VendorAccessGate><div>Vendor Workspace Content</div></VendorAccessGate>);
      await settle();
    });

    expect(authState.revalidateUser).toHaveBeenCalledTimes(1);
    expect(routerReplace).not.toHaveBeenCalled();

    authState.user = { id: "user-1", roles: ["customer", "vendor_owner"], activeVendorStatus: "approved" };
    authState.isVendor = true;
    authState.isVendorOwner = true;
    await act(async () => {
      resolveRevalidation({ user: { id: "user-1" }, roles: ["customer", "vendor_owner"] });
      await settle();
      root?.render(<VendorAccessGate><div>Vendor Workspace Content</div></VendorAccessGate>);
      await settle();
    });

    expect(container?.textContent).toContain("Vendor Workspace Content");
    expect(routerReplace).not.toHaveBeenCalled();
    expect(authState.revalidateUser).toHaveBeenCalledTimes(1);
  });

  it("redirects pure customers to /customer after a single revalidation with zero loop", async () => {
    authState.revalidateUser.mockResolvedValue({
      user: { id: "user-1" },
      roles: ["customer"],
    });

    await act(async () => {
      root?.render(<VendorAccessGate><div>Vendor Workspace Content</div></VendorAccessGate>);
      await settle();
      await settle();
    });

    expect(routerReplace).toHaveBeenCalledWith("/customer");
    expect(authState.revalidateUser).toHaveBeenCalledTimes(1);
  });

  it("redirects internal staff straight to their staff home without revalidating", async () => {
    authState.user = { id: "admin-1", roles: ["admin", "customer"] };
    authState.isInternalStaff = true;
    authState.isCustomer = false;

    await act(async () => {
      root?.render(<VendorAccessGate><div>Vendor Workspace Content</div></VendorAccessGate>);
      await settle();
    });

    expect(routerReplace).toHaveBeenCalledWith("/admin/dashboard");
    expect(authState.revalidateUser).not.toHaveBeenCalled();
  });

  async function open(pathname: string, who: "owner" | "event" | "manager", state: { status?: string | null; choose?: boolean; workspaces?: number } = {}) {
    authState.pathname = pathname;
    authState.user = { id: "user-1", roles: [who === "owner" ? "vendor_owner" : who === "event" ? "event_vendor" : "outlet_manager"], vendorKind: who === "event" ? "event" : "shop", activeVendorStatus: state.status === undefined ? "approved" : state.status };
    authState.isVendor = true;
    authState.isVendorOwner = who === "owner";
    authState.isEventVendor = who === "event";
    authState.isOutletManager = who === "manager";
    authState.vendorHomeHref = who === "event" ? "/vendor/events" : "/vendor/dashboard";
    authState.workspaceChoiceNeeded = state.choose ?? false;
    authState.workspaces = Array.from({ length: state.workspaces ?? 1 });
    await act(async () => {
      root?.render(<VendorAccessGate><div>Vendor Workspace Content</div></VendorAccessGate>);
      await settle();
    });
    return container?.textContent ?? "";
  }

  it.each([["/vendor/orders", "owner"], ["/vendor/scanner", "owner"], ["/vendor/suspension", "owner"], ["/vendor/events", "event"], ["/vendor/suspension", "event"]] as const)(
    "lets the owner of a suspended shop see %s with a notice (%s)", async (pathname, who) => {
      const text = await open(pathname, who, { status: "suspended" });
      expect(text).toContain("Vendor Workspace Content");
      expect(text).toContain("shell.suspended.owner");
      expect(text.includes("shell.suspended.appeal")).toBe(pathname !== "/vendor/suspension");
      expect(routerReplace).not.toHaveBeenCalled();
    });

  it("keeps the owner of a suspended shop out of the page editor", async () => {
    expect(await open("/vendor/outlets/studio", "owner", { status: "suspended" })).not.toContain("Vendor Workspace Content");
    expect(routerReplace).toHaveBeenCalledWith("/vendor/outlets");
  });

  it.each(["suspended", null])("locks a manager out while the shop's status is %s", async (status) => {
    const text = await open("/vendor/orders", "manager", { status });
    expect(text).not.toContain("Vendor Workspace Content");
    expect(text).toContain("shell.suspended.manager");
  });

  it("sends someone with several shops to the picker, and remembers the page", async () => {
    vi.stubGlobal("location", { search: "?tab=new" });
    (window as unknown as { location: unknown }).location = { search: "?tab=new" };
    expect(await open("/vendor/orders", "owner", { status: null, choose: true, workspaces: 2 })).toBe("");
    expect(routerReplace).toHaveBeenCalledExactlyOnceWith("/vendor/choose?next=%2Fvendor%2Forders%3Ftab%3Dnew");
    vi.unstubAllGlobals();
  });

  it.each(["owner", "manager", "event"] as const)("opens the picker for %s without bouncing", async (who) => {
    expect(await open("/vendor/choose", who, { status: null, choose: true, workspaces: 2 })).toContain("Vendor Workspace Content");
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it("has nothing to pick with one shop", async () => {
    expect(await open("/vendor/choose", "event")).toBe("");
    expect(routerReplace).toHaveBeenCalledWith("/vendor/events");
  });

  it.each([
    ["once for a person with several shops", 2, "outlet:batik", "/vendor/dashboard", 1],
    ["not before the shop is known", 2, null, "/vendor/dashboard", 0],
    ["not for a person with one shop", 1, "outlet:batik", "/vendor/dashboard", 0],
    ["not for the picker", 2, "outlet:batik", "/vendor/choose", 0],
  ])("asks the server to draw the page again, now with the shop of the tab: %s", async (_label, count, key, pathname, times) => {
    Object.assign(authState, { pathname, workspaces: Array.from({ length: count }, () => ({})), activeWorkspaceKey: key, isVendor: true, isOutletManager: true });
    authState.user = { id: "user-1", roles: ["outlet_manager"], activeVendorStatus: "approved" };
    for (let render = 0; render < 3; render += 1) {
      await act(async () => {
        root?.render(<VendorAccessGate><div>{render}</div></VendorAccessGate>);
        await settle();
      });
    }
    expect(routerRefresh).toHaveBeenCalledTimes(times);
  });

  it.each([
    ["on every page", "/vendor/orders", true, true],
    ["not where the documents are sent", "/vendor/profile", true, false],
    ["not in the full-screen page editor", "/vendor/outlets/studio", true, false],
    ["not without a request", "/vendor/orders", false, false],
  ])("reminds an owner of documents that are due: %s", async (_label, pathname, isDue, isShown) => {
    Object.assign(authState, { pathname, isVendor: true, isVendorOwner: true, activeWorkspace: { informationDueAt: isDue ? "2027-01-08T02:00:00Z" : null } });
    authState.user = { id: "user-1", roles: ["vendor_owner"], activeVendorStatus: "approved" };
    await act(async () => {
      root?.render(<VendorAccessGate><div>Page</div></VendorAccessGate>);
      await settle();
    });
    expect(container?.textContent).toContain("Page");
    expect(container?.textContent?.includes("shell.documentsDue.text 8 Jan 2027")).toBe(isShown);
    expect(container?.textContent?.includes("shell.documentsDue.action")).toBe(isShown);
  });

  it("keeps the page and what was typed when the reminder goes", async () => {
    let mounts = 0;
    function Page() { React.useEffect(() => { mounts += 1; }, []); return <div>Page</div>; }
    Object.assign(authState, { pathname: "/vendor/orders", isVendor: true, isVendorOwner: true });
    authState.user = { id: "user-1", roles: ["vendor_owner"], activeVendorStatus: "approved" };
    for (const informationDueAt of ["2027-01-08T02:00:00Z", null]) {
      authState.activeWorkspace = { informationDueAt };
      await act(async () => { root?.render(<VendorAccessGate><Page /></VendorAccessGate>); await settle(); });
    }
    expect(container?.textContent).toBe("Page");
    expect(mounts).toBe(1);
  });
});
