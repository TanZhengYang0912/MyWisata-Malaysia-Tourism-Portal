import { apiFail, apiOk } from '@/lib/validation/schemas';
import { createServiceClient } from '@/lib/supabase/service';
import { findCollectedLines } from '@/lib/admin/refund-collection';
import { readReviewQueue, reviewQueueQuery } from '@/lib/admin/review-queue';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import type { Json } from '@/types/database';

export const dynamic = 'force-dynamic';

type RefundQueryRow = {
  id: string;
  order_id: string;
  amount: number | string;
  reason: string | null;
  reason_code: string | null;
  status: string;
  provider_refund_id: string | null;
  manual_reference: string | null;
  wallet_topup_sen: number | null;
  wallet_earnings_sen: number | null;
  external_amount_sen: number | null;
  funding_snapshot_at: string | null;
  provider_failure_code: string | null;
  provider_failure_message: string | null;
  attempt_count: number | null;
  created_at: string;
  updated_at: string;
  refund_scope: string | null;
  review_claimed_at: string | null;
  review_claimed_by: string | null;
  provider_attempt_id: string | null;
  auto_process_lease_until: string | null;
  claimed_by: { full_name: string | null } | Array<{ full_name: string | null }> | null;
  payments: { method: string | null; provider: string | null } | Array<{ method: string | null; provider: string | null }> | null;
  orders: { display_id: string | null } | Array<{ display_id: string | null }> | null;
};

export async function GET(request: Request) {
  const { user, response } = await requireStaffPermission('admin.refunds.manage');
  if (response) return response;

  const filters = reviewQueueQuery(request, 'refunds');
  if (!filters.success) return apiFail('VALIDATION_FAILED', 'Invalid refund queue filters', 422);
  const service = createServiceClient();
  const { data: queue, error: queueError } = await readReviewQueue(service, 'refunds', filters.data);
  if (queueError) return apiFail('DB_ERROR', 'Unable to load refund requests', 500);
  // The cards count the work waiting, so a search or status filter must not change them.
  if (filters.data.status || filters.data.search?.trim()) {
    const { data: whole, error: wholeError } = await readReviewQueue(service, 'refunds', { page: 1, pageSize: 15, search: '' });
    if (wholeError) return apiFail('DB_ERROR', 'Unable to load refund requests', 500);
    queue.summary = whole.summary;
  }
  const ids = (queue?.items ?? []).map((item: { id: string }) => item.id);
  if (ids.length === 0) return apiOk({ ...queue, refunds: [] });
  const [{ data, error }, { data: evidenceById, error: evidenceError }] = await Promise.all([
    service
      .from('refunds')
      .select('id,order_id,amount,reason,reason_code,status,provider_refund_id,manual_reference,wallet_topup_sen,wallet_earnings_sen,external_amount_sen,funding_snapshot_at,provider_failure_code,provider_failure_message,attempt_count,created_at,updated_at,refund_scope,review_claimed_at,review_claimed_by,provider_attempt_id,auto_process_lease_until,claimed_by:users!refunds_review_claimed_by_fkey(full_name),payments(method,provider),orders(display_id)')
      .in('id', ids)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
    service.rpc('get_event_refund_evidence_batch', { p_refunds: ids }),
  ]);
  if (error) return apiFail('DB_ERROR', 'Unable to load refund requests', 500);
  if (evidenceError) return apiFail('DB_ERROR', 'Unable to load refund evidence', 500);
  const evidenceMap = (evidenceById ?? {}) as Record<string, Json>;
  const collected = await findCollectedLines(service, ((data ?? []) as unknown as RefundQueryRow[]).map((refund) => refund.order_id));
  if (collected.error) return apiFail('DB_ERROR', 'Unable to load collection records', 500);

  const refunds = ((data ?? []) as unknown as RefundQueryRow[]).map((refund) => {
    const payment = Array.isArray(refund.payments) ? refund.payments[0] : refund.payments;
    const order = Array.isArray(refund.orders) ? refund.orders[0] : refund.orders;
    const holder = Array.isArray(refund.claimed_by) ? refund.claimed_by[0] : refund.claimed_by;
    const isPending = refund.status === 'pending';
    return {
      id: refund.id,
      orderId: refund.order_id,
      orderNumber: order?.display_id ?? null,
      amountRm: Number(refund.amount),
      reason: refund.reason ?? null,
      reasonCode: refund.reason_code ?? null,
      evidence: (evidenceMap[refund.id] ?? { items: [], version: null }) as Json,
      collected: collected.lines.get(refund.order_id) ?? [],
      status: refund.status,
      provider: payment?.provider ?? null,
      method: payment?.method ?? null,
      providerRefundId: refund.provider_refund_id ?? null,
      manualReference: refund.manual_reference ?? null,
      walletTopupSen: Number(refund.wallet_topup_sen ?? 0),
      walletEarningsSen: Number(refund.wallet_earnings_sen ?? 0),
      externalAmountSen: refund.funding_snapshot_at != null && refund.external_amount_sen != null
        ? Number(refund.external_amount_sen)
        : payment?.method === 'wallet'
          ? 0
          : Math.round(Number(refund.amount) * 100),
      fundingSnapshotted: refund.funding_snapshot_at != null,
      failureCode: refund.provider_failure_code ?? null,
      failureMessage: refund.provider_failure_message ?? null,
      // The same conditions as reject_order_refund_review.
      canReject: isPending
        && refund.review_claimed_at == null
        && refund.provider_attempt_id == null
        && refund.provider_refund_id == null
        && refund.refund_scope !== 'event_payment_compensation'
        && (refund.auto_process_lease_until == null || Date.parse(refund.auto_process_lease_until) <= Date.now()),
      lockedBy: isPending && refund.review_claimed_by && refund.review_claimed_by !== user.id
        ? holder?.full_name?.trim() || refund.review_claimed_by
        : null,
      attemptCount: refund.attempt_count ?? 0,
      createdAt: refund.created_at,
      updatedAt: refund.updated_at,
    };
  });

  return apiOk({ ...queue, refunds });
}
