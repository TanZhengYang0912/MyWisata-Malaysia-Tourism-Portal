// P4 — GET /api/admin/reconciliation?period=YYYY-MM
// Per-order gross / platform fee / affiliate + recommendation payout / vendor
// net / platform net for the month, with the negative-platform-net flag.

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';
import { eventOperationsQuerySchema } from '@/lib/admin/event-operations-filters';
import {
  getOrderMoneyReconciliation,
  getEventReservationOperations,
  getIndeterminateToyyibPayPayments,
} from '@/lib/admin/reconciliation';
import { isToyyibPayProduction, ToyyibPayProvider } from '@/lib/payments/toyyibpay';

const postActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('refresh_overdue') }).strict(),
  z.object({
    action: z.literal('reconcile_toyyibpay_creating'),
    paymentId: databaseUuidSchema,
    resolution: z.enum(['attach_bill', 'mark_not_created']),
    billCode: z.string().regex(/^[A-Za-z0-9]{8}$/).optional(),
    note: z.string().trim().min(5).max(500),
  }).strict(),
]);

function monthRange(period: string | null): { fromISO: string; toISO: string } | null {
  let year: number;
  let month: number; // 1-12
  if (period && /^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    [year, month] = period.split('-').map(Number);
  } else if (period) {
    return null;
  } else {
    const now = new Date();
    year = now.getUTCFullYear();
    month = now.getUTCMonth() + 1;
  }
  const from = new Date(Date.UTC(year, month - 1, 1));
  const to = new Date(Date.UTC(year, month, 1));
  return { fromISO: from.toISOString(), toISO: to.toISOString() };
}

export async function GET(request: Request) {
  const { user, response } = await requireStaffPermission('admin.reconciliation.manage');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const searchParams = new URL(request.url).searchParams;
  const range = monthRange(searchParams.get('period'));
  if (!range) return apiFail('VALIDATION_FAILED', 'period must use YYYY-MM format', 422);

  const operationalParams = Object.fromEntries([...searchParams].filter(([key]) => key !== 'period'));
  const query = eventOperationsQuerySchema.safeParse(operationalParams);
  if (!query.success) return apiFail('VALIDATION_FAILED', 'Invalid exception filters.', 422);
  const service = createServiceClient();
  try {
    const [report, eventOperations, toyyibpayPendingCreation] = await Promise.all([
      getOrderMoneyReconciliation(service, range),
      getEventReservationOperations(service, { actorId: user.id, filters: query.data }),
      typeof getIndeterminateToyyibPayPayments === 'function'
        ? getIndeterminateToyyibPayPayments(service)
        : Promise.resolve([]),
    ]);
    return apiOk({
      ...report,
      eventOperations,
      ...(toyyibpayPendingCreation.length > 0 ? { toyyibpayPendingCreation } : {}),
    });
  } catch (error) {
    // The cause was being discarded, which left a 500 with nothing to diagnose.
    console.error('[reconciliation] report failed', error instanceof Error ? error.message : error);
    return apiFail('DB_ERROR', 'Unable to load event obligations', 500);
  }
}

