import type { Role } from "@/backend/core/types";
import { pickDemoRole } from "@/lib/auth/demo-user-role";
import { roleHomePath } from "@/lib/auth/post-login-destination";

export const INTERNAL_ROLES = ["super_admin", "admin", "approver", "staff"] as const satisfies readonly Role[];
export const VENDOR_ROLES = ["vendor_owner", "outlet_manager", "event_vendor"] as const satisfies readonly Role[];
export const ALL_ROLES = [...INTERNAL_ROLES, ...VENDOR_ROLES, "customer"] as const satisfies readonly Role[];

const VALID_ROLE_SET = new Set<string>(ALL_ROLES);

export function normalizeRoles(rawRoles: unknown, fallbackRole?: Role | null): Role[] {
  const seen = new Set<Role>();
  const normalized: Role[] = [];
  if (Array.isArray(rawRoles)) {
    for (const candidate of rawRoles) {
      if (typeof candidate === "string" && VALID_ROLE_SET.has(candidate)) {
        const role = candidate as Role;
        if (!seen.has(role)) {
          seen.add(role);
          normalized.push(role);
        }
      }
    }
  }
  if (normalized.length === 0 && fallbackRole) {
    normalized.push(fallbackRole);
  }
  return normalized;
}

export function isInternalStaff(roles: readonly Role[]): boolean {
  return roles.some((role) => (INTERNAL_ROLES as readonly Role[]).includes(role));
}

export function hasAnyRole(roles: readonly Role[], allowed: readonly Role[]): boolean {
  return roles.some((role) => allowed.includes(role));
}

export function canAccessCustomerPortal(roles: readonly Role[]): boolean {
  return roles.includes("customer") && !isInternalStaff(roles);
}

export function canAccessVendorPortal(roles: readonly Role[]): boolean {
  return hasAnyRole(roles, VENDOR_ROLES) && !isInternalStaff(roles);
}

export function getVendorPortalDestination(
  roles: readonly Role[],
  vendorKind?: "shop" | "event" | null,
): "/vendor/dashboard" | "/vendor/events" | null {
  if (!canAccessVendorPortal(roles)) return null;
  if (roles.includes("event_vendor") || vendorKind === "event") {
    return "/vendor/events";
  }
  if (roles.includes("vendor_owner") || roles.includes("outlet_manager")) {
    return "/vendor/dashboard";
  }
  return null;
}

export function getRoleHomePath(roles: readonly Role[]): string {
  const primary = pickDemoRole(roles.map((name) => ({ roles: { name } })));
  return roleHomePath(primary);
}
