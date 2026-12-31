import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { getPayoutDestinationCapabilities, payoutDestinationDisplayLabel, type PayoutDestinationStatus, type PayoutDestinationType } from '@/lib/payouts/destinations';
import { resolveVerifiedTngIdentity, tngDestinationMatchesIdentity, type VerifiedTngIdentity } from '@/lib/payouts/tng-identity';
import { CUSTOMER_CAPABILITY, resolveCustomerCapability } from '@/lib/auth/customer-capabilities';
import { customerCapabilityFailure, resolveServerCustomerCapability } from '@/lib/auth/customer-capabilities.server';
import { isSameOriginMutation } from '@/lib/checkout/guest-session';
import { isRealStripeAccountId } from '@/lib/stripe/account-id';
import { apiFail, apiOk, databaseUuidSchema, parseBody } from '@/lib/validation/schemas';
import { z } from 'zod';

function mapDestination(row: {
  id: string;
  dest_type: 'bank' | 'ewallet';
  provider: string | null;
  label: string | null;
  masked_ref: string | null;
  verification_status: string | null;
  is_default: boolean | null;
  cooldown_until: string | null;
  provider_reference?: string | null;
}, statusOverride?: PayoutDestinationStatus) {
  const type: PayoutDestinationType = row.dest_type === 'ewallet' ? 'e_wallet' : 'bank_account';
  const status: PayoutDestinationStatus = statusOverride ?? (row.verification_status === 'verified'
    || row.verification_status === 'pending'
    || row.verification_status === 'disabled'
    || row.verification_status === 'failed'
    ? row.verification_status
    : 'pending');

  return {
    id: row.id,
    type,
    provider: row.provider ?? 'legacy',
    displayLabel: payoutDestinationDisplayLabel({
      destType: row.dest_type,
      label: row.label,
      maskedRef: row.masked_ref,
    }),
    status,
    isDefault: Boolean(row.is_default),
    cooldownUntil: row.cooldown_until,
  };
}

const destinationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('e_wallet'), isDefault: z.boolean().optional() }).strict(),
  z.object({ type: z.literal('bank_account'), label: z.string().trim().min(1).max(100).optional(), isDefault: z.boolean().optional() }).strict(),
]);

const defaultDestinationSchema = z.object({
  destinationId: databaseUuidSchema,
}).strict();

