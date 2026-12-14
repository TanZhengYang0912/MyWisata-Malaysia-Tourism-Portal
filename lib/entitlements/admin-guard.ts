import "server-only";
import { requireStaffAssurance } from '@/lib/auth/staff-assurance';

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { apiFail } from "@/lib/validation/schemas";

export async function verifyActiveGlobalRoles(
  db: SupabaseClient,
  userId: string,
  allowedRoleNames: readonly string[],
): Promise<"ok" | "forbidden" | "unavailable"> {
  try {
    const { data: profile, error: profileError } = await db
      .from("users")
      .select("id,status")
      .eq("id", userId)
      .maybeSingle();

    if (profileError) return "unavailable";
    if (!profile || profile.status !== "active") return "forbidden";

    let roleQuery = db
      .from("user_roles")
      .select("role_id,vendor_id,outlet_id,roles!inner(name)")
      .eq("user_id", userId);
    roleQuery = allowedRoleNames.length === 1
      ? roleQuery.eq("roles.name", allowedRoleNames[0])
      : roleQuery.in("roles.name", [...allowedRoleNames]);

    const { data: globalRole, error: globalRoleError } = await roleQuery
      .is("vendor_id", null)
      .is("outlet_id", null)
      .limit(1)
      .maybeSingle();

    if (globalRoleError) return "unavailable";
    return globalRole ? "ok" : "forbidden";
  } catch {
    return "unavailable";
  }
}

export async function requireAccessControlSuperAdmin() {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();

  if (authError || !user) {
    return {
      db,
      user: null,
      response: apiFail("UNAUTHORIZED", "Sign in required", 401),
    };
  }

  const assuranceResponse = await requireStaffAssurance(db);
  if (assuranceResponse) return { db, user, response: assuranceResponse };
  const { data: isSuperAdmin, error: roleError } = await db.rpc("is_super_admin", { uid: user.id });
  if (roleError) {
    return {
      db,
      user,
      response: apiFail("AUTHORIZATION_UNAVAILABLE", "Unable to verify Access Control authority", 503),
    };
  }
  if (isSuperAdmin !== true) {
    return {
      db,
      user,
      response: apiFail("FORBIDDEN", "Super Admin access required", 403),
    };
  }

  const status = await verifyActiveGlobalRoles(db, user.id, ["super_admin"]);
  if (status === "unavailable") {
    return {
      db,
      user,
      response: apiFail("AUTHORIZATION_UNAVAILABLE", "Unable to verify Access Control authority", 503),
    };
  }
  if (status === "forbidden") {
    return {
      db,
      user,
      response: apiFail("FORBIDDEN", "Active global Super Admin access required", 403),
    };
  }

  return { db, user, response: null };
}
