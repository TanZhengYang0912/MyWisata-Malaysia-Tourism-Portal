-- Harden withdrawal reject/hold/reconcile/submit guards and restore
-- exhausted Connect recovery alerts without claiming manual-review items.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.reject_wallet_withdrawal_server(
  p_actor_id uuid,
  p_id uuid,
  p_reason text,
  p_ip inet,
  p_reason_category text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_request public.withdrawal_requests%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_amount_sen BIGINT;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  IF p_actor_id IS NULL OR NOT public.has_staff_permission(p_actor_id, 'admin.withdrawal.approve') THEN RAISE EXCEPTION 'approver_required'; END IF;
  IF char_length(BTRIM(COALESCE(p_reason, ''))) < 10 OR char_length(BTRIM(p_reason)) > 500 THEN
    RAISE EXCEPTION 'withdrawal_reason_invalid';
  END IF;
  IF NULLIF(BTRIM(COALESCE(p_reason_category, '')), '') IS NULL THEN
    RAISE EXCEPTION 'reason_category_required';
  END IF;

  SELECT * INTO v_request FROM public.withdrawal_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  IF v_request.user_id = p_actor_id THEN RAISE EXCEPTION 'self_dealing'; END IF;
  IF v_request.status NOT IN ('pending', 'pending_second_approval', 'approved', 'hold', 'overdue') THEN
    RAISE EXCEPTION 'withdrawal_not_rejectable';
  END IF;
  -- Never refund wallet earnings once any execution claim or provider payout/transfer exists.
  IF v_request.payout_execution_claim_token IS NOT NULL
     OR v_request.stripe_transfer_id IS NOT NULL
     OR v_request.stripe_payout_id IS NOT NULL
     OR v_request.payout_provider_event_id IS NOT NULL THEN
    RAISE EXCEPTION 'withdrawal_not_rejectable';
  END IF;

  v_amount_sen := ROUND(v_request.amount * 100)::BIGINT;
  SELECT * INTO v_wallet FROM public.wallets WHERE id = v_request.wallet_id FOR UPDATE;
  IF NOT FOUND OR v_wallet.reserved_earnings_sen < v_amount_sen THEN
    RAISE EXCEPTION 'withdrawal_reserve_missing';
  END IF;

  INSERT INTO public.withdrawal_approvals(request_id, approver_id, action, note, approval_cycle, reason_category)
  VALUES (p_id, p_actor_id, 'reject', p_reason, v_request.approval_cycle, p_reason_category);
  UPDATE public.wallets
     SET earnings_sen = earnings_sen + v_amount_sen,
         reserved_earnings_sen = reserved_earnings_sen - v_amount_sen,
         updated_at = NOW()
   WHERE id = v_wallet.id;
  INSERT INTO public.wallet_transactions(user_id, wallet_id, type, amount_sen, bucket, direction, withdrawal_id, note)
  VALUES (v_request.user_id, v_wallet.id, 'withdrawal_cancel', v_amount_sen, 'earnings', 'credit', p_id, p_reason);
  UPDATE public.withdrawal_requests
     SET status = 'rejected', customer_reason = p_reason,
         customer_reason_category = p_reason_category,
         customer_visible_at = NOW(), updated_at = NOW()
   WHERE id = p_id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note)
  VALUES (
    p_actor_id, 'withdrawal.rejected', 'withdrawal', p_id,
    jsonb_build_object('status', v_request.status, 'approval_cycle', v_request.approval_cycle),
    jsonb_build_object('status', 'rejected', 'approval_cycle', v_request.approval_cycle),
    p_ip, p_reason
  );
  INSERT INTO public.notifications(user_id, type, title, body, link, event_key, category, metadata)
  VALUES (
    v_request.user_id, 'withdrawal_rejected', 'Withdrawal request rejected', p_reason,
    '/customer/wallet', 'withdrawal_rejected:' || p_id::text || ':' || v_request.approval_cycle::text,
    'wallet', jsonb_build_object('withdrawal_id', p_id)
  );
  RETURN jsonb_build_object(
    'user_id', v_request.user_id,
    'amount_rm', v_request.amount,
    'status', 'rejected',
    'approval_cycle', v_request.approval_cycle
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.hold_wallet_withdrawal(
  p_id uuid,
  p_reason text,
  p_ip inet DEFAULT NULL::inet,
  p_reason_category text DEFAULT 'other'::text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID := auth.uid();
  v_request withdrawal_requests%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR NOT public.has_staff_permission(v_actor, 'admin.withdrawal.approve') THEN RAISE EXCEPTION 'approver_required'; END IF;
  IF char_length(BTRIM(COALESCE(p_reason, ''))) < 10 OR char_length(BTRIM(p_reason)) > 500 THEN
    RAISE EXCEPTION 'withdrawal_reason_invalid';
  END IF;
  IF NULLIF(BTRIM(COALESCE(p_reason_category, '')), '') IS NULL THEN RAISE EXCEPTION 'reason_category_required'; END IF;
  SELECT * INTO v_request FROM public.withdrawal_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  IF v_request.user_id = v_actor THEN RAISE EXCEPTION 'self_dealing'; END IF;
  IF v_request.status NOT IN ('pending', 'pending_second_approval', 'approved', 'overdue') THEN
    RAISE EXCEPTION 'withdrawal_not_holdable';
  END IF;
  -- Never move a request to hold (where resume/reject reset it) after payout execution started.
  IF v_request.payout_execution_claim_token IS NOT NULL
     OR v_request.stripe_transfer_id IS NOT NULL
     OR v_request.stripe_payout_id IS NOT NULL
     OR v_request.payout_provider_event_id IS NOT NULL THEN
    RAISE EXCEPTION 'withdrawal_not_holdable';
  END IF;
  INSERT INTO public.withdrawal_approvals(request_id, approver_id, action, note, approval_cycle, reason_category)
  VALUES (p_id, v_actor, 'hold', p_reason, v_request.approval_cycle, p_reason_category);
  UPDATE public.withdrawal_requests
     SET status = 'hold', customer_reason = p_reason, customer_reason_category = p_reason_category,
         customer_visible_at = NOW(), updated_at = NOW()
   WHERE id = p_id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note)
  VALUES (v_actor, 'withdrawal.held', 'withdrawal', p_id,
          jsonb_build_object('status', v_request.status, 'approval_cycle', v_request.approval_cycle),
          jsonb_build_object('status', 'hold', 'approval_cycle', v_request.approval_cycle, 'reason_category', p_reason_category),
          p_ip, p_reason);
  INSERT INTO public.notifications(user_id, type, title, body, link, event_key, category, metadata)
  VALUES (v_request.user_id, 'withdrawal_hold', 'Withdrawal needs additional review',
          'Your withdrawal is on hold. Please provide the requested information through Support.',
          '/customer/support?withdrawal=' || p_id::text,
          'withdrawal_hold:' || p_id::text || ':' || v_request.approval_cycle::text,
          'wallet', jsonb_build_object('withdrawal_id', p_id, 'approval_cycle', v_request.approval_cycle));
  RETURN jsonb_build_object('user_id', v_request.user_id, 'amount_rm', v_request.amount, 'status', 'hold', 'approval_cycle', v_request.approval_cycle);
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_connect_payout_reconciliation(
  p_limit integer DEFAULT 10,
  p_lease_seconds integer DEFAULT 300
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 10), 1), 25);
  v_lease integer := LEAST(GREATEST(COALESCE(p_lease_seconds, 300), 30), 1800);
  v_now timestamptz := now();
  v_withdrawals jsonb;
  v_recovery_events jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  -- Notify active Super Admins once when an automatic unmatched recovery item exhausts 20 attempts.
  INSERT INTO public.notifications(user_id, type, title, body, link, category, event_key, metadata)
  SELECT admin.id,
         'connect_payout_recovery',
         'A Stripe payout needs a manual check',
         CASE WHEN stuck.withdrawal_id IS NOT NULL
           THEN 'Withdrawal ' || stuck.withdrawal_id::text
           ELSE 'Stripe payout ' || COALESCE(stuck.provider_payout_id, stuck.provider_event_id) END
           || ': Automatic matching stopped after 20 tries. Look it up in Stripe.',
         '/admin/withdrawals' || COALESCE('/' || stuck.withdrawal_id::text, ''),
         'wallet',
         'connect-recovery-exhausted:' || stuck.id::text || ':' || admin.id::text,
         jsonb_build_object('queue_id', stuck.id, 'withdrawal_id', stuck.withdrawal_id, 'kind', 'recovery_exhausted')
    FROM (
      SELECT q.id, q.provider_payout_id, q.provider_event_id,
             COALESCE(q.withdrawal_id, hinted.id) AS withdrawal_id
        FROM app_private.connect_payout_recovery_queue q
        LEFT JOIN public.withdrawal_requests hinted ON hinted.id::text = lower(q.details->>'metadataWithdrawalId')
       WHERE q.kind = 'unmatched_payout_event'
         AND q.resolved_at IS NULL
         AND q.attempts >= 20
         AND (q.lease_until IS NULL OR q.lease_until <= v_now)
    ) stuck
    CROSS JOIN (SELECT id FROM public.users WHERE status = 'active' AND public.is_super_admin(id)) admin
  ON CONFLICT (event_key) DO NOTHING;

  WITH candidates AS (
    SELECT wr.id
      FROM public.withdrawal_requests wr
     WHERE wr.status = 'processing'
       AND COALESCE(wr.payout_provider, 'stripe_connect') = 'stripe_connect'
       AND wr.stripe_payout_id IS NOT NULL
       AND wr.updated_at <= v_now - interval '5 minutes'
       AND (wr.payout_execution_claimed_at IS NULL OR wr.payout_execution_claimed_at <= v_now - make_interval(secs => v_lease))
     ORDER BY wr.updated_at ASC
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.withdrawal_requests wr
       SET payout_execution_claimed_at = v_now
      FROM candidates
     WHERE wr.id = candidates.id
    RETURNING wr.id, wr.user_id, wr.amount, wr.stripe_transfer_id, wr.stripe_payout_id, wr.destination_provider_reference
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'userId', user_id,
    'amountSen', ROUND(amount * 100)::bigint,
    'stripeTransferId', stripe_transfer_id,
    'stripePayoutId', stripe_payout_id,
    'stripeAccountId', destination_provider_reference
  )), '[]'::jsonb)
    INTO v_withdrawals
    FROM claimed;

  -- Claim only automatic matching items; paid_transfer_reversed is strictly manual review.
  WITH queue_candidates AS (
    SELECT q.id
      FROM app_private.connect_payout_recovery_queue q
     WHERE q.kind = 'unmatched_payout_event'
       AND q.resolved_at IS NULL
       AND q.attempts < 20
       AND q.next_retry_at <= v_now
       AND (q.lease_until IS NULL OR q.lease_until <= v_now)
     ORDER BY q.next_retry_at ASC, q.created_at ASC
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  ), queue_claimed AS (
    UPDATE app_private.connect_payout_recovery_queue q
       SET lease_until = v_now + make_interval(secs => v_lease),
           attempts = q.attempts + 1,
           next_retry_at = v_now + interval '10 minutes',
           updated_at = v_now
      FROM queue_candidates
     WHERE q.id = queue_candidates.id
    RETURNING q.id, q.provider_event_id, q.provider_payout_id, q.stripe_transfer_id, q.stripe_account_id, q.withdrawal_id, q.amount_sen, q.currency, q.details
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'providerEventId', provider_event_id,
    'providerPayoutId', provider_payout_id,
    'stripeTransferId', stripe_transfer_id,
    'stripeAccountId', stripe_account_id,
    'withdrawalId', withdrawal_id,
    'amountSen', amount_sen,
    'currency', currency,
    'details', details
  )), '[]'::jsonb)
    INTO v_recovery_events
    FROM queue_claimed;

  RETURN jsonb_build_object(
    'withdrawals', v_withdrawals,
    'recoveryEvents', v_recovery_events
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.reconcile_stuck_withdrawal_payout(
  p_withdrawal_id uuid,
  p_actor_id uuid,
  p_outcome text,
  p_note text,
  p_ip inet DEFAULT NULL::inet,
  p_reason_category text DEFAULT 'other'::text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_request public.withdrawal_requests%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_amount_sen bigint;
  v_note text;
  v_provider text;
  v_has_verified_paid boolean := false;
  v_has_verified_failed boolean := false;
  v_has_transfer_reversal boolean := false;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  IF p_actor_id IS NULL OR NOT public.is_super_admin(p_actor_id) THEN RAISE EXCEPTION 'super_admin_required'; END IF;
  IF p_outcome NOT IN ('unlock', 'paid', 'failed') THEN RAISE EXCEPTION 'invalid_reconciliation_outcome'; END IF;
  v_note := BTRIM(COALESCE(p_note, ''));
  IF char_length(v_note) < 10 OR char_length(v_note) > 500 THEN RAISE EXCEPTION 'withdrawal_reason_invalid'; END IF;
  SELECT * INTO v_request FROM public.withdrawal_requests WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  IF v_request.user_id = p_actor_id THEN RAISE EXCEPTION 'self_dealing'; END IF;
  IF NOT (v_request.status = 'processing' OR (v_request.status = 'approved' AND v_request.payout_execution_claim_token IS NOT NULL)) THEN
    RAISE EXCEPTION 'withdrawal_not_reconcilable';
  END IF;
  v_amount_sen := ROUND(v_request.amount * 100)::bigint;
  v_provider := COALESCE(v_request.payout_provider, 'stripe_connect');
  SELECT
    EXISTS (SELECT 1 FROM public.payout_provider_events e WHERE e.withdrawal_id = p_withdrawal_id AND e.provider = v_provider AND e.status = 'paid' AND e.amount_sen = v_amount_sen AND e.verification_method IN ('stripe_signature', 'stripe_api_retrieve', 'hmac_sha256')),
    EXISTS (SELECT 1 FROM public.payout_provider_events e WHERE e.withdrawal_id = p_withdrawal_id AND e.provider = v_provider AND e.status = 'failed' AND e.amount_sen = v_amount_sen AND e.verification_method IN ('stripe_signature', 'stripe_api_retrieve', 'hmac_sha256') AND (v_provider <> 'stripe_connect' OR v_request.stripe_transfer_id IS NULL OR e.transfer_reversed = true)),
    EXISTS (SELECT 1 FROM public.payout_provider_events e WHERE e.withdrawal_id = p_withdrawal_id AND e.provider = 'stripe_connect' AND e.verification_method IN ('stripe_signature', 'stripe_api_retrieve') AND e.transfer_reversed = true)
    INTO v_has_verified_paid, v_has_verified_failed, v_has_transfer_reversal;
  IF v_provider = 'tng_direct_credit'
     AND (v_request.payout_failure_code = 'TNG_PAYOUT_RESULT_UNKNOWN' OR v_request.payout_execution_claim_token IS NOT NULL)
     AND (p_outcome = 'unlock' OR (p_outcome = 'paid' AND (NOT v_has_verified_paid OR v_request.payout_provider_event_id IS NULL)) OR (p_outcome = 'failed' AND NOT v_has_verified_failed)) THEN
    RAISE EXCEPTION 'provider_finality_required';
  END IF;
  IF p_outcome = 'unlock' THEN
    IF v_request.status <> 'approved' OR v_request.stripe_payout_id IS NOT NULL THEN RAISE EXCEPTION 'withdrawal_not_unlockable'; END IF;
    IF v_provider = 'stripe_connect' AND v_request.stripe_transfer_id IS NOT NULL AND NOT v_has_transfer_reversal THEN RAISE EXCEPTION 'withdrawal_not_unlockable'; END IF;
    IF v_provider = 'tng_direct_credit' AND (v_request.payout_provider_event_id IS NOT NULL OR v_has_verified_paid) THEN RAISE EXCEPTION 'withdrawal_not_unlockable'; END IF;
    UPDATE public.withdrawal_requests SET payout_execution_claim_token = NULL, payout_execution_claimed_at = NULL, payout_failure_code = 'reconciled_unlocked', payout_failure_message = 'Reconciliation cleared execution lock for supervised retry.', payout_failure_category = 'reconciled', payout_failure_at = NOW(), payout_failure_retryable = true, updated_at = NOW() WHERE id = p_withdrawal_id;
    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note) VALUES (p_actor_id, 'withdrawal.reconcile_unlock', 'withdrawal', p_withdrawal_id, jsonb_build_object('status', v_request.status, 'claim_token', v_request.payout_execution_claim_token), jsonb_build_object('status', 'approved', 'reasonCategory', p_reason_category), p_ip, v_note);
    RETURN jsonb_build_object('request_id', p_withdrawal_id, 'status', 'approved', 'outcome', 'unlock', 'user_id', v_request.user_id, 'amount_rm', v_request.amount);
  END IF;
  SELECT * INTO v_wallet FROM public.wallets WHERE id = v_request.wallet_id FOR UPDATE;
  IF NOT FOUND OR v_wallet.reserved_earnings_sen < v_amount_sen THEN RAISE EXCEPTION 'withdrawal_reserve_missing'; END IF;
  IF p_outcome = 'paid' THEN
    IF NOT v_has_verified_paid THEN RAISE EXCEPTION 'provider_finality_required'; END IF;
    IF v_provider = 'stripe_connect' AND v_has_transfer_reversal THEN RAISE EXCEPTION 'provider_finality_required'; END IF;
    IF (v_provider = 'stripe_connect' AND (v_request.stripe_transfer_id IS NULL OR v_request.stripe_payout_id IS NULL)) OR (v_provider = 'tng_direct_credit' AND v_request.payout_provider_event_id IS NULL) THEN RAISE EXCEPTION 'provider_finality_required'; END IF;
    UPDATE public.wallets SET reserved_earnings_sen = reserved_earnings_sen - v_amount_sen, withdrawn_earnings_sen = withdrawn_earnings_sen + v_amount_sen, updated_at = NOW() WHERE id = v_wallet.id;
    INSERT INTO public.wallet_transactions(user_id, wallet_id, type, amount_sen, bucket, direction, withdrawal_id, idempotency_key, note) VALUES (v_request.user_id, v_wallet.id, 'withdrawal_complete', v_amount_sen, 'earnings', 'debit', p_withdrawal_id, 'withdrawal_complete:' || p_withdrawal_id, 'Reconciled payout as paid') ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    UPDATE public.withdrawal_requests SET status = 'paid', payout_execution_claim_token = NULL, payout_execution_claimed_at = NULL, payout_failure_code = NULL, payout_failure_message = NULL, payout_failure_category = NULL, payout_failure_at = NOW(), payout_failure_retryable = NULL, updated_at = NOW() WHERE id = p_withdrawal_id;
    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note) VALUES (p_actor_id, 'withdrawal.reconcile_paid', 'withdrawal', p_withdrawal_id, jsonb_build_object('status', v_request.status), jsonb_build_object('status', 'paid', 'amount_sen', v_amount_sen, 'reasonCategory', p_reason_category), p_ip, v_note);
    INSERT INTO public.notifications(user_id, type, title, body, link) VALUES (v_request.user_id, 'withdrawal_paid', 'Payout sent to your account', 'Your withdrawal payout has been reconciled as completed.', '/customer/wallet');
    RETURN jsonb_build_object('request_id', p_withdrawal_id, 'status', 'paid', 'outcome', 'paid', 'user_id', v_request.user_id, 'amount_rm', v_request.amount);
  END IF;
  IF NOT ((v_request.stripe_transfer_id IS NULL AND v_request.stripe_payout_id IS NULL AND v_request.payout_provider_event_id IS NULL) OR v_has_verified_failed) THEN RAISE EXCEPTION 'provider_finality_required'; END IF;
  UPDATE public.wallets SET earnings_sen = earnings_sen + v_amount_sen, reserved_earnings_sen = reserved_earnings_sen - v_amount_sen, updated_at = NOW() WHERE id = v_wallet.id;
  INSERT INTO public.wallet_transactions(user_id, wallet_id, type, amount_sen, bucket, direction, withdrawal_id, idempotency_key, note) VALUES (v_request.user_id, v_wallet.id, 'withdrawal_cancel', v_amount_sen, 'earnings', 'credit', p_withdrawal_id, 'withdrawal_cancel:' || p_withdrawal_id, 'Reconciled payout as failed — earnings returned') ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
  UPDATE public.withdrawal_requests SET status = 'failed', payout_execution_claim_token = NULL, payout_execution_claimed_at = NULL, payout_failure_code = 'reconciled_failed', payout_failure_message = 'Payout reconciled as failed; funds returned to available earnings.', payout_failure_category = 'reconciled', payout_failure_at = NOW(), payout_failure_retryable = false, updated_at = NOW() WHERE id = p_withdrawal_id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note) VALUES (p_actor_id, 'withdrawal.reconcile_failed', 'withdrawal', p_withdrawal_id, jsonb_build_object('status', v_request.status), jsonb_build_object('status', 'failed', 'amount_sen', v_amount_sen, 'reasonCategory', p_reason_category), p_ip, v_note);
  INSERT INTO public.notifications(user_id, type, title, body, link) VALUES (v_request.user_id, 'withdrawal_failed', 'Withdrawal payout failed', 'Your withdrawal payout could not complete and funds were returned to your earnings balance.', '/customer/wallet');
  RETURN jsonb_build_object('request_id', p_withdrawal_id, 'status', 'failed', 'outcome', 'failed', 'user_id', v_request.user_id, 'amount_rm', v_request.amount);
