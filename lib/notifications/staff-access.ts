import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { requireStaffAssurance } from "@/lib/auth/staff-assurance";
import { STAFF_NOTIFICATION_FILTERS } from "@/lib/notifications/scope";
import { apiFail } from "@/lib/validation/schemas";

const GLOBAL_STAFF_ROLES = new Set(["admin", "approver", "staff", "super_admin"]);

export type StaffNotificationAccess = { response: Response; filter?: undefined } | { response: null; filter: string };
const refuse = (code: string, message: string, status: number): StaffNotificationAccess => ({ response: apiFail(code, message, status) });

/** Require active staff work permissions before opening the personal staff inbox; the filter keeps each notice to the permission that covers it. */
export async function requireStaffNotificationAccess(db: SupabaseClient, userId: string): Promise<StaffNotificationAccess> {
  const assuranceResponse = await requireStaffAssurance(db);
  if (assuranceResponse) return { response: assuranceResponse };

  const [profileResult, rolesResult] = await Promise.all([
    db.from("users").select("status").eq("id", userId).maybeSingle(),
    db.from("user_roles").select("roles!inner(name)").eq("user_id", userId).is("vendor_id", null).is("outlet_id", null),
  ]);
  if (profileResult.error || rolesResult.error) {
    return refuse("AUTHORIZATION_UNAVAILABLE", "Unable to verify staff notification access", 503);
  }
  if (profileResult.data?.status !== "active") {
    return refuse("FORBIDDEN", "Active staff access required", 403);
  }

  const hasGlobalStaffRole = (rolesResult.data ?? []).some((row) => {
    const roles = (row as { roles?: { name?: unknown } | Array<{ name?: unknown }> }).roles;
    const names = Array.isArray(roles) ? roles.map((role) => role.name) : [roles?.name];
    return names.some((name) => typeof name === "string" && GLOBAL_STAFF_ROLES.has(name));
  });
  if (!hasGlobalStaffRole) return refuse("FORBIDDEN", "Staff access required", 403);

  // Invitation acceptance leaves the coarse staff role in place after the last
  // assignment is revoked. Use the same effective-permission source as routes.
  const permissions = Object.keys(STAFF_NOTIFICATION_FILTERS) as Array<keyof typeof STAFF_NOTIFICATION_FILTERS>;
  const results = await Promise.all(permissions.map((permission) => db.rpc("has_staff_permission", {
    p_user_id: userId,
    p_permission_key: permission,
  })));
  if (results.some((result) => result.error)) {
    return refuse("AUTHORIZATION_UNAVAILABLE", "Unable to verify staff notification access", 503);
  }
  const allowed = permissions.filter((_permission, index) => results[index].data === true);
  if (allowed.length === 0) return refuse("FORBIDDEN", "Staff review permission required", 403);
  return { response: null, filter: allowed.map((permission) => STAFF_NOTIFICATION_FILTERS[permission]).join(",") };
}
