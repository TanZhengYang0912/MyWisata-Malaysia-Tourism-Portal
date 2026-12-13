import { z } from 'zod';

import { requireStaffAssurance } from '@/lib/auth/staff-assurance';
import { verifyActiveGlobalRoles } from '@/lib/entitlements/admin-guard';
import { createClient } from '@/lib/supabase/server';
import { apiFail, apiOk, databaseUuidSchema, parseBody } from '@/lib/validation/schemas';

const schema = z.object({ outcome: z.literal('fraud'), reason: z.string().trim().min(10).max(500) }).strict();

export async function POST(request: Request, context: { params: Promise<{ orderId: string }> }) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  const assuranceResponse = await requireStaffAssurance(db);
  if (assuranceResponse) return assuranceResponse;

  const roleStatus = await verifyActiveGlobalRoles(db, user.id, ['admin', 'super_admin']);
  if (roleStatus === 'unavailable') return apiFail('AUTHORIZATION_UNAVAILABLE', 'Unable to verify Admin authority', 503);
  if (roleStatus === 'forbidden') return apiFail('FORBIDDEN', 'Admin role required', 403);

  const { orderId } = await context.params;
  if (!databaseUuidSchema.safeParse(orderId).success) {
    return apiFail('VALIDATION_FAILED', 'Invalid order ID', 422);
  }

  const parsed = await parseBody(request, schema);
  if (!parsed.ok) return parsed.response;
  const { data, error } = await db.rpc('mark_order_financial_outcome', {
    p_order_id: orderId,
    p_status: parsed.data.outcome,
    p_actor_id: user.id,
    p_provider_event_id: null,
    p_reason: parsed.data.reason,
  });
  if (error) return apiFail('OUTCOME_FAILED', 'Unable to record the financial outcome', 422);
  return apiOk({ orderId, outcome: parsed.data.outcome, reversedCount: Number(data ?? 0) });
}
