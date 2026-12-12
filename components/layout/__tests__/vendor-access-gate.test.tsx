import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDom, type TestDocument, type TestNode } from "@/components/shared/__tests__/render-test-dom";

const routerReplace = vi.fn();
const authState = vi.hoisted(() => ({
  loading: false,
  user: null as { id: string; roles: string[]; vendorKind?: "shop" | "event" } | null,
  isVendor: false,
  isVendorOwner: false,
  isOutletManager: false,
  isEventVendor: false,
  isInternalStaff: false,
  isCustomer: false,
  revalidateUser: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplace }),
  usePathname: () => "/vendor/dashboard",
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => authState,
}));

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

    authState.user = { id: "user-1", roles: ["customer", "vendor_owner"] };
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
});