END;
$function$;

CREATE OR REPLACE FUNCTION public.submit_wallet_withdrawal_server(
  p_user_id uuid,
  p_request_id uuid,
  p_amount_sen bigint,
  p_destination_id uuid,
  p_expected_tng_phone text,
  p_expected_provider_reference text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user RECORD;
  v_wallet public.wallets%ROWTYPE;
  v_destination public.payout_destinations%ROWTYPE;
  v_existing public.withdrawal_requests%ROWTYPE;
  v_min_amount_sen BIGINT;
  v_dual_threshold_sen BIGINT;
  v_dual BOOLEAN;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'user_id_required'; END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'request_id_required'; END IF;
  IF p_destination_id IS NULL THEN RAISE EXCEPTION 'payout_destination_required'; END IF;
  IF p_amount_sen IS NULL OR p_amount_sen <= 0 THEN RAISE EXCEPTION 'amount_must_be_positive'; END IF;

  SELECT email_verified_at, phone_verified_at, profile_completed_at, status, kyc_status, stripe_connect_account_id,
         stripe_payouts_enabled, phone, phone_verified_at
    INTO v_user
    FROM public.users
   WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found'; END IF;
  IF v_user.email_verified_at IS NULL OR v_user.phone_verified_at IS NULL OR v_user.profile_completed_at IS NULL OR NOT public.profile_completion_eligible(p_user_id) OR COALESCE(v_user.status, 'suspended') <> 'active' OR v_user.kyc_status <> 'approved' THEN RAISE EXCEPTION 'kyc_required'; END IF;

  SELECT * INTO v_existing
    FROM public.withdrawal_requests
   WHERE id = p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_existing.user_id <> p_user_id
       OR ROUND(v_existing.amount * 100)::BIGINT <> p_amount_sen
       OR v_existing.destination_id IS DISTINCT FROM p_destination_id THEN
      RAISE EXCEPTION 'withdrawal_request_id_conflict';
    END IF;
    RETURN jsonb_build_object(
      'request_id', v_existing.id,
      'requires_dual_approval', v_existing.requires_dual_approval,
      'status', v_existing.status,
      'replayed', true
    );
  END IF;
  IF EXISTS (SELECT 1 FROM public.vendors WHERE owner_id = p_user_id AND status = 'suspended') THEN
    RAISE EXCEPTION 'vendor_suspended';
  END IF;

  SELECT * INTO v_destination
    FROM public.payout_destinations
   WHERE id = p_destination_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_destination.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'payout_destination_required';
  END IF;
  IF v_destination.cooldown_until IS NOT NULL AND v_destination.cooldown_until > NOW() THEN
    RAISE EXCEPTION 'payout_destination_cooldown';
  END IF;

  IF v_destination.dest_type = 'ewallet' THEN
    IF v_destination.provider <> 'tng_direct_credit' THEN RAISE EXCEPTION 'payout_provider_unsupported'; END IF;
    IF v_user.phone_verified_at IS NULL
       OR NULLIF(BTRIM(COALESCE(p_expected_tng_phone, '')), '') IS NULL
       OR v_user.phone IS DISTINCT FROM p_expected_tng_phone
       OR NULLIF(BTRIM(COALESCE(p_expected_provider_reference, '')), '') IS NULL
       OR v_destination.provider_reference IS DISTINCT FROM p_expected_provider_reference THEN
      RAISE EXCEPTION 'payout_destination_identity_mismatch';
    END IF;
  ELSIF v_destination.dest_type = 'bank' THEN
    IF v_destination.provider <> 'stripe_connect'
       OR v_user.stripe_connect_account_id IS NULL
       OR v_destination.provider_reference IS DISTINCT FROM v_user.stripe_connect_account_id
       OR NOT COALESCE(v_user.stripe_payouts_enabled, FALSE) THEN
      RAISE EXCEPTION 'payout_account_required';
    END IF;
    IF p_expected_tng_phone IS NOT NULL OR p_expected_provider_reference IS NOT NULL THEN
      RAISE EXCEPTION 'payout_destination_identity_mismatch';
    END IF;
  ELSE
    RAISE EXCEPTION 'payout_provider_unsupported';
  END IF;

  SELECT COALESCE(value::BIGINT, 5000) INTO v_min_amount_sen
    FROM public.platform_settings WHERE key = 'withdrawal.min_amount_sen';
  IF p_amount_sen < COALESCE(v_min_amount_sen, 5000) THEN RAISE EXCEPTION 'below_min_withdrawal'; END IF;
  SELECT COALESCE(value::BIGINT, 50000) INTO v_dual_threshold_sen
    FROM public.platform_settings WHERE key = 'withdrawal.dual_approval_threshold_sen';
  v_dual := p_amount_sen >= COALESCE(v_dual_threshold_sen, 50000);

  IF EXISTS (
    SELECT 1 FROM public.withdrawal_requests wr
     WHERE wr.user_id = p_user_id
       AND wr.status IN ('pending', 'pending_second_approval', 'approved', 'processing', 'hold', 'overdue')
     FOR UPDATE
  ) THEN RAISE EXCEPTION 'active_withdrawal_exists'; END IF;

  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
  IF v_wallet.earnings_sen < p_amount_sen THEN RAISE EXCEPTION 'insufficient_earnings'; END IF;

  INSERT INTO public.withdrawal_requests
    (id, user_id, wallet_id, destination_id, amount, destination_label, status, requires_dual_approval)
  VALUES (
    p_request_id, p_user_id, v_wallet.id, v_destination.id, p_amount_sen::NUMERIC / 100,
    CASE WHEN v_destination.dest_type = 'ewallet'
      THEN CONCAT('TNG eWallet ', COALESCE(v_destination.masked_ref, ''))
      ELSE COALESCE(v_destination.label, 'Verified payout destination') END,
    'pending', v_dual
  );

  PERFORM app_private.assess_withdrawal_risk(p_request_id);

  UPDATE public.wallets
     SET earnings_sen = earnings_sen - p_amount_sen,
         reserved_earnings_sen = reserved_earnings_sen + p_amount_sen,
         updated_at = NOW()
   WHERE id = v_wallet.id;

  INSERT INTO public.wallet_transactions(user_id, wallet_id, type, amount_sen, bucket, direction, withdrawal_id, note)
  VALUES (p_user_id, v_wallet.id, 'withdrawal_reserve', p_amount_sen, 'earnings', 'debit', p_request_id,
    'Withdrawal reserved — pending review');
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    p_user_id, 'withdrawal.submitted', 'withdrawal', p_request_id,
    jsonb_build_object('earnings_sen', v_wallet.earnings_sen, 'reserved_earnings_sen', v_wallet.reserved_earnings_sen),
    jsonb_build_object('earnings_sen', v_wallet.earnings_sen - p_amount_sen,
      'reserved_earnings_sen', v_wallet.reserved_earnings_sen + p_amount_sen),
    'Customer submitted withdrawal request'
  );
  INSERT INTO public.notifications(user_id, type, title, body, link)
  VALUES (p_user_id, 'withdrawal_submitted', 'Withdrawal request submitted',
    'Your withdrawal is pending review. You will receive an update when its status changes.', '/customer/wallet');

  RETURN jsonb_build_object(
    'request_id', p_request_id,
    'requires_dual_approval', v_dual,
    'status', 'pending',
    'replayed', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.reject_wallet_withdrawal_server(uuid, uuid, text, inet, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_wallet_withdrawal_server(uuid, uuid, text, inet, text) TO service_role;

REVOKE ALL ON FUNCTION app_private.hold_wallet_withdrawal(uuid, text, inet, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.hold_wallet_withdrawal(uuid, text, inet, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.claim_connect_payout_reconciliation(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_connect_payout_reconciliation(integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.reconcile_stuck_withdrawal_payout(uuid, uuid, text, text, inet, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_stuck_withdrawal_payout(uuid, uuid, text, text, inet, text) TO service_role;

REVOKE ALL ON FUNCTION public.submit_wallet_withdrawal_server(uuid, uuid, bigint, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_wallet_withdrawal_server(uuid, uuid, bigint, uuid, text, text) TO service_role;
