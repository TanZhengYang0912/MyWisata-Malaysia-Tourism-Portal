import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { isSameOriginMutation } from '@/lib/checkout/guest-session';
import { enqueueWithdrawalEmail } from '@/lib/email/events';
import { databaseUuidSchema } from '@/lib/validation/schemas';
import { notifyApprovedVendorsForWithdrawal } from '@/lib/payouts/notify-vendor';

export const dynamic = 'force-dynamic';

const withdrawalEmailSchema = z.object({
  withdrawal_id: databaseUuidSchema,
}).strict();

export async function POST(req: Request) {
  if (!isSameOriginMutation(req)) {
    return NextResponse.json({ error: 'Same-origin request required' }, { status: 403 });
  }
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let withdrawalId: string | null = null;
  try {
    const parsed = withdrawalEmailSchema.safeParse(await req.json());
    if (parsed.success) withdrawalId = parsed.data.withdrawal_id;
  } catch {
    // Invalid/empty body is handled as a bad request below.
  }
  if (!withdrawalId) return NextResponse.json({ error: 'Valid withdrawal_id is required' }, { status: 400 });

  const { data: withdrawal, error } = await db
    .from('withdrawal_requests')
    .select('id, user_id, amount, status')
    .eq('id', withdrawalId)
    .eq('user_id', user.id)
    .single();
  if (error || !withdrawal) return NextResponse.json({ error: 'Withdrawal not found' }, { status: 404 });
  if (withdrawal.status !== 'pending') return NextResponse.json({ error: 'Withdrawal is not pending' }, { status: 409 });

  try {
    await enqueueWithdrawalEmail({
      withdrawalId,
      userId: user.id,
      eventType: 'withdrawal_submitted',
      amountRm: Number(withdrawal.amount),
    });
  } catch (emailError) {
    console.error('[withdrawal-email] enqueue failed:', emailError);
    // The withdrawal already succeeded; email is retried from the outbox.
  }
  // The shop bell is separate from the customer bell. Event keys keep a repeated call to one notice.
  await notifyApprovedVendorsForWithdrawal({
    userId: user.id, eventKeyPrefix: `vendor_payout_submitted:${withdrawalId}`, type: 'vendor_payout_submitted', status: 'submitted',
    title: 'Withdrawal request submitted', body: 'Your withdrawal is pending review. You will receive an update when its status changes.',
    reference: withdrawalId, amountRm: Number(withdrawal.amount), logTag: 'withdrawal-submitted', email: false,
  });

  return NextResponse.json({ queued: true });
}
