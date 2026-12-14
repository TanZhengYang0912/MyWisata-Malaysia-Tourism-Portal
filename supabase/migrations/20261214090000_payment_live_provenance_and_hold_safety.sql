-- Payment live-provenance parity (ToyyibPay production & Wallet), ToyyibPay
-- creating timeout recovery, expired wallet-split reservation guard, non-food
-- claimed-voucher checkout support, and wallet_split method parity.

-- 1. Extend verified payment provenance beyond Stripe to ToyyibPay.
CREATE OR REPLACE FUNCTION public.mark_checkout_payment_environment(
  p_checkout_session_id UUID,
  p_provider_payment_id TEXT,
  p_is_live BOOLEAN
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  UPDATE public.payments p
     SET is_live = COALESCE(p_is_live, FALSE)
    FROM public.checkout_sessions c
   WHERE c.id = p_checkout_session_id
     AND p.order_id = c.order_id
     AND p.provider IN ('stripe', 'toyyibpay')
     AND p.provider_payment_id = p_provider_payment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'verified_payment_not_found';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_checkout_payment_environment(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_checkout_payment_environment(UUID, TEXT, BOOLEAN) TO service_role;

-- 2. Support p_claim_id on account_prepare_checkout for non-food carts.
CREATE OR REPLACE FUNCTION public.account_prepare_checkout(
  p_cart_id UUID,
  p_selected_item_ids UUID[],
  p_idempotency_key TEXT,
  p_request_hash TEXT,
  p_payment_method TEXT,
  p_subtotal NUMERIC,
  p_discount NUMERIC,
  p_total NUMERIC,
  p_voucher_code TEXT,
  p_claim_id UUID,
  p_lines JSONB,
  p_contact JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  result JSONB;
  existing_attempt BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'checkout_auth_required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_idempotency_key, 0));
  SELECT EXISTS(
    SELECT 1
      FROM public.checkout_sessions
     WHERE user_id = auth.uid()
       AND idempotency_key = p_idempotency_key
  ) INTO existing_attempt;
  result := public.prepare_checkout(
    p_cart_id,
    p_selected_item_ids,
    p_idempotency_key,
    p_request_hash,
    p_payment_method,
    p_subtotal,
    p_discount,
    p_total,
    p_voucher_code,
    p_claim_id,
    p_lines
  );
  PERFORM app_private.apply_account_checkout_contact((result->>'order_id')::uuid, p_contact, existing_attempt);
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.account_prepare_checkout(UUID, UUID[], TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, UUID, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_prepare_checkout(UUID, UUID[], TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, UUID, JSONB, JSONB) TO authenticated, service_role;

-- 3. Harden ToyyibPay create lease/expiry, wallet provenance, wallet-split
--    expiration guard, zero-total external guard, and wallet_split parity.
DO $migration$
DECLARE
  v_toyyibpay TEXT := pg_get_functiondef('public.begin_toyyibpay_checkout(uuid)'::regprocedure);
  v_wallet_reserver TEXT := pg_get_functiondef('app_private.reserve_wallet_split_checkout(uuid)'::regprocedure);
  v_wallet_finalizer TEXT := pg_get_functiondef('app_private.finalize_customer_wallet_checkout(uuid,text)'::regprocedure);
  v_fn RECORD;
  v_src TEXT;
  v_next TEXT;

  v_tp_creating_old TEXT := $old$
  IF v_payment.provider = 'toyyibpay' AND v_payment.provider_create_status = 'creating' THEN
    RETURN jsonb_build_object('state', 'indeterminate');
  END IF;
  IF v_session.status IN ('paid', 'failed', 'cancelled', 'expired') THEN
$old$;
  v_tp_creating_new TEXT := $new$
  IF v_payment.provider = 'toyyibpay'
     AND v_payment.provider_create_status = 'creating'
     AND v_payment.provider_create_attempted_at IS NOT NULL
     AND v_payment.provider_create_attempted_at > NOW() - INTERVAL '30 seconds' THEN
    RETURN jsonb_build_object('state', 'indeterminate');
  END IF;
  IF v_session.status IN ('paid', 'failed', 'cancelled', 'expired') OR v_session.expires_at <= NOW() THEN
$new$;

  v_wr_method_old TEXT := $old$
  IF v_session.payment_method NOT IN ('wallet', 'wallet_split') THEN
    RAISE EXCEPTION 'invalid_wallet_checkout_method';
  END IF;
$old$;
  v_wr_method_new TEXT := $new$
  IF v_session.payment_method NOT IN ('wallet', 'wallet_split') THEN
    RAISE EXCEPTION 'invalid_wallet_checkout_method';
  END IF;
  IF v_session.status IN ('paid', 'failed', 'cancelled', 'expired') OR v_session.expires_at <= NOW() THEN
    RAISE EXCEPTION 'checkout_terminal_conflict';
  END IF;
$new$;

  v_wf_old TEXT := $old$
  v_result := public.finalize_checkout(p_checkout_session_id, LOWER(p_outcome), NULL, NULL);
$old$;
  v_wf_new TEXT := $new$
  IF LOWER(p_outcome) = 'succeeded' THEN
    UPDATE public.payments
       SET is_live = TRUE, updated_at = NOW()
     WHERE order_id = v_session.order_id
       AND provider = 'platform'
       AND method IN ('wallet', 'wallet_split');
  END IF;
  v_result := public.finalize_checkout(p_checkout_session_id, LOWER(p_outcome), NULL, NULL);
$new$;
BEGIN
  v_toyyibpay := replace(v_toyyibpay, E'\r\n', E'\n');
  IF position(v_tp_creating_old IN v_toyyibpay) = 0 THEN
    RAISE EXCEPTION 'begin_toyyibpay_checkout definition changed; inspect migration';
  END IF;
  EXECUTE replace(v_toyyibpay, v_tp_creating_old, v_tp_creating_new);

  v_wallet_reserver := replace(v_wallet_reserver, E'\r\n', E'\n');
  IF position(v_wr_method_old IN v_wallet_reserver) = 0 THEN
    RAISE EXCEPTION 'reserve_wallet_split_checkout definition changed; inspect migration';
  END IF;
  EXECUTE replace(v_wallet_reserver, v_wr_method_old, v_wr_method_new);

  v_wallet_finalizer := replace(v_wallet_finalizer, E'\r\n', E'\n');
  IF position(v_wf_old IN v_wallet_finalizer) = 0 THEN
    RAISE EXCEPTION 'finalize_customer_wallet_checkout definition changed; inspect migration';
  END IF;
  EXECUTE replace(v_wallet_finalizer, v_wf_old, v_wf_new);

  -- Allow explicit 'wallet_split' in checkout cores and reject zero-total paid methods.
  FOR v_fn IN
    SELECT p.oid, p.proname
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_language l ON l.oid = p.prolang
     WHERE n.nspname IN ('public', 'app_private')
       AND l.lanname = 'plpgsql'
       AND p.proname IN ('checkout_transaction_core', 'event_checkout_transaction_core', 'prepare_event_checkout')
  LOOP
    v_src := replace(pg_get_functiondef(v_fn.oid), E'\r\n', E'\n');
    v_next := replace(
      v_src,
      $allow$'mock_card', 'stripe_card', 'ewallet', 'bank_transfer', 'wallet', 'free_reservation'$allow$,
      $allow$'mock_card', 'stripe_card', 'ewallet', 'bank_transfer', 'wallet', 'wallet_split', 'free_reservation'$allow$
    );
    IF v_fn.proname = 'checkout_transaction_core' AND position('paid_method_requires_positive_total' IN v_next) = 0 THEN
      v_next := replace(
        v_next,
        $free$    v_res_status := 'committed';
  END IF;$free$,
        $free$    v_res_status := 'committed';
  ELSIF p_total <= 0 THEN
    RAISE EXCEPTION 'paid_method_requires_positive_total';
  END IF;$free$
      );
    END IF;
    IF v_next <> v_src THEN
      EXECUTE v_next;
    END IF;
  END LOOP;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