/** Explicit discovery and ToyyibPay unknown-create recovery actions; report GET remains read-only. */
export async function POST(request: Request) {
  const { user, response } = await requireStaffPermission('admin.reconciliation.manage');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  const parsed = postActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiFail('VALIDATION_FAILED', 'Invalid reconciliation action', 422);
  const service = createServiceClient();

  if (parsed.data.action === 'refresh_overdue') {
    const { data, error } = await service.rpc('refresh_overdue_event_pickups');
    if (error) return apiFail('DB_ERROR', 'Unable to refresh pickup obligations', 503);
    return apiOk(data);
  }

  const { paymentId, resolution, billCode, note } = parsed.data;
  if (resolution === 'attach_bill') {
    if (!billCode) return apiFail('VALIDATION_FAILED', 'An 8-character ToyyibPay BillCode is required.', 422);
    const provider = new ToyyibPayProvider();
    if (!provider.isConfigured()) {
      return apiFail('TOYYIBPAY_UNAVAILABLE', 'ToyyibPay is not configured.', 503);
    }
    const { data: paymentRow, error: paymentErr } = await service
      .from('payments')
      .select('id,order_id,provider,provider_create_status,amount')
      .eq('id', paymentId)
      .maybeSingle();
    if (paymentErr) return apiFail('DB_ERROR', 'Unable to inspect payment record.', 503);
    if (!paymentRow || paymentRow.provider !== 'toyyibpay' || paymentRow.provider_create_status !== 'creating') {
      return apiFail('INVALID_STATE', 'Payment is not awaiting ToyyibPay BillCode recovery.', 409);
    }
    const { data: sessionRow, error: sessionErr } = await service
      .from('checkout_sessions')
      .select('id,currency,total_amount,status,expires_at')
      .eq('order_id', paymentRow.order_id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (sessionErr || !sessionRow) return apiFail('DB_ERROR', 'Unable to inspect checkout session.', 503);
    if (sessionRow.status === 'paid') {
      return apiFail('INVALID_STATE', 'Checkout session is already paid.', 409);
    }

    const expectedAmountSen = Math.round(Number(paymentRow.amount) * 100);
    let evidence = null;
    try {
      evidence = await provider.getPaymentEvidence(billCode);
    } catch {
      return apiFail('TOYYIBPAY_UNAVAILABLE', 'Unable to verify BillCode with ToyyibPay.', 503);
    }
    if (
      evidence
      && (evidence.externalReference !== sessionRow.id
        || evidence.amountSen !== expectedAmountSen
        || !/^[A-Za-z0-9_-]{1,243}$/.test(evidence.providerEventReference))
    ) {
      return apiFail('BILL_MISMATCH', 'ToyyibPay BillCode transactions do not match this checkout session.', 409);
    }

    const isSessionTerminal = ['failed', 'cancelled', 'expired'].includes(sessionRow.status)
      || (sessionRow.expires_at ? new Date(sessionRow.expires_at).getTime() <= Date.now() : false);
    let billDeactivated = false;
    if (!evidence && isSessionTerminal) {
      const deactivated = await provider.deactivateBill(billCode);
      if (deactivated !== 'deactivated') {
        return apiFail('TOYYIBPAY_UNAVAILABLE', 'Checkout session is closed and the ToyyibPay bill could not be deactivated.', 503);
      }
      billDeactivated = true;
    }

    const { data: attached, error: attachErr } = await service.rpc('reconcile_indeterminate_toyyibpay_payment', {
      p_payment_id: paymentId,
      p_actor_id: user.id,
      p_resolution: 'attach_bill',
      p_bill_code: billCode,
      p_note: note,
    });
    if (attachErr || !attached) {
      return apiFail('RECONCILIATION_CONFLICT', 'Could not attach BillCode to payment.', 409);
    }

    if (evidence) {
      const outcome = evidence.status === 'succeeded'
        ? 'succeeded'
        : evidence.status === 'pending'
          ? 'pending'
          : 'failed';
      if (outcome === 'failed' && ['failed', 'cancelled', 'expired'].includes(sessionRow.status)) {
        return apiOk({ recovery: attached, settlement: null });
      }
      if (outcome === 'succeeded' && isToyyibPayProduction()) {
        const { error: envErr } = await service.rpc('mark_checkout_payment_environment', {
          p_checkout_session_id: sessionRow.id,
          p_provider_payment_id: billCode,
          p_is_live: true,
        });
        if (envErr) {
          return apiFail('DB_ERROR', 'BillCode attached, but payment environment could not be marked.', 503);
        }
      }
      const eventId = `admin-reconcile:${evidence.providerEventReference}:${evidence.rawStatus}`;
      const evidenceHash = createHash('sha256').update(JSON.stringify({
        billCode,
        externalReference: evidence.externalReference,
        amountSen: evidence.amountSen,
        providerEventReference: evidence.providerEventReference,
        rawStatus: evidence.rawStatus,
      })).digest('hex');
      const { data: settled, error: settleErr } = await service.rpc('settle_provider_checkout', {
        p_checkout_session_id: sessionRow.id,
        p_provider: 'toyyibpay',
        p_outcome: outcome,
        p_provider_payment_id: billCode,
        p_provider_event_id: eventId,
        p_payload_sha256: evidenceHash,
        p_amount_sen: evidence.amountSen,
        p_currency: 'MYR',
      });
      if (settleErr) {
        return apiFail('SETTLEMENT_FAILED', 'BillCode attached, but ToyyibPay transaction settlement failed.', 503);
      }
      return apiOk({ recovery: attached, settlement: settled });
    }
    return apiOk({ recovery: attached, settlement: null, ...(billDeactivated ? { billDeactivated: true } : {}) });
  }

  const { data: released, error: releaseErr } = await service.rpc('reconcile_indeterminate_toyyibpay_payment', {
    p_payment_id: paymentId,
    p_actor_id: user.id,
    p_resolution: 'mark_not_created',
    p_bill_code: null,
    p_note: note,
  });
  if (releaseErr || !released) {
    return apiFail('RECONCILIATION_CONFLICT', 'Could not close indeterminate payment record.', 409);
  }
  return apiOk({ recovery: released });
}
