BEGIN;

-- PostgREST resolves JSON RPC calls by argument name. These wrappers were
-- created without input names, so every named call except prepare returned PGRST202.
DROP FUNCTION public.record_wallet_topup_customer(uuid, uuid, text);
DROP FUNCTION public.record_wallet_topup_session(uuid, uuid, text, text, timestamptz);
DROP FUNCTION public.get_wallet_topup_operation(uuid, uuid);
DROP FUNCTION public.get_active_wallet_topup_operation(uuid);
DROP FUNCTION public.update_wallet_topup_provider_state(uuid, uuid, text, text);
DROP FUNCTION public.apply_wallet_topup_payment(uuid, uuid, text, text, bigint, text, boolean, boolean, text, text);
DROP FUNCTION public.mark_wallet_topup_email_queued(uuid, uuid);
DROP FUNCTION public.claim_wallet_topup_reconciliation(integer, integer);
DROP FUNCTION public.finish_wallet_topup_reconciliation(uuid, uuid, text);

CREATE FUNCTION public.record_wallet_topup_customer(
  p_operation_id uuid, p_owner_user_id uuid, p_customer_id text
) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path = public, app_private, pg_temp
AS $$ SELECT app_private.record_wallet_topup_customer($1, $2, $3); $$;

CREATE FUNCTION public.record_wallet_topup_session(
  p_operation_id uuid, p_owner_user_id uuid, p_session_id text,
  p_checkout_url text, p_expires_at timestamptz
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = public, app_private, pg_temp
AS $$ SELECT app_private.record_wallet_topup_session($1, $2, $3, $4, $5); $$;

CREATE FUNCTION public.get_wallet_topup_operation(
  p_operation_id uuid, p_owner_user_id uuid
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = public, app_private, pg_temp
AS $$ SELECT app_private.get_wallet_topup_operation($1, $2); $$;

CREATE FUNCTION public.get_active_wallet_topup_operation(
  p_owner_user_id uuid
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = public, app_private, pg_temp
AS $$ SELECT app_private.get_active_wallet_topup_operation($1); $$;

CREATE FUNCTION public.update_wallet_topup_provider_state(
  p_operation_id uuid, p_owner_user_id uuid, p_state text, p_session_status text DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = public, app_private, pg_temp
AS $$ SELECT app_private.update_wallet_topup_provider_state($1, $2, $3, $4); $$;

CREATE FUNCTION public.apply_wallet_topup_payment(
  p_operation_id uuid, p_owner_user_id uuid, p_session_id text, p_payment_intent_id text,
  p_amount_sen bigint, p_currency text, p_is_live boolean, p_expected_is_live boolean,
  p_payment_status text, p_event_id text
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = public, app_private, pg_temp
AS $$ SELECT app_private.apply_wallet_topup_payment($1, $2, $3, $4, $5, $6, $7, $8, $9, $10); $$;

CREATE FUNCTION public.mark_wallet_topup_email_queued(
  p_operation_id uuid, p_owner_user_id uuid
) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path = public, app_private, pg_temp
AS $$ SELECT app_private.mark_wallet_topup_email_queued($1, $2); $$;

CREATE FUNCTION public.claim_wallet_topup_reconciliation(
  p_limit integer, p_lease_seconds integer
) RETURNS SETOF jsonb LANGUAGE sql SECURITY INVOKER SET search_path = public, app_private, pg_temp
AS $$ SELECT * FROM app_private.claim_wallet_topup_reconciliation($1, $2); $$;

CREATE FUNCTION public.finish_wallet_topup_reconciliation(
  p_operation_id uuid, p_lease_token uuid, p_state text DEFAULT NULL
) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path = public, app_private, pg_temp
AS $$ SELECT app_private.finish_wallet_topup_reconciliation($1, $2, $3); $$;

REVOKE ALL ON FUNCTION
  public.record_wallet_topup_customer(uuid, uuid, text),
  public.record_wallet_topup_session(uuid, uuid, text, text, timestamptz),
  public.get_wallet_topup_operation(uuid, uuid),
  public.get_active_wallet_topup_operation(uuid),
  public.update_wallet_topup_provider_state(uuid, uuid, text, text),
  public.apply_wallet_topup_payment(uuid, uuid, text, text, bigint, text, boolean, boolean, text, text),
  public.mark_wallet_topup_email_queued(uuid, uuid),
  public.claim_wallet_topup_reconciliation(integer, integer),
  public.finish_wallet_topup_reconciliation(uuid, uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.record_wallet_topup_customer(uuid, uuid, text),
  public.record_wallet_topup_session(uuid, uuid, text, text, timestamptz),
  public.get_wallet_topup_operation(uuid, uuid),
  public.get_active_wallet_topup_operation(uuid),
  public.update_wallet_topup_provider_state(uuid, uuid, text, text),
  public.apply_wallet_topup_payment(uuid, uuid, text, text, bigint, text, boolean, boolean, text, text),
  public.mark_wallet_topup_email_queued(uuid, uuid),
  public.claim_wallet_topup_reconciliation(integer, integer),
  public.finish_wallet_topup_reconciliation(uuid, uuid, text)
TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
;
