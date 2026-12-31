-- Fix H2 (atomic reconcile proof consumption + provider event recording),
-- H3 (prevent holding already-transferred withdrawals and resuming them),
-- and H4 (block unlock once a Stripe transfer exists; use failed instead).
SET lock_timeout = '5s';

-- H3a: Never move an approved withdrawal to hold after a provider transfer/payout/event exists.
CREATE OR REPLACE FUNCTION public.start_withdrawal_payout_attempt(p_withdrawal_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_request public.withdrawal_requests%ROWTYPE;
  reason text;
  owner_id uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  SELECT user_id INTO owner_id FROM public.withdrawal_requests WHERE id = p_withdrawal_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'withdrawal_not_found';
  END IF;
  -- Match submission lock order: user, request, destination, then wallet.
  PERFORM 1 FROM public.users WHERE id = owner_id FOR UPDATE;
  SELECT * INTO v_request FROM public.withdrawal_requests WHERE id = p_withdrawal_id FOR UPDATE;
  IF v_request.status <> 'approved' THEN
    RAISE EXCEPTION 'withdrawal_not_approved';
  END IF;
  -- Claimed/ambiguous attempts must be reconciled, never relabelled or released.
  IF v_request.payout_execution_claim_token IS NOT NULL THEN
    RETURN jsonb_build_object('request_id', p_withdrawal_id, 'acquired', false, 'started_at', v_request.payout_attempt_started_at);
  END IF;
  -- Once any provider transfer/payout/event is recorded, never strand the row in hold;
  -- allow DB finalization or provider-side verification to proceed safely.
  IF v_request.stripe_transfer_id IS NULL
     AND v_request.stripe_payout_id IS NULL
     AND v_request.payout_provider_event_id IS NULL THEN
    reason := app_private.withdrawal_execution_failure(p_withdrawal_id);
    IF reason IS NOT NULL THEN
      UPDATE public.withdrawal_requests
         SET status = 'hold',
             customer_reason = CASE WHEN reason = 'vendor_suspended'
               THEN 'Withdrawals are paused while your shop is suspended.'
               ELSE 'Your withdrawal is paused for eligibility and destination review.' END,
             customer_reason_category = 'other',
             customer_visible_at = now(),
             updated_at = now()
       WHERE id = p_withdrawal_id;
      INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
      VALUES (
        NULL, 'withdrawal.eligibility_hold', 'withdrawal', p_withdrawal_id,
        jsonb_build_object('status', v_request.status, 'approval_cycle', v_request.approval_cycle),
        jsonb_build_object('status', 'hold', 'reason_code', reason, 'approval_cycle', v_request.approval_cycle),
        'Payout paused before provider request; reserved funds retained for manual review.'
      );
      IF reason = 'vendor_suspended' THEN
        INSERT INTO public.notifications(user_id, type, title, body, link, category, event_key, metadata)
        VALUES (
          owner_id, 'withdrawal_hold', 'Withdrawal on hold',
          'Withdrawals are paused while your shop is suspended.', '/customer/wallet', 'wallet',
          'withdrawal-suspension-hold:' || p_withdrawal_id::text || ':' || COALESCE(v_request.approval_cycle, 0)::text,
          jsonb_build_object('withdrawal_id', p_withdrawal_id)
        )
        ON CONFLICT (event_key) DO NOTHING;
      END IF;
      RETURN jsonb_build_object('request_id', p_withdrawal_id, 'acquired', false, 'requires_review', true, 'reason_code', reason, 'status', 'hold');
    END IF;
  END IF;

  UPDATE public.withdrawal_requests
     SET payout_attempt_started_at = COALESCE(payout_attempt_started_at, now()),
         payout_execution_claim_token = gen_random_uuid(),
         payout_execution_claimed_at = now()
   WHERE id = p_withdrawal_id
   RETURNING * INTO v_request;
  RETURN jsonb_build_object('request_id', p_withdrawal_id, 'acquired', true, 'started_at', v_request.payout_attempt_started_at);
END;
$function$;

-- H3b: Never resume a held withdrawal back to pending if any execution claim or provider ID exists.
CREATE OR REPLACE FUNCTION app_private.resume_wallet_withdrawal(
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
  v_old_cycle INTEGER;
  v_new_cycle INTEGER;
BEGIN
  IF v_actor IS NULL OR NOT public.has_staff_permission(v_actor, 'admin.withdrawal.approve') THEN RAISE EXCEPTION 'approver_required'; END IF;
  IF char_length(BTRIM(COALESCE(p_reason, ''))) < 10 OR char_length(BTRIM(p_reason)) > 500 THEN
    RAISE EXCEPTION 'withdrawal_reason_invalid';
  END IF;
  IF NULLIF(BTRIM(COALESCE(p_reason_category, '')), '') IS NULL THEN RAISE EXCEPTION 'reason_category_required'; END IF;
  SELECT * INTO v_request FROM public.withdrawal_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  IF v_request.user_id = v_actor THEN RAISE EXCEPTION 'self_dealing'; END IF;
  IF v_request.status <> 'hold' THEN RAISE EXCEPTION 'withdrawal_not_resumable'; END IF;
  IF v_request.payout_execution_claim_token IS NOT NULL
     OR v_request.stripe_transfer_id IS NOT NULL
     OR v_request.stripe_payout_id IS NOT NULL
     OR v_request.payout_provider_event_id IS NOT NULL THEN
    RAISE EXCEPTION 'withdrawal_not_resumable';
  END IF;
  v_old_cycle := COALESCE(v_request.approval_cycle, 1);
  v_new_cycle := v_old_cycle + 1;
  INSERT INTO public.withdrawal_approvals(request_id, approver_id, action, note, approval_cycle, reason_category)
  VALUES (p_id, v_actor, 'resume', p_reason, v_old_cycle, p_reason_category);
  UPDATE public.withdrawal_requests
     SET status = 'pending', approval_cycle = v_new_cycle,
         customer_reason = NULL, customer_reason_category = NULL, customer_visible_at = NULL, updated_at = NOW()
   WHERE id = p_id;
  UPDATE public.withdrawal_risk_assessments
     SET overridden_by = NULL,
         override_reason = NULL,
         overridden_at = NULL
   WHERE withdrawal_id = p_id;
  PERFORM app_private.assess_withdrawal_risk(p_id);
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note)
  VALUES (
    v_actor, 'withdrawal.resumed', 'withdrawal', p_id,
    jsonb_build_object('status', 'hold', 'approval_cycle', v_old_cycle),
    jsonb_build_object('status', 'pending', 'approval_cycle', v_new_cycle, 'reason_category', p_reason_category),
    p_ip, p_reason
  );
  INSERT INTO public.notifications(user_id, type, title, body, link, event_key, category, metadata)
  VALUES (
    v_request.user_id, 'withdrawal_resumed', 'Withdrawal review resumed',
    'Your withdrawal review has resumed. A fresh approval review is now in progress.',
    '/customer/wallet', 'withdrawal_resumed:' || p_id::text || ':' || v_new_cycle::text,
    'wallet', jsonb_build_object('withdrawal_id', p_id, 'approval_cycle', v_new_cycle)
  );
  RETURN jsonb_build_object('user_id', v_request.user_id, 'amount_rm', v_request.amount, 'status', 'pending', 'approval_cycle', v_new_cycle);
END;
$function$;

-- H4: Disallow unlocking a Stripe Connect withdrawal once stripe_transfer_id exists
-- because record_stripe_transfer cannot overwrite it; use outcome='failed' instead.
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
    IF v_provider = 'stripe_connect' AND v_request.stripe_transfer_id IS NOT NULL THEN RAISE EXCEPTION 'withdrawal_not_unlockable'; END IF;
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

-- H2a: Atomically verify & consume step-up proof, optionally write the verified
-- Stripe provider event, and execute reconcile_stuck_withdrawal_payout in ONE transaction.
CREATE OR REPLACE FUNCTION public.atomic_reconcile_withdrawal_payout(
  p_withdrawal_id uuid,
  p_payload jsonb,
  p_proof_id uuid,
  p_ip inet,
  p_actor_id uuid,
  p_session_id uuid,
  p_provider_event jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_binding jsonb;
  v_proof app_private.withdrawal_authorization_proofs%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF NOT app_private.staff_session_verified(p_actor_id, p_session_id) THEN
    RAISE EXCEPTION 'staff_verification_required';
  END IF;
  v_binding := app_private.staff_withdrawal_binding(p_actor_id, 'reconcile-payout', p_withdrawal_id, p_payload);
  SELECT * INTO v_proof
    FROM app_private.withdrawal_authorization_proofs
   WHERE id = p_proof_id
     AND user_id = p_actor_id
     AND session_id = p_session_id
     AND expires_at > now()
     AND consumed_at IS NULL
     AND method = 'password_totp'
   FOR UPDATE;
  IF NOT FOUND OR v_proof.binding IS DISTINCT FROM v_binding THEN
    RAISE EXCEPTION 'proof_required';
  END IF;
  UPDATE app_private.withdrawal_authorization_proofs SET consumed_at = now() WHERE id = v_proof.id;

  IF p_provider_event IS NOT NULL THEN
    PERFORM public.record_stripe_connect_payout_event(
      p_withdrawal_id,
      p_provider_event->>'event_id',
      p_provider_event->>'provider_payout_id',
      p_provider_event->>'status',
      NULLIF(p_provider_event->>'failure_code', ''),
      NULLIF(p_provider_event->>'failure_category', ''),
      COALESCE((p_provider_event->>'failure_retryable')::boolean, false),
      NULL,
      (p_provider_event->>'amount_sen')::bigint,
      COALESCE(p_provider_event->>'currency', 'MYR'),
      COALESCE((p_provider_event->>'provider_occurred_at')::timestamptz, now()),
      COALESCE(p_provider_event->>'verification_method', 'stripe_api_retrieve'),
      COALESCE(p_provider_event->>'ingestion_source', 'stripe_reconcile_api'),
      COALESCE((p_provider_event->>'transfer_reversed')::boolean, false)
    );
  END IF;

  RETURN public.reconcile_stuck_withdrawal_payout(
    p_withdrawal_id,
    p_actor_id,
    p_payload->>'outcome',
    p_payload->>'note',
    p_ip,
    COALESCE(p_payload->>'reasonCategory', 'other')
  );
END;
$function$;

-- H2b: Atomically verify & consume step-up proof and verify the locked withdrawal
-- is still reconcilable BEFORE executing an irreversible Stripe transfer reversal.
CREATE OR REPLACE FUNCTION public.consume_reconcile_reversal_authorization(
  p_withdrawal_id uuid,
  p_payload jsonb,
  p_proof_id uuid,
  p_actor_id uuid,
  p_session_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_binding jsonb;
  v_proof app_private.withdrawal_authorization_proofs%ROWTYPE;
  v_request public.withdrawal_requests%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF NOT public.is_super_admin(p_actor_id) THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  IF NOT app_private.staff_session_verified(p_actor_id, p_session_id) THEN
    RAISE EXCEPTION 'staff_verification_required';
  END IF;
  v_binding := app_private.staff_withdrawal_binding(p_actor_id, 'reconcile-payout', p_withdrawal_id, p_payload);
  SELECT * INTO v_proof
    FROM app_private.withdrawal_authorization_proofs
   WHERE id = p_proof_id
     AND user_id = p_actor_id
     AND session_id = p_session_id
     AND expires_at > now()
     AND consumed_at IS NULL
     AND method = 'password_totp'
   FOR UPDATE;
  IF NOT FOUND OR v_proof.binding IS DISTINCT FROM v_binding THEN
    RAISE EXCEPTION 'proof_required';
  END IF;
  SELECT * INTO v_request
    FROM public.withdrawal_requests
   WHERE id = p_withdrawal_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'withdrawal_not_found';
  END IF;
  IF v_request.user_id = p_actor_id THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  IF NOT (v_request.status = 'processing' OR (v_request.status = 'approved' AND v_request.payout_execution_claim_token IS NOT NULL)) THEN
    RAISE EXCEPTION 'withdrawal_not_reconcilable';
  END IF;
  UPDATE app_private.withdrawal_authorization_proofs SET consumed_at = now() WHERE id = v_proof.id;
  RETURN jsonb_build_object(
    'authorized', true,
    'status', v_request.status,
    'stripe_transfer_id', v_request.stripe_transfer_id,
    'stripe_payout_id', v_request.stripe_payout_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.start_withdrawal_payout_attempt(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_withdrawal_payout_attempt(uuid) TO service_role;

REVOKE ALL ON FUNCTION app_private.resume_wallet_withdrawal(uuid, text, inet, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.resume_wallet_withdrawal(uuid, text, inet, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.reconcile_stuck_withdrawal_payout(uuid, uuid, text, text, inet, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_stuck_withdrawal_payout(uuid, uuid, text, text, inet, text) TO service_role;

REVOKE ALL ON FUNCTION public.atomic_reconcile_withdrawal_payout(uuid, jsonb, uuid, inet, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_reconcile_withdrawal_payout(uuid, jsonb, uuid, inet, uuid, uuid, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.consume_reconcile_reversal_authorization(uuid, jsonb, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_reconcile_reversal_authorization(uuid, jsonb, uuid, uuid, uuid) TO service_role;
