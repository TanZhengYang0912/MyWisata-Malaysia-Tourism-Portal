import { NextResponse } from 'next/server';
import { isValidCronAuth } from '@/lib/auth/cron-auth';
import { createServiceClient } from '@/lib/supabase/service';
import { clearMaturedCommissions } from '@/lib/affiliate/clearing';

export async function GET(request: Request) {
  return POST(new Request(request.url, { method: 'POST', headers: request.headers }));
}

/**
 * POST /api/cron/clear-affiliate-commissions
 *
 * CLAUDE-CAMPAIGN-CLEARING-TRANSLATE.md Feature 2: runs
 * clearMaturedCommissions() (lib/affiliate/clearing.ts) on a schedule so the
 * pending -> available lifecycle doesn't depend on someone pressing the
 * admin "Run clearing" button (app/api/admin/affiliate/run-clearing) to be
 * real. Same CRON_SECRET bearer-auth pattern as every other /api/cron/*
 * route in this repo (archive-chats, purge-kyc-evidence) — registered in
 * vercel.json for Vercel Cron to call.
 *
 * Not the same system as /api/cron/clear-earnings, which confirms
 * *recommendation-reward* payouts (confirm_pending_earnings(),
 * pending_earnings_sen) — a different member's module, different table,
 * different money. This route only ever touches affiliate_attributions.
 *
 * Idempotent by construction: clearMaturedCommissions() claims each
 * attribution with an atomic `UPDATE ... WHERE status = 'pending'` before
 * crediting anything, so calling this route twice in a row (a cron retry,
 * an overlapping invocation) cannot double-credit — the second call just
 * finds nothing left to claim. See that function's own doc comment.
 */
export async function POST(request: Request) {
  const startedAt = new Date();
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || !isValidCronAuth(request.headers.get('authorization'), cronSecret)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const service = createServiceClient();
  console.info(`[cron/clear-affiliate-commissions] started=${startedAt.toISOString()}`);
  let result;
  try {
    result = await clearMaturedCommissions(service);
  } catch (error) {
    console.error('[cron/clear-affiliate-commissions] clearing failed', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'affiliate_clearing_unavailable' }, { status: 503 });
  }
  const finishedAt = new Date();
  const clearedAmountRM = result.cleared.reduce((sum, c) => sum + c.amountRM, 0);
  const criticalErrors = result.errors.filter((e) => e.critical).length;

  console.log(
    `[cron/clear-affiliate-commissions] finished=${finishedAt.toISOString()} elapsedMs=${finishedAt.getTime() - startedAt.getTime()} ` +
      `cleared=${result.cleared.length} amountRM=${clearedAmountRM.toFixed(2)} ` +
      `reversed=${result.reversed.length} skipped=${result.skipped} errors=${result.errors.length} critical=${criticalErrors} hasMore=${Boolean(result.hasMore)} busy=${Boolean(result.busy)}`,
  );

  return NextResponse.json({
    cleared: result.cleared.length,
    clearedAmountRM,
    reversed: result.reversed.length,
    skipped: result.skipped,
    errors: result.errors.length,
    criticalErrors,
    hasMore: Boolean(result.hasMore),
    busy: Boolean(result.busy),
  }, { status: criticalErrors > 0 ? 500 : 200 });
}
