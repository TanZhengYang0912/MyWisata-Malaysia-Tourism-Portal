-- Forward-only hardening for ToyyibPay indeterminate create lock and
-- mandatory request-bound wallet adjustment idempotency.

-- 1. Check terminal/expired checkout state before returning a cached BillCode,
--    and keep begin_toyyibpay_checkout indeterminate while a prior attempt is
--    still in 'creating' with no persisted BillCode, instead of allowing a
--    second live bill to be created after 30 seconds.
DO $migration$
DECLARE
  v_src TEXT := pg_get_functiondef('public.begin_toyyibpay_checkout(uuid)'::regprocedure);
  v_old TEXT := $old$
  IF v_payment.provider = 'toyyibpay'
     AND v_payment.provider_create_status = 'created'
     AND v_payment.provider_payment_id ~ '^[A-Za-z0-9]{8}$' THEN
    RETURN jsonb_build_object(
      'state', 'created',
      'checkout_session_id', v_session.id,
      'order_id', v_session.order_id,
      'user_id', v_session.user_id,
      'amount_sen', v_amount_sen,
      'currency', UPPER(v_session.currency),
      'provider_payment_id', v_payment.provider_payment_id
    );
  END IF;

  IF v_payment.provider = 'toyyibpay'
     AND v_payment.provider_create_status = 'creating'
     AND v_payment.provider_create_attempted_at IS NOT NULL
     AND v_payment.provider_create_attempted_at > NOW() - INTERVAL '30 seconds' THEN
    RETURN jsonb_build_object('state', 'indeterminate');
  END IF;
  IF v_session.status IN ('paid', 'failed', 'cancelled', 'expired') OR v_session.expires_at <= NOW() THEN
    RAISE EXCEPTION 'checkout_terminal_conflict';
  END IF;
$old$;
  v_new TEXT := $new$
  IF v_session.status IN ('paid', 'failed', 'cancelled', 'expired') OR v_session.expires_at <= NOW() THEN
    RAISE EXCEPTION 'checkout_terminal_conflict';
  END IF;

  IF v_payment.provider = 'toyyibpay'
     AND v_payment.provider_create_status = 'created'
     AND v_payment.provider_payment_id ~ '^[A-Za-z0-9]{8}$' THEN
    RETURN jsonb_build_object(
      'state', 'created',
      'checkout_session_id', v_session.id,
      'order_id', v_session.order_id,
      'user_id', v_session.user_id,
      'amount_sen', v_amount_sen,
      'currency', UPPER(v_session.currency),
      'provider_payment_id', v_payment.provider_payment_id
    );
  END IF;

  IF v_payment.provider = 'toyyibpay'
     AND v_payment.provider_create_status = 'creating' THEN
    RETURN jsonb_build_object('state', 'indeterminate');
  END IF;
$new$;
BEGIN
  v_src := replace(v_src, E'\r\n', E'\n');
  IF position(v_old IN v_src) = 0 THEN
    RAISE EXCEPTION 'begin_toyyibpay_checkout_source_drift';
  END IF;
  EXECUTE replace(v_src, v_old, v_new);
END;
$migration$;

REVOKE ALL ON FUNCTION public.begin_toyyibpay_checkout(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_toyyibpay_checkout(UUID) TO service_role;

-- 2. Bind wallet adjustments to a mandatory requestId and request payload fingerprint.
ALTER TABLE public.wallet_adjustments
  ADD COLUMN IF NOT EXISTS request_fingerprint TEXT;

DROP FUNCTION IF EXISTS public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text);
DROP FUNCTION IF EXISTS app_private.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text);

