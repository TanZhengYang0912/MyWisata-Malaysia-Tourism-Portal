import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { resolveGuestCommissionReviewSchema } from '@/lib/validation/affiliate-schemas';
import { resolveGuestCommissionReview } from '@/lib/affiliate/clearing';

interface Props {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, { params }: Props) {
  const { id } = await params;
  const { user, response } = await requireStaffPermission('admin.affiliate.manage');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const parsed = await parseBody(request, resolveGuestCommissionReviewSchema);
  if (!parsed.ok) return parsed.response;

  const service = createServiceClient();
  const { data: attribution, error: ownerError } = await service
    .from('affiliate_attributions')
    .select('id, affiliate_clicks(affiliate_links(user_id))')
    .eq('id', id)
    .maybeSingle<{ id: string; affiliate_clicks: { affiliate_links: { user_id: string } | null } | null }>();
  const affiliateId = attribution?.affiliate_clicks?.affiliate_links?.user_id;
  if (affiliateId === user.id) {
    return apiFail('SELF_DEALING', 'You cannot review your own commission. Ask another authorised admin to do it.', 403);
  }
  // A missing attribution continues to the review function, which answers stale.
  if (ownerError || (attribution && !affiliateId)) {
    console.error('[guest-commission-review] owner lookup failed', id, ownerError?.message ?? 'missing click or link owner');
    return apiFail('DB_ERROR', 'Could not resolve this review', 500);
  }

  const result = await resolveGuestCommissionReview(
    service, id, parsed.data.version, parsed.data.action, user.id,
  );
  if (result.outcome === 'error') return apiFail('DB_ERROR', result.error ?? 'Could not resolve this review', 500);
  if (result.outcome === 'stale') return apiFail('INVALID_STATE', 'This review was already changed. Refresh the list and try again.', 409);
  return apiOk({ id, status: result.decision, version: result.version });
}
