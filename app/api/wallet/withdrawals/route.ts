import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { toSen } from '@/lib/wallet/amounts';
import { scheduleEmailDelivery } from '@/lib/email/events';
import { retrieveConnectAccountStatus } from '@/lib/stripe/connect-status';
import { apiFail, apiOk, parseBody, databaseUuidSchema } from '@/lib/validation/schemas';
import { notifyWithdrawalApprovers } from '@/lib/wallet/approver-notifications';
import { getPayoutDestinationCapabilities } from '@/lib/payouts/destinations';
import { resolveVerifiedTngIdentity, tngDestinationMatchesIdentity } from '@/lib/payouts/tng-identity';
import { createServiceClient } from '@/lib/supabase/service';
import { ownsSuspendedVendor } from '@/lib/wallet/suspension-block';
import { CUSTOMER_CAPABILITY, resolveCustomerCapability } from '@/lib/auth/customer-capabilities';
import { customerCapabilityFailure, resolveServerCustomerCapability } from '@/lib/auth/customer-capabilities.server';
import { isSameOriginMutation } from '@/lib/checkout/guest-session';

const submitSchema = z.object({
  requestId: databaseUuidSchema,
  amountRm: z.string().trim().min(1).max(20),
  destinationId: databaseUuidSchema.optional(),
}).strict();

const vendorSuspended = () => apiFail('VENDOR_SUSPENDED', 'Withdrawals are paused while your shop is suspended.', 403);