CREATE OR REPLACE FUNCTION app_private.apply_wallet_adjustment(
  p_user_id uuid,
  p_bucket text,
  p_direction text,
  p_amount_sen bigint,
  p_reason text,
  p_request_id uuid DEFAULT NULL::uuid,
  p_reason_category text DEFAULT 'other'::text,
  p_actor_id uuid DEFAULT NULL::uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID := COALESCE(p_actor_id, auth.uid());
  v_wallet public.wallets%ROWTYPE;
  v_existing RECORD;
  v_transaction_id UUID;
  v_before JSONB;
  v_after JSONB;
  v_type TEXT;
  v_reason TEXT := BTRIM(COALESCE(p_reason, ''));
  v_reason_category TEXT := COALESCE(NULLIF(BTRIM(p_reason_category), ''), 'other');
  v_fingerprint TEXT;
  v_matches_payload BOOLEAN;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF v_actor IS NULL
     OR NOT public.is_super_admin(v_actor)
     OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_actor AND status = 'active') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'wallet_adjustment_request_id_required';
  END IF;
  IF p_bucket NOT IN ('topup', 'earnings') OR p_direction NOT IN ('credit', 'debit') THEN
    RAISE EXCEPTION 'invalid_wallet_adjustment';
  END IF;
  IF p_amount_sen IS NULL OR p_amount_sen <= 0 THEN
    RAISE EXCEPTION 'invalid_wallet_adjustment_amount';
  END IF;
  IF char_length(v_reason) < 10 THEN
    RAISE EXCEPTION 'wallet_adjustment_reason_too_short';
  END IF;

  v_fingerprint := encode(
    extensions.digest(
      convert_to(
        jsonb_build_array(
          p_user_id::text,
          p_bucket,
          p_direction,
          p_amount_sen,
          v_reason,
          v_reason_category
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  PERFORM pg_advisory_xact_lock(hashtextextended('wallet_adj:' || v_actor::text || ':' || p_request_id::text, 0));
  SELECT wa.wallet_transaction_id,
         wa.user_id,
         wa.reason,
         wa.reason_category,
         wa.request_fingerprint,
         wt.bucket,
         wt.direction,
         wt.amount_sen
    INTO v_existing
    FROM public.wallet_adjustments AS wa
    LEFT JOIN public.wallet_transactions AS wt
      ON wt.id = wa.wallet_transaction_id
   WHERE wa.actor_id = v_actor
     AND wa.request_id = p_request_id;
  IF FOUND AND v_existing.wallet_transaction_id IS NOT NULL THEN
    v_matches_payload := CASE
      WHEN v_existing.request_fingerprint IS NOT NULL THEN
        v_existing.request_fingerprint = v_fingerprint
      ELSE
        v_existing.user_id = p_user_id
        AND v_existing.bucket = p_bucket
        AND v_existing.direction = p_direction
        AND v_existing.amount_sen = p_amount_sen
        AND BTRIM(COALESCE(v_existing.reason, '')) = v_reason
        AND COALESCE(NULLIF(BTRIM(v_existing.reason_category), ''), 'other') = v_reason_category
    END;
    IF NOT COALESCE(v_matches_payload, FALSE) THEN
      RAISE EXCEPTION 'wallet_adjustment_idempotency_conflict';
    END IF;
    SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id;
    RETURN jsonb_build_object(
      'transaction_id', v_existing.wallet_transaction_id,
      'topup_sen', COALESCE(v_wallet.topup_sen, 0)::text,
      'earnings_sen', COALESCE(v_wallet.earnings_sen, 0)::text,
      'deduplicated', true
    );
  END IF;

  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'wallet_not_found';
  END IF;
  v_before := jsonb_build_object('topup_sen', v_wallet.topup_sen, 'earnings_sen', v_wallet.earnings_sen);

  IF p_bucket = 'topup' THEN
    IF p_direction = 'debit' AND v_wallet.topup_sen < p_amount_sen THEN
      RAISE EXCEPTION 'insufficient_wallet_balance';
    END IF;
    UPDATE public.wallets
       SET topup_sen = topup_sen + CASE WHEN p_direction = 'credit' THEN p_amount_sen ELSE -p_amount_sen END,
           updated_at = NOW()
     WHERE id = v_wallet.id;
  ELSE
    IF p_direction = 'debit' AND v_wallet.earnings_sen < p_amount_sen THEN
      RAISE EXCEPTION 'insufficient_wallet_balance';
    END IF;
    UPDATE public.wallets
       SET earnings_sen = earnings_sen + CASE WHEN p_direction = 'credit' THEN p_amount_sen ELSE -p_amount_sen END,
           updated_at = NOW()
     WHERE id = v_wallet.id;
  END IF;

  v_type := CASE WHEN p_direction = 'credit' THEN 'adjustment_credit' ELSE 'adjustment_debit' END;
  INSERT INTO public.wallet_transactions
    (user_id, wallet_id, type, amount_sen, bucket, direction, note)
  VALUES
    (p_user_id, v_wallet.id, v_type, p_amount_sen, p_bucket, p_direction, v_reason)
  RETURNING id INTO v_transaction_id;

  INSERT INTO public.wallet_adjustments
    (user_id, wallet_transaction_id, actor_id, reason, reason_category, request_id, request_fingerprint)
  VALUES
    (p_user_id, v_transaction_id, v_actor, v_reason, v_reason_category, p_request_id, v_fingerprint);

  SELECT jsonb_build_object('topup_sen', topup_sen, 'earnings_sen', earnings_sen)
    INTO v_after
    FROM public.wallets
   WHERE id = v_wallet.id;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    v_actor,
    'wallet.adjusted',
    'wallet_transaction',
    v_transaction_id,
    v_before,
    v_after || jsonb_build_object('reason_category', v_reason_category),
    v_reason
  );

  INSERT INTO public.notifications(user_id, type, title, body, link)
  VALUES (
    p_user_id,
    'wallet_adjustment',
    'Wallet balance adjusted',
    'An administrator made a Wallet adjustment. Open your Wallet for the updated balance.',
    '/customer/wallet'
  );

  RETURN jsonb_build_object(
    'transaction_id', v_transaction_id,
    'topup_sen', v_after ->> 'topup_sen',
    'earnings_sen', v_after ->> 'earnings_sen'
  );
END;
$function$;

REVOKE ALL ON FUNCTION app_private.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.apply_wallet_adjustment(
  p_user_id uuid,
  p_bucket text,
  p_direction text,
  p_amount_sen bigint,
  p_reason text,
  p_request_id uuid DEFAULT NULL::uuid,
  p_reason_category text DEFAULT 'other'::text,
  p_actor_id uuid DEFAULT NULL::uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  RETURN app_private.apply_wallet_adjustment(
    p_user_id,
    p_bucket,
    p_direction,
    p_amount_sen,
    p_reason,
    p_request_id,
    p_reason_category,
    p_actor_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text, uuid) TO service_role;

-- 3. Require now() < campaign starts_at for auto_process on started event holds,
--    and guard refund review claims against cross-reviewer overwrite/release.
DO $migration$
DECLARE
  v_exc_src TEXT := pg_get_functiondef('app_private.record_event_payment_exception(uuid,uuid,text,text,text,bigint,text)'::regprocedure);
  v_exc_old TEXT := $old$CASE WHEN p_reason = 'checkout_eligibility_lost' THEN false WHEN p_reason = 'checkout_hold_expired' THEN (p_provider IN ('stripe','tng_ewallet_simulator','grabpay_simulator','bank_transfer_simulator')) ELSE coalesce(auto,false) END$old$;
  v_exc_new TEXT := $new$CASE WHEN p_reason = 'checkout_eligibility_lost' THEN false WHEN p_reason = 'checkout_hold_expired' AND EXISTS(SELECT 1 FROM public.order_items oi WHERE oi.order_id = s.order_id AND oi.event_location_id IS NOT NULL) THEN coalesce(auto,false) WHEN p_reason = 'checkout_hold_expired' THEN (p_provider IN ('stripe','tng_ewallet_simulator','grabpay_simulator','bank_transfer_simulator')) ELSE coalesce(auto,false) END$new$;
BEGIN
  v_exc_src := replace(v_exc_src, E'\r\n', E'\n');
  IF position(v_exc_old IN v_exc_src) = 0 THEN
    RAISE EXCEPTION 'record_event_payment_exception_source_drift';
  END IF;
  EXECUTE replace(v_exc_src, v_exc_old, v_exc_new);
END;
$migration$;

CREATE OR REPLACE FUNCTION public.claim_event_refund_review(
  p_refund uuid,
  p_actor uuid,
  p_version text,
  p_note text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.refunds%ROWTYPE;
  e jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role'
     OR p_actor IS NULL
     OR NOT public.has_staff_permission(p_actor, 'admin.refunds.manage') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  SELECT * INTO r FROM public.refunds WHERE id = p_refund FOR UPDATE;
  IF NOT FOUND OR r.status <> 'pending' THEN
    RAISE EXCEPTION 'refund_not_pending';
  END IF;
  IF r.review_claimed_at IS NOT NULL AND r.review_claimed_by IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'refund_review_claimed';
  END IF;
  PERFORM id FROM public.orders WHERE id = r.order_id FOR UPDATE;
  e := app_private.event_refund_evidence(r.id);
  IF jsonb_array_length(e->'items') = 0 THEN
    RETURN jsonb_build_object('event', false);
  END IF;
  IF p_version IS NULL OR p_version IS DISTINCT FROM e->>'version' THEN
    RAISE EXCEPTION 'refund_evidence_changed';
  END IF;
  IF EXISTS(SELECT 1 FROM public.order_items WHERE order_id = r.order_id AND fulfil_status = 'fulfilled')
     AND length(btrim(coalesce(p_note, ''))) < 5 THEN
    RAISE EXCEPTION 'collected_refund_note_required';
  END IF;
  UPDATE public.refunds
     SET review_evidence_version = p_version,
         review_claimed_at = now(),
         review_claimed_by = p_actor,
         review_note = nullif(btrim(p_note), ''),
         updated_at = now()
   WHERE id = r.id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data, note)
  VALUES (p_actor, 'event_refund.review_claimed', 'refund', r.id, jsonb_build_object('evidenceVersion', p_version), p_note);
  RETURN jsonb_build_object('event', true, 'version', p_version);
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_event_refund_review(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_event_refund_review(uuid, uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.release_event_refund_review_claim(p_refund uuid, p_actor uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role'
     OR p_actor IS NULL
     OR NOT public.has_staff_permission(p_actor, 'admin.refunds.manage') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  UPDATE public.refunds
     SET review_claimed_at = NULL,
         review_claimed_by = NULL,
         updated_at = now()
   WHERE id = p_refund
     AND status = 'pending'
     AND provider_refund_id IS NULL
     AND refund_scope IS DISTINCT FROM 'event_payment_compensation'
     AND (review_claimed_by IS NULL OR review_claimed_by = p_actor);
END;
$function$;

REVOKE ALL ON FUNCTION public.release_event_refund_review_claim(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_event_refund_review_claim(uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
