import { NextResponse } from 'next/server';
import { databaseUuidSchema } from '@/lib/validation/schemas';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { deriveCustomerWalletCapabilities } from '@/lib/wallet/customer-capabilities';
import { payoutDestinationDisplayLabel } from '@/lib/payouts/destinations';
import { ownsSuspendedVendor } from '@/lib/wallet/suspension-block';
import { computeProfileCompletion } from '@/lib/verification/eligibility';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const destinationIdParam = new URL(request.url).searchParams.get('destinationId');
  const parsedDestinationId = destinationIdParam === null
    ? { success: true as const, data: null }
    : databaseUuidSchema.safeParse(destinationIdParam);
  if (!parsedDestinationId.success) {
    return NextResponse.json({ error: 'Invalid payout destination' }, { status: 422 });
  }
  const destinationId = parsedDestinationId.data;
  const service = createServiceClient();
  const destinationPromise = destinationId === null
    ? Promise.resolve({ data: null, error: null })
    : service
      .from('payout_destinations')
      .select('id,dest_type,provider,label,masked_ref,verification_status,cooldown_until,updated_at')
      .eq('user_id', user.id)
      .eq('id', destinationId)
      .maybeSingle();

  const [walletResult, profileResult, destinationResult, settingsResult, isSuspendedOwner] = await Promise.all([
    db
      .from('wallets')
      .select('topup_sen,earnings_sen,pending_earnings_sen,reserved_earnings_sen,withdrawn_earnings_sen')
      .eq('user_id', user.id)
      .maybeSingle(),
    db
      .from('users')
      .select('email_verified_at,phone_verified_at,profile_completed_at,full_name,avatar_url,bio,city,country,kyc_status,stripe_payouts_enabled')
      .eq('id', user.id)
      .maybeSingle(),
    destinationPromise,
    service
      .from('platform_settings')
      .select('key,value')
      .in('key', ['withdrawal.min_amount_sen', 'withdrawal.dual_approval_threshold_sen']),
    ownsSuspendedVendor(service, user.id).catch((error: unknown) => {
      // The balance still loads; the server refuses the withdrawal itself.
      console.error('[wallet-summary]', error);
      return false;
    }),
  ]);
  if (walletResult.error) return NextResponse.json({ error: 'Unable to load wallet balance' }, { status: 500 });
  if (settingsResult.error) return NextResponse.json({ error: 'Unable to load withdrawal settings' }, { status: 503 });
  if (profileResult.error || !profileResult.data) return NextResponse.json({ error: 'Unable to load wallet readiness' }, { status: 500 });
  if (destinationResult.error) return NextResponse.json({ error: 'Unable to load payout destination' }, { status: 500 });
  if (destinationId !== null && !destinationResult.data) {
    return NextResponse.json({ error: 'Payout destination not found' }, { status: 404 });
  }

  const wallet = walletResult.data;
  const settingsByKey = new Map((settingsResult.data ?? []).map((row) => [row.key, row.value]));
  const minAmountRaw = settingsByKey.get('withdrawal.min_amount_sen');
  const dualThresholdRaw = settingsByKey.get('withdrawal.dual_approval_threshold_sen');
  const configuredMinimum = minAmountRaw == null ? 5000 : Number(minAmountRaw);
  if (!Number.isSafeInteger(configuredMinimum) || configuredMinimum < 100) return NextResponse.json({ error: 'Withdrawal settings are invalid' }, { status: 503 });
  const configuredDualThreshold = dualThresholdRaw == null ? 50000 : Number(dualThresholdRaw);
  if (!Number.isSafeInteger(configuredDualThreshold) || configuredDualThreshold < 100) return NextResponse.json({ error: 'Withdrawal settings are invalid' }, { status: 503 });
  const destination = destinationResult.data;
  const capabilities = deriveCustomerWalletCapabilities({
    emailVerified: Boolean(profileResult.data.email_verified_at),
    phoneVerified: Boolean(profileResult.data.phone_verified_at),
    profileComplete: Boolean(profileResult.data.profile_completed_at)
      && computeProfileCompletion({
        fullName: profileResult.data.full_name,
        avatarUrl: profileResult.data.avatar_url,
        bio: profileResult.data.bio,
        city: profileResult.data.city,
        country: profileResult.data.country,
        profileCompletedAt: profileResult.data.profile_completed_at,
      }).complete,
    kycStatus: profileResult.data.kyc_status,
    availableEarningsSen: wallet?.earnings_sen ?? 0,
    minimumWithdrawalSen: configuredMinimum,
    stripePayoutsEnabled: Boolean(profileResult.data.stripe_payouts_enabled),
    stripeFallback: destinationId === null,
    destination: destination ? {
      id: destination.id,
      type: destination.dest_type === 'ewallet' ? 'e_wallet' : 'bank_account',
      provider: destination.provider ?? 'legacy',
      displayLabel: payoutDestinationDisplayLabel({
        destType: destination.dest_type,
        label: destination.label,
        maskedRef: destination.masked_ref,
      }),
      status: destination.verification_status === 'verified'
        || destination.verification_status === 'disabled'
        || destination.verification_status === 'failed'
        ? destination.verification_status
        : 'pending',
      cooldownUntil: destination.cooldown_until,
      updatedAt: destination.updated_at,
    } : null,
  });

  return NextResponse.json({
    data: {
      topupSen: wallet?.topup_sen ?? 0,
      earningsSen: wallet?.earnings_sen ?? 0,
      pendingEarningsSen: wallet?.pending_earnings_sen ?? 0,
      reservedEarningsSen: wallet?.reserved_earnings_sen ?? 0,
      withdrawnEarningsSen: wallet?.withdrawn_earnings_sen ?? 0,
      minimumWithdrawalSen: configuredMinimum,
      dualApprovalThresholdSen: configuredDualThreshold,
      ...capabilities,
      withdrawalBlocked: isSuspendedOwner ? 'vendor_suspended' : null,
    },
    error: null,
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
