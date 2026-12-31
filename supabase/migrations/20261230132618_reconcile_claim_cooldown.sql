-- Enforce a 15-minute cooldown before manually reconciling an approved withdrawal
-- with an active payout execution claim so in-flight Stripe calls cannot race.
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
  IF v_request.status = 'approved'
     AND (v_request.payout_execution_claimed_at IS NULL OR v_request.payout_execution_claimed_at > now() - interval '15 minutes') THEN
    RAISE EXCEPTION 'reconcile_claim_too_recent';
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
  IF v_request.status = 'approved'
     AND (v_request.payout_execution_claimed_at IS NULL OR v_request.payout_execution_claimed_at > now() - interval '15 minutes') THEN
    RAISE EXCEPTION 'reconcile_claim_too_recent';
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

REVOKE ALL ON FUNCTION public.consume_reconcile_reversal_authorization(uuid, jsonb, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_reconcile_reversal_authorization(uuid, jsonb, uuid, uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.reconcile_stuck_withdrawal_payout(uuid, uuid, text, text, inet, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_stuck_withdrawal_payout(uuid, uuid, text, text, inet, text) TO service_role;
