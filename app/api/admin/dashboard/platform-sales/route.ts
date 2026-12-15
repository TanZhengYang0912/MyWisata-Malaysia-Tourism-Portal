// Platform sales for the admin dashboard's performance card. The counting rule, the
// ranges and the staff permission check live in the database function
// (migration 20261215100000_admin_platform_sales), which runs as the signed-in caller.

import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { apiFail, apiOk } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

const querySchema = z.object({ range: z.enum(['12m', '30d', '7d']).default('12m') });

export async function GET(request: Request) {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return apiFail('VALIDATION_FAILED', 'Range must be 12m, 30d or 7d', 422);

  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const { data, error } = await db.rpc('get_admin_platform_sales', { p_range: parsed.data.range });
  if (error) {
    if (error.message?.includes('permission_required')) return apiFail('FORBIDDEN', 'Reconciliation permission required', 403);
    if (error.message?.includes('invalid_range')) return apiFail('VALIDATION_FAILED', 'Range must be 12m, 30d or 7d', 422);
    return apiFail('PLATFORM_SALES_UNAVAILABLE', 'Platform sales are unavailable right now', 503);
  }
  return apiOk(data);
}
