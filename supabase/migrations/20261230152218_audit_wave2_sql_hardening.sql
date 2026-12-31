-- 1. Add atomic lease column for queued automatic event refunds (prevents overlapping cron sweeps).
ALTER TABLE public.refunds
  ADD COLUMN IF NOT EXISTS auto_process_lease_until timestamptz;

CREATE OR REPLACE FUNCTION public.claim_queued_event_refunds(
  p_limit integer DEFAULT 25,
  p_lease_seconds integer DEFAULT 180
)
RETURNS TABLE(id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_lease integer := LEAST(GREATEST(COALESCE(p_lease_seconds, 180), 30), 1800);
  v_now timestamptz := now();
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT r.id
      FROM public.refunds r
     WHERE r.status = 'pending'
       AND r.auto_process = TRUE
       AND (r.auto_process_lease_until IS NULL OR r.auto_process_lease_until <= v_now)
     ORDER BY r.created_at ASC, r.id ASC
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.refunds r
     SET auto_process_lease_until = v_now + make_interval(secs => v_lease),
         updated_at = v_now
    FROM candidates c
   WHERE r.id = c.id
  RETURNING r.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_queued_event_refunds(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_queued_event_refunds(integer, integer) TO service_role;

-- 2. Harden clear_matured_recommendation_rewards:
--    - Use IS DISTINCT FROM 'approved' so kyc_status IS NULL never bypasses KYC.
--    - Skip mismatched balance rows instead of rolling back the whole batch.
--    - Record order_id on wallet_transactions rows.
CREATE OR REPLACE FUNCTION public.clear_matured_recommendation_rewards()
 RETURNS TABLE(commission_id uuid, user_id uuid, order_id uuid, action text, amount_sen bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_reward RECORD;
  v_wallet_id UUID;
  v_wallet_pending BIGINT;
  v_available_txn_id UUID;
BEGIN
  FOR v_reward IN
    SELECT
      rc.id,
      rc.recommender_id,
      rc.order_id,
      ROUND(rc.amount * 100)::BIGINT AS amount_sen,
      LOWER(COALESCE(o.status, '')) AS order_status,
      u.kyc_status
    FROM public.recommendation_commissions rc
    JOIN public.users u ON u.id = rc.recommender_id
    LEFT JOIN public.orders o ON o.id = rc.order_id
    WHERE rc.status = 'pending'
      AND (
        LOWER(COALESCE(o.status, '')) IN ('cancelled', 'refunded')
        OR (rc.hold_until IS NOT NULL AND rc.hold_until <= now())
      )
    ORDER BY rc.hold_until, rc.id
    FOR UPDATE OF rc SKIP LOCKED
  LOOP
    commission_id := v_reward.id;
    user_id := v_reward.recommender_id;
    order_id := v_reward.order_id;
    amount_sen := v_reward.amount_sen;

    IF v_reward.order_status IN ('cancelled', 'refunded') THEN
      SELECT w.id, w.pending_earnings_sen
        INTO v_wallet_id, v_wallet_pending
        FROM public.wallets w
       WHERE w.user_id = v_reward.recommender_id
       FOR UPDATE;
      IF NOT FOUND THEN
        action := 'skipped_wallet';
        RETURN NEXT;
        CONTINUE;
      END IF;
      IF v_wallet_pending < v_reward.amount_sen THEN
        action := 'skipped_balance_mismatch';
        RETURN NEXT;
        CONTINUE;
      END IF;

      UPDATE public.wallets w
         SET pending_earnings_sen = w.pending_earnings_sen - v_reward.amount_sen,
             updated_at = now()
       WHERE w.id = v_wallet_id;

      INSERT INTO public.wallet_transactions
        (user_id, wallet_id, order_id, type, amount_sen, bucket, direction, note)
      VALUES
        (v_reward.recommender_id, v_wallet_id, v_reward.order_id, 'earnings_reverse', v_reward.amount_sen,
         'pending_earnings', 'debit', 'Recommendation reward reversed — order cancelled or refunded');

      UPDATE public.recommendation_commissions
         SET status = 'reversed', reversed_at = now()
       WHERE id = v_reward.id AND status = 'pending';

      action := 'reversed';
      RETURN NEXT;
      CONTINUE;
    END IF;

    IF v_reward.order_id IS NOT NULL AND v_reward.order_status = '' THEN
      action := 'skipped_missing_order';
      RETURN NEXT;
      CONTINUE;
    END IF;

    IF v_reward.kyc_status IS DISTINCT FROM 'approved' THEN
      action := 'skipped_kyc';
      RETURN NEXT;
      CONTINUE;
    END IF;

    SELECT w.id, w.pending_earnings_sen
      INTO v_wallet_id, v_wallet_pending
      FROM public.wallets w
     WHERE w.user_id = v_reward.recommender_id
     FOR UPDATE;
    IF NOT FOUND THEN
      action := 'skipped_wallet';
      RETURN NEXT;
      CONTINUE;
    END IF;
    IF v_wallet_pending < v_reward.amount_sen THEN
      action := 'skipped_balance_mismatch';
      RETURN NEXT;
      CONTINUE;
    END IF;

    UPDATE public.wallets w
       SET pending_earnings_sen = w.pending_earnings_sen - v_reward.amount_sen,
           earnings_sen = w.earnings_sen + v_reward.amount_sen,
           updated_at = now()
     WHERE w.id = v_wallet_id;

    INSERT INTO public.wallet_transactions
      (user_id, wallet_id, order_id, type, amount_sen, bucket, direction, note)
    VALUES
      (v_reward.recommender_id, v_wallet_id, v_reward.order_id, 'earnings_confirm', v_reward.amount_sen,
       'pending_earnings', 'debit', 'Recommendation reward hold cleared');

    INSERT INTO public.wallet_transactions
      (user_id, wallet_id, order_id, type, amount_sen, bucket, direction, note)
    VALUES
      (v_reward.recommender_id, v_wallet_id, v_reward.order_id, 'earnings_confirm', v_reward.amount_sen,
       'earnings', 'credit', 'Recommendation reward available after hold period')
    RETURNING id INTO v_available_txn_id;

    UPDATE public.recommendation_commissions
       SET status = 'confirmed', confirmed_at = now(), wallet_txn_id = v_available_txn_id
     WHERE id = v_reward.id AND status = 'pending';

    action := 'cleared';
    RETURN NEXT;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.clear_matured_recommendation_rewards() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_matured_recommendation_rewards() TO service_role;

-- 3. Harden clear_matured_vendor_settlements:
--    Skip mismatched balance rows instead of rolling back the entire batch.
CREATE OR REPLACE FUNCTION public.clear_matured_vendor_settlements(p_ignore_hold boolean DEFAULT false)
 RETURNS TABLE(settlement_id uuid, vendor_owner_id uuid, order_id uuid, action text, amount_sen bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_row       RECORD;
  v_wallet_id UUID;
  v_pending   BIGINT;
  v_amount    BIGINT;
  v_txn_id    UUID;
BEGIN
  FOR v_row IN
    SELECT s.id, s.order_id, s.vendor_net_sen, s.reversed_amount_sen,
           v.owner_id,
           LOWER(COALESCE(o.status, '')) AS order_status
    FROM public.order_settlements s
    JOIN public.vendors v ON v.id = s.vendor_id
    LEFT JOIN public.orders o ON o.id = s.order_id
    WHERE s.status = 'pending' AND NOT s.is_simulated
      AND (
        LOWER(COALESCE(o.status, '')) IN ('cancelled', 'refunded')
        OR p_ignore_hold
        OR (s.hold_until IS NOT NULL AND s.hold_until <= now())
      )
    ORDER BY s.hold_until NULLS FIRST, s.id
  LOOP
    PERFORM 1 FROM public.orders WHERE id = v_row.order_id FOR UPDATE;
    PERFORM 1 FROM public.order_settlements WHERE id = v_row.id AND status = 'pending' FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN CONTINUE; END IF;
    SELECT lower(status) INTO v_row.order_status FROM public.orders WHERE id = v_row.order_id;
    SELECT vendor_net_sen, reversed_amount_sen INTO v_row.vendor_net_sen, v_row.reversed_amount_sen FROM public.order_settlements WHERE id = v_row.id;
    settlement_id := v_row.id;
    vendor_owner_id := v_row.owner_id;
    order_id := v_row.order_id;
    v_amount := GREATEST(0, v_row.vendor_net_sen - v_row.reversed_amount_sen);
    amount_sen := v_amount;

    IF v_row.owner_id IS NULL THEN
      action := 'skipped_wallet'; RETURN NEXT; CONTINUE;
    END IF;

    SELECT id, pending_earnings_sen INTO v_wallet_id, v_pending
      FROM public.wallets WHERE user_id = v_row.owner_id FOR UPDATE;
    IF NOT FOUND THEN
      action := 'skipped_wallet'; RETURN NEXT; CONTINUE;
    END IF;

    IF v_row.order_status IN ('cancelled', 'refunded') THEN
      IF v_amount > 0 THEN
        IF v_pending < v_amount THEN
          action := 'skipped_balance_mismatch'; RETURN NEXT; CONTINUE;
        END IF;
        UPDATE public.wallets
           SET pending_earnings_sen = pending_earnings_sen - v_amount, updated_at = now()
         WHERE id = v_wallet_id;
        INSERT INTO public.wallet_transactions
          (user_id, wallet_id, order_id, type, amount_sen, bucket, direction, note)
        VALUES
          (v_row.owner_id, v_wallet_id, v_row.order_id, 'earnings_reverse', v_amount,
           'pending_earnings', 'debit', 'Vendor settlement reversed — order cancelled or refunded');
      END IF;
      UPDATE public.order_settlements
         SET status = 'reversed', reversed_at = now(),
             reversed_amount_sen = vendor_net_sen
       WHERE id = v_row.id AND status = 'pending';
      action := 'reversed'; RETURN NEXT; CONTINUE;
    END IF;

    IF NOT app_private.event_settlement_release_allowed(v_row.order_id, (SELECT vendor_id FROM public.order_settlements WHERE id = v_row.id))
     OR EXISTS (SELECT 1 FROM public.order_settlements s JOIN public.order_items oi ON oi.order_id = s.order_id AND oi.vendor_id = s.vendor_id
      WHERE s.id = v_row.id AND oi.event_location_id IS NOT NULL AND (s.hold_until IS NULL OR s.hold_until > now())) THEN
      CONTINUE;
    END IF;

    IF v_amount > 0 THEN
      IF v_pending < v_amount THEN
        action := 'skipped_balance_mismatch'; RETURN NEXT; CONTINUE;
      END IF;
      UPDATE public.wallets
         SET pending_earnings_sen = pending_earnings_sen - v_amount,
             earnings_sen = earnings_sen + v_amount,
             updated_at = now()
       WHERE id = v_wallet_id;
      INSERT INTO public.wallet_transactions
        (user_id, wallet_id, order_id, type, amount_sen, bucket, direction, note)
      VALUES
        (v_row.owner_id, v_wallet_id, v_row.order_id, 'earnings_confirm', v_amount,
         'pending_earnings', 'debit', 'Vendor settlement hold cleared');
      INSERT INTO public.wallet_transactions
        (user_id, wallet_id, order_id, type, amount_sen, bucket, direction, note)
      VALUES
        (v_row.owner_id, v_wallet_id, v_row.order_id, 'earnings_confirm', v_amount,
         'earnings', 'credit', 'Vendor settlement available after hold period')
      RETURNING id INTO v_txn_id;
    END IF;

    UPDATE public.order_settlements
       SET status = 'confirmed', confirmed_at = now(),
           wallet_txn_id = COALESCE(v_txn_id, wallet_txn_id)
     WHERE id = v_row.id AND status = 'pending';
    action := 'cleared'; RETURN NEXT;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.clear_matured_vendor_settlements(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_matured_vendor_settlements(boolean) TO service_role;

-- 4. Harden settle_stripe_expired_session: verify payment_events conflict matches payload/session/order/type.
CREATE OR REPLACE FUNCTION public.settle_stripe_expired_session(
  p_checkout_session_id uuid,
  p_provider_payment_id text,
  p_provider_event_id text,
  p_payload_sha256 text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_session public.checkout_sessions%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_existing_event public.payment_events%ROWTYPE;
  v_result JSONB;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF COALESCE(p_provider_payment_id, '') !~ '^cs_(?:(?:test|live)_)?[A-Za-z0-9_-]{4,128}$' THEN
    RAISE EXCEPTION 'provider_payment_id_invalid';
  END IF;
  IF BTRIM(COALESCE(p_provider_event_id, '')) = '' OR LENGTH(p_provider_event_id) > 255 THEN
    RAISE EXCEPTION 'provider_event_id_invalid';
  END IF;
  IF COALESCE(p_payload_sha256, '') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'provider_payload_hash_invalid';
  END IF;

  PERFORM app_private.lock_checkout_owner(s.user_id, s.guest_subject_id)
     FROM public.checkout_sessions s
    WHERE s.id = p_checkout_session_id;

  SELECT * INTO v_session
    FROM public.checkout_sessions
   WHERE id = p_checkout_session_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout_session_not_found'; END IF;

  SELECT * INTO v_payment
    FROM public.payments
   WHERE order_id = v_session.order_id
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout_payment_not_found'; END IF;
  IF v_payment.provider <> 'stripe' THEN RAISE EXCEPTION 'payment_provider_mismatch'; END IF;
  IF v_payment.provider_payment_id IS DISTINCT FROM BTRIM(p_provider_payment_id) THEN
    RAISE EXCEPTION 'provider_payment_id_mismatch';
  END IF;

  INSERT INTO public.payment_events(
    provider, provider_event_id, checkout_session_id, order_id, event_type, payload_hash
  ) VALUES (
    'stripe', BTRIM(p_provider_event_id), v_session.id, v_session.order_id, 'payment.expired', p_payload_sha256
  ) ON CONFLICT (provider, provider_event_id) DO NOTHING;

  IF NOT FOUND THEN
    SELECT * INTO v_existing_event
      FROM public.payment_events
     WHERE provider = 'stripe'
       AND provider_event_id = BTRIM(p_provider_event_id);
    IF v_existing_event.checkout_session_id IS DISTINCT FROM v_session.id
       OR v_existing_event.order_id IS DISTINCT FROM v_session.order_id
       OR v_existing_event.event_type IS DISTINCT FROM 'payment.expired'
       OR v_existing_event.payload_hash IS DISTINCT FROM p_payload_sha256 THEN
      RAISE EXCEPTION 'provider_event_conflict';
    END IF;
  END IF;

  IF v_session.status = 'paid' THEN
    RETURN jsonb_build_object(
      'checkout_session_id', v_session.id,
      'order_id', v_session.order_id,
      'status', v_session.status,
      'idempotent', TRUE
    );
  END IF;

  IF v_session.status IN ('cancelled', 'failed', 'expired') THEN
    UPDATE public.payments
       SET provider_session_expired_at = COALESCE(provider_session_expired_at, NOW()),
           updated_at = NOW()
     WHERE id = v_payment.id
       AND provider_session_expired_at IS NULL;
    RETURN jsonb_build_object(
      'checkout_session_id', v_session.id,
      'order_id', v_session.order_id,
      'status', v_session.status,
      'idempotent', TRUE
    );
  END IF;

  v_result := public.finalize_checkout(v_session.id, 'expired', BTRIM(p_provider_payment_id), NULL);
  UPDATE public.payments
     SET provider_session_expired_at = COALESCE(provider_session_expired_at, NOW()),
         updated_at = NOW()
   WHERE id = v_payment.id
     AND status IN ('cancelled', 'failed');

  RETURN jsonb_build_object(
    'checkout_session_id', v_session.id,
    'order_id', v_session.order_id,
    'status', 'expired',
    'idempotent', FALSE,
    'result', v_result
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.settle_stripe_expired_session(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_stripe_expired_session(uuid, text, text, text) TO service_role;

-- 5. Add actor audit logging to resolve_connect_payout_recovery_event.
DROP FUNCTION IF EXISTS public.resolve_connect_payout_recovery_event(uuid, uuid, text);

CREATE OR REPLACE FUNCTION public.resolve_connect_payout_recovery_event(
  p_queue_id uuid,
  p_withdrawal_id uuid DEFAULT NULL::uuid,
  p_note text DEFAULT NULL::text,
  p_actor_id uuid DEFAULT NULL::uuid
)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_clean_note text := LEFT(NULLIF(BTRIM(COALESCE(p_note, '')), ''), 500);
  v_resolved_withdrawal_id uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  UPDATE app_private.connect_payout_recovery_queue
     SET resolved_at = now(),
         lease_until = NULL,
         withdrawal_id = COALESCE(p_withdrawal_id, withdrawal_id),
         resolution_note = v_clean_note,
         updated_at = now()
   WHERE id = p_queue_id
     AND resolved_at IS NULL
  RETURNING withdrawal_id INTO v_resolved_withdrawal_id;

  IF NOT FOUND THEN
    IF NOT EXISTS (
      SELECT 1
      FROM app_private.connect_payout_recovery_queue
      WHERE id = p_queue_id
    ) THEN
      RAISE EXCEPTION 'recovery_event_not_found' USING ERRCODE = 'P0002';
    END IF;
    RETURN;
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data, note)
  VALUES (
    p_actor_id,
    'connect_payout_recovery.resolved',
    'connect_payout_recovery_queue',
    p_queue_id,
    jsonb_build_object('withdrawal_id', v_resolved_withdrawal_id),
    v_clean_note
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.resolve_connect_payout_recovery_event(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_connect_payout_recovery_event(uuid, uuid, text, uuid) TO service_role;

-- 6. Drop redundant unique index covered by withdrawal_requests_one_active_per_user.
DROP INDEX IF EXISTS public.uniq_pending_withdrawal_per_user;