export async function GET() {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const { data, error } = await createServiceClient()
    .from('payout_destinations')
    .select('id,dest_type,provider,label,masked_ref,provider_reference,verification_status,is_default,cooldown_until')
    .eq('user_id', user.id)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[wallet-destinations] lookup failed:', error.message);
    return apiFail('PAYOUT_DESTINATION_UNAVAILABLE', 'Unable to load payout destinations', 503);
  }

  const capabilities = getPayoutDestinationCapabilities();
  let tngIdentity: VerifiedTngIdentity | null = null;
  if (capabilities.e_wallet.enabled) {
    const resolved = await resolveVerifiedTngIdentity(db, user.id);
    if (resolved.ok) {
      tngIdentity = resolved.identity;
    } else if (resolved.status >= 500) {
      console.warn('[wallet-destinations] TNG identity lookup unavailable:', resolved.code);
    }
  }
  const destinations = (data ?? [])
    .filter((row) => row.verification_status !== 'disabled')
    .map((row) => {
      const isTng = row.dest_type === 'ewallet' && row.provider === 'tng_direct_credit';
      const unavailable = isTng && (!tngIdentity || !tngDestinationMatchesIdentity(row.provider_reference, tngIdentity));
      return mapDestination(row, unavailable ? 'disabled' : undefined);
    });

  const res = apiOk({
    destinations,
    capabilities,
    tngIdentity: tngIdentity ? { maskedPhone: tngIdentity.maskedReference } : null,
  });
  res.headers.set('Cache-Control', 'private, no-store');
  return res;
}

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) {
    return apiFail('FORBIDDEN', 'Same-origin request required', 403);
  }
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const parsed = await parseBody(request, destinationSchema);
  if (!parsed.ok) return parsed.response;

  const withdrawalDecision = await resolveServerCustomerCapability(
    user.id,
    CUSTOMER_CAPABILITY.WITHDRAWAL,
  );
  const withdrawalFailure = customerCapabilityFailure(
    CUSTOMER_CAPABILITY.WITHDRAWAL,
    withdrawalDecision,
    'Complete KYC and verification requirements before saving a payout destination',
  );
  if (withdrawalFailure) return withdrawalFailure;

  const { type } = parsed.data;
  const service = createServiceClient();

  if (type === 'e_wallet') {
    const capabilities = getPayoutDestinationCapabilities();
    if (!capabilities.e_wallet.enabled) return apiFail('PAYOUT_PROVIDER_UNSUPPORTED', 'TNG eWallet payouts are not configured yet', 422);
    const identity = await resolveVerifiedTngIdentity(db, user.id);
    if (!identity.ok) return apiFail(identity.code, identity.message, identity.status);

    const { data, error } = await service.rpc('save_verified_payout_destination', {
      p_user_id: user.id,
      p_dest_type: 'ewallet',
      p_provider: 'tng_direct_credit',
      p_provider_reference: identity.identity.providerReference,
      p_label: 'TNG eWallet',
      p_masked_ref: identity.identity.maskedReference,
      p_is_default: parsed.data.isDefault ?? false,
    });
    if (error || !data) return apiFail('PAYOUT_DESTINATION_UNAVAILABLE', 'We could not save this payout destination. Your details were not added; please try again.', 503);
    return apiOk({ destination: mapDestination(data) }, { status: 201 });
  }

  const { data: profile, error: profileError } = await db
    .from('users')
    .select('stripe_connect_account_id,stripe_payouts_enabled')
    .eq('id', user.id)
    .maybeSingle();
  if (profileError) return apiFail('PAYOUT_DESTINATION_UNAVAILABLE', 'Unable to verify bank payout account', 503);
  if (!isRealStripeAccountId(profile?.stripe_connect_account_id)) {
    return apiFail('PAYOUT_ACCOUNT_REQUIRED', 'Complete Stripe bank payout setup before adding this destination', 403);
  }
  const accountId = profile.stripe_connect_account_id;
  let connectStatus;
  try {
    const { retrieveConnectAccountStatus } = await import('@/lib/stripe/connect-status');
    connectStatus = await retrieveConnectAccountStatus(accountId);
  } catch (error) {
    const details = error as { message?: string; requestId?: string };
    console.error('[wallet-destinations] Stripe Connect check failed:', {
      message: details?.message ?? 'unknown',
      requestId: details?.requestId ?? null,
    });
    return apiFail('STRIPE_STATUS_UNAVAILABLE', 'We could not verify your payout account. Please try again.', 503);
  }
  const { error: syncError } = await service.rpc('update_connect_status', {
    p_connect_account_id: accountId,
    p_payouts_enabled: connectStatus.payoutsEnabled,
  });
  if (syncError) {
    return apiFail('STRIPE_STATUS_UNAVAILABLE', 'We could not verify your payout account. Please try again.', 503);
  }
  if (!connectStatus.payoutsEnabled) {
    return apiFail('PAYOUT_ACCOUNT_REQUIRED', 'Complete Stripe bank payout setup before adding this destination', 403);
  }

  let shouldBeDefault = parsed.data.isDefault;
  if (shouldBeDefault === undefined) {
    const { data: existingDefault, error: defaultLookupError } = await service
      .from('payout_destinations')
      .select('id')
      .eq('user_id', user.id)
      .eq('verification_status', 'verified')
      .eq('is_default', true)
      .maybeSingle();
    if (defaultLookupError) {
      console.error('[wallet-destinations] default lookup failed:', defaultLookupError.message);
      return apiFail('PAYOUT_DESTINATION_UNAVAILABLE', 'Unable to verify existing default payout destination', 503);
    }
    shouldBeDefault = !existingDefault;
  }

  const { data, error } = await service.rpc('save_verified_payout_destination', {
    p_user_id: user.id,
    p_dest_type: 'bank',
    p_provider: 'stripe_connect',
    p_provider_reference: accountId,
    p_label: parsed.data.label ?? 'Stripe Connect bank account',
    p_masked_ref: 'Bank account on file',
    p_is_default: shouldBeDefault,
  });
  if (error || !data) return apiFail('PAYOUT_DESTINATION_UNAVAILABLE', 'We could not save this payout destination. Your details were not added; please try again.', 503);
  return apiOk({ destination: mapDestination(data) }, { status: 201 });
}

