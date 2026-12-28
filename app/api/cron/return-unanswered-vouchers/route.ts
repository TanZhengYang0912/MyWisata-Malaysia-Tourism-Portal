import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { log } from '@/lib/log';
import { getRequestId } from '@/lib/request-id';

const BATCH_SIZE = 100;

/**
 * Hourly: a manager's voucher that waits more than seven days for the owner returns to draft.
 * The database function changes the voucher and stores its notice and audit entry together, so a retry is safe.
 */
async function returnUnansweredVouchers(request: Request) {
  const requestId = getRequestId(request);
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'unauthorized', requestId }, { status: 401 });
  }

  const { data, error } = await createServiceClient().rpc('return_unanswered_vouchers', { p_limit: BATCH_SIZE });
  if (error || typeof data !== 'number') {
    log('error', '[cron/return-unanswered-vouchers] run failed', { requestId, error: error?.message });
    return NextResponse.json({ error: 'return_unanswered_vouchers_unavailable', requestId }, { status: 500 });
  }
  return NextResponse.json({ returned: data, limitReached: data === BATCH_SIZE, requestId });
}

export const dynamic = 'force-dynamic';
export const GET = returnUnansweredVouchers;
export const POST = returnUnansweredVouchers;
