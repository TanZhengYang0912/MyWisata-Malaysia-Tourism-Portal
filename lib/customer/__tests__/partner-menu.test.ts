import { describe, expect, it } from "vitest";
import { getPartnerMenuItems, getVendorPortalMenuItem, PARTNER_MENU_ITEMS } from "@/lib/customer/header-navigation";

describe("getPartnerMenuItems", () => {
  it("shows Become a Vendor for guests and pure customers", () => {
    expect(getPartnerMenuItems([])).toEqual(PARTNER_MENU_ITEMS);
    expect(getPartnerMenuItems(["customer"])).toEqual(PARTNER_MENU_ITEMS);
  });

  it("hides Become a Vendor for dual-role vendors without injecting vendor portal links", () => {
    for (const roles of [
      ["customer", "vendor_owner"],
      ["customer", "outlet_manager"],
      ["customer", "event_vendor"],
    ] as const) {
      const items = getPartnerMenuItems(roles);
      expect(items.map((item) => item.href)).toEqual([
        "/customer/affiliate",
        "/customer/recommendations",
      ]);
      expect(items.some((item) => item.href.startsWith("/vendor/"))).toBe(false);
    }
  });

  it("keeps Become a Vendor and never shows vendor portal links for internal staff", () => {
    for (const internalRole of ["super_admin", "admin", "approver", "staff"] as const) {
      const items = getPartnerMenuItems([internalRole, "customer", "vendor_owner"]);
      expect(items).toEqual(PARTNER_MENU_ITEMS);
      expect(items.some((item) => item.href.startsWith("/vendor/"))).toBe(false);
    }
  });
});

describe("getVendorPortalMenuItem", () => {
  it("returns null for guests, pure customers, and internal staff", () => {
    expect(getVendorPortalMenuItem([])).toBeNull();
    expect(getVendorPortalMenuItem(["customer"])).toBeNull();
    for (const internalRole of ["super_admin", "admin", "approver", "staff"] as const) {
      expect(getVendorPortalMenuItem([internalRole, "customer", "vendor_owner"], "shop")).toBeNull();
    }
  });

  it("returns Vendor Portal switcher for shop vendor owners and outlet managers", () => {
    const ownerItem = getVendorPortalMenuItem(["customer", "vendor_owner"], "shop");
    expect(ownerItem?.href).toBe("/vendor/dashboard");
    expect(ownerItem?.labelKey).toBe("accountItems.vendorPortal");

    const managerItem = getVendorPortalMenuItem(["customer", "outlet_manager"]);
    expect(managerItem?.href).toBe("/vendor/dashboard");
    expect(managerItem?.labelKey).toBe("accountItems.vendorPortal");
  });

  it("returns Event Vendor Portal switcher for event vendors", () => {
    const eventRoleItem = getVendorPortalMenuItem(["customer", "event_vendor"]);
    expect(eventRoleItem?.href).toBe("/vendor/events");
    expect(eventRoleItem?.labelKey).toBe("accountItems.eventVendorPortal");

    const eventKindItem = getVendorPortalMenuItem(["customer", "vendor_owner"], "event");
    expect(eventKindItem?.href).toBe("/vendor/events");
    expect(eventKindItem?.labelKey).toBe("accountItems.eventVendorPortal");
  });
});
