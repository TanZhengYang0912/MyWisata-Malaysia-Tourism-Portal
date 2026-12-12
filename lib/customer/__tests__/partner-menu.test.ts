import { describe, expect, it } from "vitest";
import { getPartnerMenuItems, PARTNER_MENU_ITEMS } from "@/lib/customer/header-navigation";

describe("getPartnerMenuItems", () => {
  it("shows Become a Vendor for guests and pure customers", () => {
    expect(getPartnerMenuItems([])).toEqual(PARTNER_MENU_ITEMS);
    expect(getPartnerMenuItems(["customer"])).toEqual(PARTNER_MENU_ITEMS);
  });

  it("swaps Become a Vendor to Vendor Portal for shop vendor owners and outlet managers", () => {
    const ownerItems = getPartnerMenuItems(["customer", "vendor_owner"], "shop");
    expect(ownerItems.map((item) => item.href)).toEqual([
      "/customer/affiliate",
      "/vendor/dashboard",
      "/customer/recommendations",
    ]);
    expect(ownerItems[1].labelKey).toBe("accountItems.vendorPortal");

    const managerItems = getPartnerMenuItems(["customer", "outlet_manager"]);
    expect(managerItems[1].href).toBe("/vendor/dashboard");
  });

  it("swaps Become a Vendor to Event Vendor Portal for event vendors", () => {
    const eventRoleItems = getPartnerMenuItems(["customer", "event_vendor"]);
    expect(eventRoleItems[1].href).toBe("/vendor/events");
    expect(eventRoleItems[1].labelKey).toBe("accountItems.eventVendorPortal");

    const eventKindItems = getPartnerMenuItems(["customer", "vendor_owner"], "event");
    expect(eventKindItems[1].href).toBe("/vendor/events");
  });

  it("never shows vendor portal links for internal staff even if legacy roles exist", () => {
    for (const internalRole of ["super_admin", "admin", "approver", "staff"] as const) {
      const items = getPartnerMenuItems([internalRole, "customer", "vendor_owner"], "shop");
      expect(items.some((item) => item.href.startsWith("/vendor/"))).toBe(false);
    }
  });
});