export async function PATCH(request: Request) {
  if (!isSameOriginMutation(request)) {
    return apiFail('FORBIDDEN', 'Same-origin request required', 403);
  }
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) {
    return customerCapabilityFailure(
      CUSTOMER_CAPABILITY.WITHDRAWAL,
      resolveCustomerCapability(null, CUSTOMER_CAPABILITY.WITHDRAWAL),
      'Sign in required',
    )!;
  }

  const withdrawalDecision = await resolveServerCustomerCapability(
    user.id,
    CUSTOMER_CAPABILITY.WITHDRAWAL,
  );
  const withdrawalFailure = customerCapabilityFailure(
    CUSTOMER_CAPABILITY.WITHDRAWAL,
    withdrawalDecision,
    'Complete KYC and verification requirements before updating payout destinations',
  );
  if (withdrawalFailure) return withdrawalFailure;

  const parsed = await parseBody(request, defaultDestinationSchema);
  if (!parsed.ok) return parsed.response;

  const { data, error } = await createServiceClient().rpc('set_default_payout_destination', {
    p_user_id: user.id,
    p_destination_id: parsed.data.destinationId,
  });
  if (error) {
    const msg = error.message ?? '';
    if (msg.includes('payout_destination_cooldown')) {
      return apiFail('PAYOUT_DESTINATION_COOLDOWN', 'This payout destination is temporarily locked after a recent change', 409);
    }
    if (msg.includes('payout_destination_required')) {
      return apiFail('PAYOUT_DESTINATION_REQUIRED', 'Select a verified payout destination', 404);
    }
    return apiFail('PAYOUT_DESTINATION_UNAVAILABLE', 'Unable to update default payout destination', 503);
  }
  if (!data) {
    return apiFail('PAYOUT_DESTINATION_UNAVAILABLE', 'Unable to update default payout destination', 503);
  }
  return apiOk({ destination: mapDestination(data) });
}

export async function DELETE(request: Request) {
  if (!isSameOriginMutation(request)) {
    return apiFail('FORBIDDEN', 'Same-origin request required', 403);
  }
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) {
    return customerCapabilityFailure(
      CUSTOMER_CAPABILITY.WITHDRAWAL,
      resolveCustomerCapability(null, CUSTOMER_CAPABILITY.WITHDRAWAL),
      'Sign in required',
    )!;
  }

  const withdrawalDecision = await resolveServerCustomerCapability(
    user.id,
    CUSTOMER_CAPABILITY.WITHDRAWAL,
  );
  const withdrawalFailure = customerCapabilityFailure(
    CUSTOMER_CAPABILITY.WITHDRAWAL,
    withdrawalDecision,
    'Complete KYC and verification requirements before removing payout destinations',
  );
  if (withdrawalFailure) return withdrawalFailure;

  const queryDestinationId = new URL(request.url).searchParams.get('destinationId');
  let rawDestinationId: unknown = queryDestinationId;
  if (!rawDestinationId) {
    const parsed = await parseBody(request, defaultDestinationSchema);
    if (!parsed.ok) return parsed.response;
    rawDestinationId = parsed.data.destinationId;
  }
  const idCheck = databaseUuidSchema.safeParse(rawDestinationId);
  if (!idCheck.success) {
    return apiFail('VALIDATION_FAILED', 'Invalid payout destination id', 422);
  }

  const { data, error } = await createServiceClient().rpc('remove_payout_destination', {
    p_user_id: user.id,
    p_destination_id: idCheck.data,
  });
  if (error) {
    const msg = error.message ?? '';
    if (msg.includes('active_withdrawal_exists')) {
      return apiFail('ACTIVE_WITHDRAWAL_EXISTS', 'You cannot remove a payout destination with an active withdrawal', 409);
    }
    if (msg.includes('payout_destination_not_found')) {
      return apiFail('NOT_FOUND', 'Payout destination not found', 404);
    }
    return apiFail('PAYOUT_DESTINATION_UNAVAILABLE', 'Unable to remove payout destination', 503);
  }
  return apiOk({ removed: true, id: idCheck.data, result: data ?? null });
}
