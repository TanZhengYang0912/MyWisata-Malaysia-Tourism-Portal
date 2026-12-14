DO $$
DECLARE
  v_args text[];
BEGIN
  SELECT proargnames INTO v_args
  FROM pg_proc
  WHERE oid = 'public.record_wallet_topup_customer(uuid,uuid,text)'::regprocedure;
  IF v_args IS DISTINCT FROM ARRAY['p_operation_id', 'p_owner_user_id', 'p_customer_id']::text[] THEN
    RAISE EXCEPTION 'record_wallet_topup_customer argument names do not match the RPC contract: %', v_args;
  END IF;

  SELECT proargnames INTO v_args
  FROM pg_proc
  WHERE oid = 'public.record_wallet_topup_session(uuid,uuid,text,text,timestamptz)'::regprocedure;
  IF v_args IS DISTINCT FROM ARRAY['p_operation_id', 'p_owner_user_id', 'p_session_id', 'p_checkout_url', 'p_expires_at']::text[] THEN
    RAISE EXCEPTION 'record_wallet_topup_session argument names do not match the RPC contract: %', v_args;
  END IF;

  SELECT proargnames INTO v_args
  FROM pg_proc
  WHERE oid = 'public.get_wallet_topup_operation(uuid,uuid)'::regprocedure;
  IF v_args IS DISTINCT FROM ARRAY['p_operation_id', 'p_owner_user_id']::text[] THEN
    RAISE EXCEPTION 'get_wallet_topup_operation argument names do not match the RPC contract: %', v_args;
  END IF;

  SELECT proargnames INTO v_args
  FROM pg_proc
  WHERE oid = 'public.get_active_wallet_topup_operation(uuid)'::regprocedure;
  IF v_args IS DISTINCT FROM ARRAY['p_owner_user_id']::text[] THEN
    RAISE EXCEPTION 'get_active_wallet_topup_operation argument names do not match the RPC contract: %', v_args;
  END IF;

  SELECT proargnames INTO v_args
  FROM pg_proc
  WHERE oid = 'public.update_wallet_topup_provider_state(uuid,uuid,text,text)'::regprocedure;
  IF v_args IS DISTINCT FROM ARRAY['p_operation_id', 'p_owner_user_id', 'p_state', 'p_session_status']::text[] THEN
    RAISE EXCEPTION 'update_wallet_topup_provider_state argument names do not match the RPC contract: %', v_args;
  END IF;

  SELECT proargnames INTO v_args
  FROM pg_proc
  WHERE oid = 'public.apply_wallet_topup_payment(uuid,uuid,text,text,bigint,text,boolean,boolean,text,text)'::regprocedure;
  IF v_args IS DISTINCT FROM ARRAY['p_operation_id', 'p_owner_user_id', 'p_session_id', 'p_payment_intent_id', 'p_amount_sen', 'p_currency', 'p_is_live', 'p_expected_is_live', 'p_payment_status', 'p_event_id']::text[] THEN
    RAISE EXCEPTION 'apply_wallet_topup_payment argument names do not match the RPC contract: %', v_args;
  END IF;

  SELECT proargnames INTO v_args
  FROM pg_proc
  WHERE oid = 'public.mark_wallet_topup_email_queued(uuid,uuid)'::regprocedure;
  IF v_args IS DISTINCT FROM ARRAY['p_operation_id', 'p_owner_user_id']::text[] THEN
    RAISE EXCEPTION 'mark_wallet_topup_email_queued argument names do not match the RPC contract: %', v_args;
  END IF;

  SELECT proargnames INTO v_args
  FROM pg_proc
  WHERE oid = 'public.claim_wallet_topup_reconciliation(integer,integer)'::regprocedure;
  IF v_args IS DISTINCT FROM ARRAY['p_limit', 'p_lease_seconds']::text[] THEN
    RAISE EXCEPTION 'claim_wallet_topup_reconciliation argument names do not match the RPC contract: %', v_args;
  END IF;

  SELECT proargnames INTO v_args
  FROM pg_proc
  WHERE oid = 'public.finish_wallet_topup_reconciliation(uuid,uuid,text)'::regprocedure;
  IF v_args IS DISTINCT FROM ARRAY['p_operation_id', 'p_lease_token', 'p_state']::text[] THEN
    RAISE EXCEPTION 'finish_wallet_topup_reconciliation argument names do not match the RPC contract: %', v_args;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = ANY(ARRAY[
        'record_wallet_topup_customer',
        'record_wallet_topup_session',
        'get_wallet_topup_operation',
        'get_active_wallet_topup_operation',
        'update_wallet_topup_provider_state',
        'apply_wallet_topup_payment',
        'mark_wallet_topup_email_queued',
        'claim_wallet_topup_reconciliation',
        'finish_wallet_topup_reconciliation'
      ])
      AND (
        has_function_privilege('anon', p.oid, 'EXECUTE')
        OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
        OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      )
  ) THEN
    RAISE EXCEPTION 'wallet top-up RPC execution grants are not service-role-only';
  END IF;
END;
$$;