function withdrawalError(message: string) {
  if (message.includes('vendor_suspended')) return vendorSuspended();
  if (message.includes('verification_requirements_required') || message.includes('phone_verification_required')) {
    return apiFail(
      'VERIFICATION_REQUIRED',
      'Verify your email and phone, complete your Profile, and get KYC approval before requesting a withdrawal',
      403,
    );
  }
  if (message.includes('kyc_required')) {
    return apiFail('KYC_REQUIRED', 'KYC approval is required before requesting a withdrawal', 403);
  }
  if (message.includes('payout_account_required')) {
    return apiFail('PAYOUT_ACCOUNT_REQUIRED', 'Complete Stripe payout account setup before requesting a withdrawal', 403);
  }
  if (message.includes('payout_destination_required')) {
    return apiFail('PAYOUT_DESTINATION_REQUIRED', 'Select a verified payout destination before requesting a withdrawal', 403);
  }
  if (message.includes('payout_provider_unsupported')) {
    return apiFail('PAYOUT_PROVIDER_UNSUPPORTED', 'This payout provider is not enabled yet', 422);
  }
  if (message.includes('payout_destination_cooldown')) {
    return apiFail('PAYOUT_DESTINATION_COOLDOWN', 'This payout destination is temporarily locked after a recent change', 409);
  }
  if (message.includes('payout_destination_identity_mismatch')) {
    return apiFail('PAYOUT_DESTINATION_IDENTITY_MISMATCH', 'This TNG destination is not bound to your verified account phone', 403);
  }
  if (message.includes('withdrawal_request_id_conflict')) {
    return apiFail('WITHDRAWAL_REQUEST_ID_CONFLICT', 'This withdrawal request identity is already in use', 409);
  }
  if (message.includes('below_min_withdrawal')) {
    return apiFail('MINIMUM_NOT_MET', 'The withdrawal amount is below the current minimum', 422);
  }
  if (message.includes('active_withdrawal_exists')) {
    return apiFail('ACTIVE_WITHDRAWAL_EXISTS', 'You already have a withdrawal under review or in progress', 409);
  }
  if (message.includes('insufficient_earnings')) {
    return apiFail('INSUFFICIENT_EARNINGS', 'Your available earnings are not sufficient for this withdrawal', 409);
  }
  return apiFail('WITHDRAWAL_SERVICE_UNAVAILABLE', 'Unable to submit the withdrawal request right now. Please check your withdrawal list before retrying.', 503);
}

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) {
    return apiFail('FORBIDDEN', 'Same-origin request required', 403);
  }
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return customerCapabilityFailure(
    CUSTOMER_CAPABILITY.WITHDRAWAL,
    resolveCustomerCapability(null, CUSTOMER_CAPABILITY.WITHDRAWAL),
    'Sign in before requesting a withdrawal',
  )!;

  const withdrawalDecision = await resolveServerCustomerCapability(
    user.id,
    CUSTOMER_CAPABILITY.WITHDRAWAL,
  );
  const withdrawalFailure = customerCapabilityFailure(
    CUSTOMER_CAPABILITY.WITHDRAWAL,
    withdrawalDecision,
    'KYC approval is required before requesting a withdrawal',
  );
  if (withdrawalFailure) return withdrawalFailure;

  const parsed = await parseBody(request, submitSchema);
  if (!parsed.ok) return parsed.response;
  const amountSen = toSen(parsed.data.amountRm);
  if (amountSen === null) {
    return apiFail('INVALID_AMOUNT', 'Enter a positive MYR amount with no more than two decimal places', 422);
  }
  const service = createServiceClient();

  // Before Stripe is asked or a payout destination is saved. A request made before the suspension
  // may still be repeated, and gets its stored answer.
  try {
    if (await ownsSuspendedVendor(service, user.id)) {
      const { data: earlier, error: earlierError } = await service.from('withdrawal_requests').select('id').eq('id', parsed.data.requestId).eq('user_id', user.id).maybeSingle();
      if (earlierError) throw new Error(earlierError.message);
      if (!earlier) return vendorSuspended();
    }
  } catch (error) {
    console.error('[wallet-withdrawal] suspension check failed:', error instanceof Error ? error.message : error);
    return apiFail('WITHDRAWAL_UNAVAILABLE', 'We could not check your shop. Please try again.', 503);
  }

  const { data: userRow, error: userLookupError } = await db
    .from('users')
    .select('stripe_connect_account_id')
    .eq('id', user.id)
    .maybeSingle();

  if (userLookupError) {
    console.error('[wallet-withdrawal] payout account lookup failed:', userLookupError.message);
    return apiFail('STRIPE_STATUS_UNAVAILABLE', 'We could not verify your payout account. Please try again.', 503);
  }

  const accountId = userRow?.stripe_connect_account_id as string | null | undefined;
  let destinationId = parsed.data.destinationId ?? null;
  let expectedTngPhone: string | null = null;
  let expectedProviderReference: string | null = null;
  if (destinationId) {
    const { data: destination, error: destinationError } = await service
      .from('payout_destinations')
      .select('id,dest_type,provider,provider_reference,verification_status,cooldown_until')
      .eq('id', destinationId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (destinationError) return apiFail('PAYOUT_DESTINATION_UNAVAILABLE', 'Unable to verify payout destination', 503);
    if (!destination || destination.verification_status !== 'verified') return apiFail('PAYOUT_DESTINATION_REQUIRED', 'Select a verified payout destination before requesting a withdrawal', 403);
    if (destination.cooldown_until && new Date(destination.cooldown_until).getTime() > Date.now()) return apiFail('PAYOUT_DESTINATION_COOLDOWN', 'This payout destination is temporarily locked after a recent change', 409);
    if (destination.dest_type === 'ewallet' && (!getPayoutDestinationCapabilities().e_wallet.enabled || destination.provider !== 'tng_direct_credit')) {
      return apiFail('PAYOUT_PROVIDER_UNSUPPORTED', 'TNG eWallet payouts are not configured yet', 422);
    }
    if (destination.dest_type === 'bank' && destination.provider !== 'stripe_connect') return apiFail('PAYOUT_PROVIDER_UNSUPPORTED', 'This payout provider is not enabled yet', 422);

    if (destination.dest_type === 'ewallet') {
      const identity = await resolveVerifiedTngIdentity(db, user.id);
      if (!identity.ok) return apiFail(identity.code, identity.message, identity.status);
      if (!tngDestinationMatchesIdentity(destination.provider_reference, identity.identity)) {
        return apiFail(
          'PAYOUT_DESTINATION_IDENTITY_MISMATCH',
          'This TNG destination is not bound to your verified account phone',
          403,
        );
      }
      expectedTngPhone = identity.identity.profilePhone;
      expectedProviderReference = identity.identity.providerReference;
    }

    if (destination.dest_type === 'bank') {
      if (!accountId || destination.provider_reference !== accountId) {
        return apiFail('PAYOUT_ACCOUNT_REQUIRED', 'Complete Stripe payout account setup before requesting a withdrawal', 403);
      }
      let connectStatus;
      try {
        connectStatus = await retrieveConnectAccountStatus(accountId);
      } catch (error) {
        const details = error as { message?: string; requestId?: string };
        console.error('[wallet-withdrawal] Stripe status retrieve failed:', { message: details.message ?? 'unknown', requestId: details.requestId ?? null });
        return apiFail('STRIPE_STATUS_UNAVAILABLE', 'We could not verify your payout account. Please try again.', 503);
      }
      const { error: syncError } = await service.rpc('update_connect_status', { p_connect_account_id: accountId, p_payouts_enabled: connectStatus.payoutsEnabled });
      if (syncError) return apiFail('STRIPE_STATUS_UNAVAILABLE', 'We could not verify your payout account. Please try again.', 503);
      if (!connectStatus.payoutsEnabled) return apiFail('PAYOUT_ACCOUNT_REQUIRED', 'Complete Stripe payout account setup before requesting a withdrawal', 403);
    }
  } else {
    if (!accountId) return apiFail('PAYOUT_ACCOUNT_REQUIRED', 'Complete Stripe payout account setup before requesting a withdrawal', 403);
    let connectStatus;
    try {
      connectStatus = await retrieveConnectAccountStatus(accountId);
    } catch (error) {
      const details = error as { message?: string; requestId?: string };
      console.error('[wallet-withdrawal] Stripe status retrieve failed:', { message: details.message ?? 'unknown', requestId: details.requestId ?? null });
      return apiFail('STRIPE_STATUS_UNAVAILABLE', 'We could not verify your payout account. Please try again.', 503);
    }
    const { error: syncError } = await service.rpc('update_connect_status', { p_connect_account_id: accountId, p_payouts_enabled: connectStatus.payoutsEnabled });
    if (syncError) return apiFail('STRIPE_STATUS_UNAVAILABLE', 'We could not verify your payout account. Please try again.', 503);
    if (!connectStatus.payoutsEnabled) return apiFail('PAYOUT_ACCOUNT_REQUIRED', 'Complete Stripe payout account setup before requesting a withdrawal', 403);
    const { data: existingDefault, error: defaultLookupError } = await service
      .from('payout_destinations')
      .select('id,provider,provider_reference')
      .eq('user_id', user.id)
      .eq('verification_status', 'verified')
      .eq('is_default', true)
      .maybeSingle();
    if (defaultLookupError) {
      console.error('[wallet-withdrawal] default destination lookup failed:', defaultLookupError.message);
      return apiFail('PAYOUT_DESTINATION_UNAVAILABLE', 'Unable to verify payout destination', 503);
    }
    const keepDefault = !existingDefault?.id
      || (existingDefault.provider === 'stripe_connect' && existingDefault.provider_reference === accountId);
    const { data: destination, error: destinationError } = await service.rpc(
      'save_verified_payout_destination',
      {
        p_user_id: user.id,
        p_dest_type: 'bank',
        p_provider: 'stripe_connect',
        p_provider_reference: accountId,
        p_label: 'Stripe Connect bank account',
        p_masked_ref: 'Bank account on file',
        p_is_default: keepDefault,
      },
    );
    if (destinationError || !destination) return apiFail('PAYOUT_DESTINATION_UNAVAILABLE', 'Unable to verify payout destination', 503);
    destinationId = destination.id;
  }

  const { data, error } = await service.rpc('submit_wallet_withdrawal_server', {
    p_user_id: user.id,
    p_request_id: parsed.data.requestId,
    p_amount_sen: amountSen,
    p_destination_id: destinationId,
    p_expected_tng_phone: expectedTngPhone,
    p_expected_provider_reference: expectedProviderReference,
  });
  if (error) return withdrawalError(error.message ?? 'withdrawal_failed');
  if (!data || typeof (data as { request_id?: unknown }).request_id !== 'string') {
    console.error('[wallet-withdrawal] submit RPC returned empty or malformed payload');
    return apiFail('WITHDRAWAL_FAILED', 'Unable to confirm the withdrawal request. Please check your wallet before retrying.', 503);
  }
  const result = data as { request_id: string; replayed?: boolean };
  if (result.replayed) {
    scheduleEmailDelivery();
    return apiOk(result, { status: 201 });
  }
  scheduleEmailDelivery();
  try {
    await notifyWithdrawalApprovers({
      withdrawalId: result.request_id,
      approvalCycle: 1,
    });
  } catch (notifyError) {
    console.error('[wallet-withdrawal] approver notification failed after commit:', {
      withdrawalId: result.request_id,
      message: notifyError instanceof Error ? notifyError.message : 'unknown',
    });
  }
  return apiOk(result, { status: 201 });
}
