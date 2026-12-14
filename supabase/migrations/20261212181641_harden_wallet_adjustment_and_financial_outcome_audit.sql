SET lock_timeout = '10s';

ALTER TABLE public.wallet_adjustments
  ADD COLUMN IF NOT EXISTS request_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS wallet_adjustments_actor_request_uidx
  ON public.wallet_adjustments (actor_id, request_id)
  WHERE request_id IS NOT NULL;

DROP FUNCTION IF EXISTS public.apply_wallet_adjustment(uuid, text, text, bigint, text);
DROP FUNCTION IF EXISTS app_private.apply_wallet_adjustment(uuid, text, text, bigint, text);

CREATE OR REPLACE FUNCTION app_private.apply_wallet_adjustment(
  p_user_id uuid,
  p_bucket text,
  p_direction text,
  p_amount_sen bigint,
  p_reason text,
  p_request_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID := auth.uid();
  v_wallet public.wallets%ROWTYPE;
  v_existing_tx_id UUID;
  v_transaction_id UUID;
  v_before JSONB;
  v_after JSONB;
  v_type TEXT;
BEGIN
  IF v_actor IS NULL
     OR NOT public.is_super_admin(v_actor)
     OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_actor AND status = 'active') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  IF p_bucket NOT IN ('topup', 'earnings') OR p_direction NOT IN ('credit', 'debit') THEN
    RAISE EXCEPTION 'invalid_wallet_adjustment';
  END IF;
  IF p_amount_sen IS NULL OR p_amount_sen <= 0 THEN
    RAISE EXCEPTION 'invalid_wallet_adjustment_amount';
  END IF;
  IF char_length(BTRIM(COALESCE(p_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'wallet_adjustment_reason_too_short';
  END IF;

  IF p_request_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('wallet_adj:' || v_actor::text || ':' || p_request_id::text));
    SELECT wa.wallet_transaction_id
      INTO v_existing_tx_id
      FROM public.wallet_adjustments AS wa
     WHERE wa.actor_id = v_actor
       AND wa.request_id = p_request_id;
    IF v_existing_tx_id IS NOT NULL THEN
      SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id;
      RETURN jsonb_build_object(
        'transaction_id', v_existing_tx_id,
        'topup_sen', COALESCE(v_wallet.topup_sen, 0)::text,
        'earnings_sen', COALESCE(v_wallet.earnings_sen, 0)::text,
        'deduplicated', true
      );
    END IF;
  END IF;

  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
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
    (p_user_id, v_wallet.id, v_type, p_amount_sen, p_bucket, p_direction, p_reason)
  RETURNING id INTO v_transaction_id;

  INSERT INTO public.wallet_adjustments(user_id, wallet_transaction_id, actor_id, reason, request_id)
  VALUES (p_user_id, v_transaction_id, v_actor, p_reason, p_request_id);

  SELECT jsonb_build_object('topup_sen', topup_sen, 'earnings_sen', earnings_sen)
    INTO v_after FROM public.wallets WHERE id = v_wallet.id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (v_actor, 'wallet.adjusted', 'wallet_transaction', v_transaction_id, v_before, v_after, p_reason);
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

CREATE OR REPLACE FUNCTION public.apply_wallet_adjustment(
  p_user_id uuid,
  p_bucket text,
  p_direction text,
  p_amount_sen bigint,
  p_reason text,
  p_request_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT app_private.apply_wallet_adjustment(
    p_user_id,
    p_bucket,
    p_direction,
    p_amount_sen,
    p_reason,
    p_request_id
  );
$function$;

REVOKE ALL ON FUNCTION app_private.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.mark_order_financial_outcome(uuid, text, uuid, text);
DROP FUNCTION IF EXISTS app_private.mark_order_financial_outcome(uuid, text, uuid, text);

CREATE OR REPLACE FUNCTION app_private.mark_order_financial_outcome(
  p_order_id uuid,
  p_status text,
  p_actor_id uuid DEFAULT NULL,
  p_provider_event_id text DEFAULT NULL,
  p_reason text DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID := auth.uid();
  v_reversed INTEGER;
  v_clean_reason TEXT := NULLIF(BTRIM(p_reason), '');
BEGIN
  IF p_status NOT IN ('chargeback', 'fraud') THEN RAISE EXCEPTION 'invalid_financial_outcome'; END IF;
  IF COALESCE(auth.jwt() ->> 'role', '') <> 'service_role'
     AND (v_actor IS NULL OR NOT public.is_admin(v_actor)) THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  UPDATE public.orders SET status = p_status, updated_at = now() WHERE id = p_order_id AND status IS DISTINCT FROM p_status;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.orders WHERE id = p_order_id) THEN RAISE EXCEPTION 'order_not_found'; END IF;
  SELECT public.reverse_recommendation_rewards_for_order(p_order_id) INTO v_reversed;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data, note)
  VALUES (
    COALESCE(v_actor, p_actor_id),
    'order.' || p_status,
    'order',
    p_order_id,
    jsonb_build_object('status', p_status, 'provider_event_id', p_provider_event_id, 'reason', v_clean_reason),
    COALESCE(v_clean_reason, 'Pending recommendation rewards reversed')
  );
  RETURN v_reversed;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_order_financial_outcome(
  p_order_id uuid,
  p_status text,
  p_actor_id uuid DEFAULT NULL,
  p_provider_event_id text DEFAULT NULL,
  p_reason text DEFAULT NULL
) RETURNS integer
LANGUAGE sql
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT app_private.mark_order_financial_outcome(
    p_order_id,
    p_status,
    p_actor_id,
    p_provider_event_id,
    p_reason
  );
$function$;

REVOKE ALL ON FUNCTION app_private.mark_order_financial_outcome(uuid, text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.mark_order_financial_outcome(uuid, text, uuid, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.mark_order_financial_outcome(uuid, text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_order_financial_outcome(uuid, text, uuid, text, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
