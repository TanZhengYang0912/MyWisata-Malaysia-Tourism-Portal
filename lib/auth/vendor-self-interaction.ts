import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Checks whether a user owns or is assigned to a vendor or specific outlet.
 * Used to block dual-role vendors from self-reviewing or opening customer
 * support/chat threads against their own business.
 */
export async function isUserAffiliatedWithVendorOrOutlet(
  db: SupabaseClient,
  userId: string,
  vendorId: string | null | undefined,
  outletId?: string | null,
): Promise<boolean> {
  if (!userId || (!vendorId && !outletId)) return false;

  const checks: Promise<{ affiliated: boolean; error: { message: string } | null }>[] = [];

  if (vendorId) {
    checks.push(
      Promise.resolve(
        db
          .from("vendors")
          .select("id")
          .eq("id", vendorId)
          .eq("owner_id", userId)
          .maybeSingle(),
      ).then(({ data, error }) => ({ affiliated: Boolean(data), error })),
    );
    checks.push(
      Promise.resolve(
        db
          .from("user_roles")
          .select("user_id")
          .eq("user_id", userId)
          .eq("vendor_id", vendorId)
          .limit(1)
          .maybeSingle(),
      ).then(({ data, error }) => ({ affiliated: Boolean(data), error })),
    );
  }

  if (outletId) {
    checks.push(
      Promise.resolve(
        db
          .from("outlet_managers")
          .select("user_id")
          .eq("user_id", userId)
          .eq("outlet_id", outletId)
          .maybeSingle(),
      ).then(({ data, error }) => ({ affiliated: Boolean(data), error })),
    );
  }

  const results = await Promise.all(checks);
  for (const result of results) {
    if (result.error) throw new Error(result.error.message);
    if (result.affiliated) return true;
  }

  return false;
}
