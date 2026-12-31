// P4 — vendor order settlement breakdown for the caller's own vendor.
// GET /api/vendor/settlements[?vendorId=...] — per-order gross / platform fee /
// net, pending vs cleared totals. vendorId param honoured only for super_admin;
// anyone else's is derived from their session (same guard as
// /api/vendor/share-analytics).

import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiOk, apiFail } from '@/lib/validation/schemas';
import { isSuperAdmin } from '@/lib/affiliate/admin-guard';
import { resolveVendorForUser } from '@/lib/affiliate/vendor-share-stats';
import { getVendorSettlements } from '@/lib/vendor/settlement';
import { getVendorFee } from '@/lib/vendor/fee-tiers';

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const requestedVendorId = new URL(request.url).searchParams.get('vendorId');

  let vendorId: string;
  if (requestedVendorId && (await isSuperAdmin(supabase, user.id))) {
    vendorId = requestedVendorId;
  } else {
    let context;
    try {
      context = await resolveVendorForUser(user.id);
    } catch (error) {
      console.error('[vendor-settlements] vendor lookup failed:', error instanceof Error ? error.message : error);
      return apiFail('DB_ERROR', 'Unable to verify vendor access', 503);
    }
    if (!context) return apiFail('FORBIDDEN', 'No approved vendor is linked to this account', 403);
    if (context.role !== 'vendor_owner') return apiFail('FORBIDDEN', 'Vendor owner permission required', 403);
    if (requestedVendorId && requestedVendorId !== context.vendorId) {
      return apiFail('FORBIDDEN', "Cannot view another vendor's settlements", 403);
    }
    vendorId = context.vendorId;
  }

  const service = createServiceClient();
  try {
    const [settlements, fee] = await Promise.all([getVendorSettlements(service, vendorId), getVendorFee(service, vendorId)]);
    return apiOk({ ...settlements, fee });
  } catch (error) {
    console.error('[vendor-settlements] load failed:', error instanceof Error ? error.message : error);
    return apiFail('DB_ERROR', 'Unable to load settlements', 503);
  }
}
