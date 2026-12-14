import { describe, expect, it } from "vitest";
import {
  canAccessCustomerPortal,
  canAccessVendorPortal,
  getRoleHomePath,
  getVendorPortalDestination,
  hasAnyRole,
  isInternalStaff,
  normalizeRoles,
} from "@/lib/auth/role-helpers";

describe("role-helpers", () => {
  it("normalizes and deduplicates roles with optional fallback", () => {
    expect(normalizeRoles(["customer", "vendor_owner", "customer"])).toEqual(["customer", "vendor_owner"]);
    expect(normalizeRoles([], "customer")).toEqual(["customer"]);
    expect(normalizeRoles(undefined, null)).toEqual([]);
  });

  it("allows dual-role customer + vendor accounts to access both portals", () => {
    expect(canAccessCustomerPortal(["customer", "vendor_owner"])).toBe(true);
    expect(canAccessVendorPortal(["customer", "vendor_owner"])).toBe(true);
    expect(getVendorPortalDestination(["customer", "vendor_owner"], "shop")).toBe("/vendor/dashboard");

    expect(canAccessCustomerPortal(["customer", "outlet_manager"])).toBe(true);
    expect(canAccessVendorPortal(["customer", "outlet_manager"])).toBe(true);
    expect(getVendorPortalDestination(["customer", "outlet_manager"])).toBe("/vendor/dashboard");

    expect(canAccessCustomerPortal(["customer", "event_vendor"])).toBe(true);
    expect(canAccessVendorPortal(["customer", "event_vendor"])).toBe(true);
    expect(getVendorPortalDestination(["customer", "event_vendor"])).toBe("/vendor/events");
    expect(getVendorPortalDestination(["customer", "vendor_owner"], "event")).toBe("/vendor/events");
  });

  it("strictly isolates internal staff from customer and vendor portals even with legacy customer/vendor rows", () => {
    for (const internalRole of ["super_admin", "admin", "approver", "staff"] as const) {
      const mixedRoles = [internalRole, "customer", "vendor_owner"] as const;
      expect(isInternalStaff(mixedRoles)).toBe(true);
      expect(canAccessCustomerPortal(mixedRoles)).toBe(false);
      expect(canAccessVendorPortal(mixedRoles)).toBe(false);
      expect(getVendorPortalDestination(mixedRoles, "shop")).toBeNull();
    }
  });

  it("checks role intersection and resolves role home paths accurately", () => {
    expect(hasAnyRole(["customer", "vendor_owner"], ["vendor_owner", "outlet_manager"])).toBe(true);
    expect(hasAnyRole(["customer"], ["vendor_owner", "outlet_manager"])).toBe(false);
    expect(getRoleHomePath(["admin", "customer"])).toBe("/admin/dashboard");
    expect(getRoleHomePath(["approver", "customer"])).toBe("/admin/withdrawals");
    expect(getRoleHomePath(["staff", "customer"])).toBe("/staff");
    expect(getRoleHomePath(["customer", "vendor_owner"])).toBe("/vendor/dashboard");
    expect(getRoleHomePath(["customer", "event_vendor"])).toBe("/vendor/events");
    expect(getRoleHomePath(["customer"])).toBe("/customer");
  });
});
