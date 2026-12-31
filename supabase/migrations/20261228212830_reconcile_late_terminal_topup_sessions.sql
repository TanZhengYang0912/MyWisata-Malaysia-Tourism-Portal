-- A Stripe session created after a top-up was cancelled must stay hidden from
-- the customer and must not occupy the single active-operation slot. Keep a
-- durable, separately claimable reconciliation marker so paid sessions can
-- still be credited safely.
ALTER TABLE app_private.wallet_topup_operations
  ADD COLUMN IF NOT EXISTS reconciliation_required boolean NOT NULL DEFAULT false;

UPDATE app_private.wallet_topup_operations
   SET reconciliation_required = true
 WHERE state IN ('cancelled', 'expired', 'failed')
   AND stripe_session_id IS NOT NULL
   AND checkout_url IS NULL
   AND first_provider_attempt_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS wallet_topup_terminal_reconcile_due_idx
  ON app_private.wallet_topup_operations(last_provider_check_at, created_at)
  WHERE reconciliation_required = true;

CREATE OR REPLACE FUNCTION app_private.record_wallet_topup_session(
  p_operation_id uuid,
  p_owner_user_id uuid,
  p_session_id text,
  p_checkout_url text,
  p_expires_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_operation app_private.wallet_topup_operations%ROWTYPE;
BEGIN
  SELECT * INTO v_operation
    FROM app_private.wallet_topup_operations
   WHERE id = p_operation_id AND owner_user_id = p_owner_user_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_topup_operation_not_found'; END IF;
  IF v_operation.stripe_session_id IS NOT NULL AND v_operation.stripe_session_id <> p_session_id THEN
    RAISE EXCEPTION 'wallet_topup_session_conflict';
  END IF;
  IF v_operation.state = 'credited' THEN
    RETURN to_jsonb(v_operation);
  ELSIF v_operation.state IN ('creating', 'checking', 'open') THEN
    UPDATE app_private.wallet_topup_operations
       SET stripe_session_id = p_session_id,
           checkout_url = p_checkout_url,
           session_expires_at = p_expires_at,
           first_provider_attempt_at = coalesce(first_provider_attempt_at, clock_timestamp()),
           reconciliation_required = false,
           state = 'open',
           updated_at = clock_timestamp()
     WHERE id = p_operation_id;
  ELSIF v_operation.state IN ('cancelled', 'expired', 'failed') THEN
    -- Preserve terminal UX and the active-operation slot, but queue this
    -- provider session for reconciliation without restoring its checkout URL.
    UPDATE app_private.wallet_topup_operations
       SET stripe_session_id = p_session_id,
           checkout_url = NULL,
           session_expires_at = p_expires_at,
           first_provider_attempt_at = coalesce(first_provider_attempt_at, clock_timestamp()),
           reconciliation_required = true,
           updated_at = clock_timestamp()
     WHERE id = p_operation_id;
  ELSE
    -- paid_pending_credit is already being reconciled; never downgrade it.
    UPDATE app_private.wallet_topup_operations
       SET stripe_session_id = p_session_id,
           checkout_url = NULL,
           session_expires_at = p_expires_at,
           first_provider_attempt_at = coalesce(first_provider_attempt_at, clock_timestamp()),
           updated_at = clock_timestamp()
     WHERE id = p_operation_id;
  END IF;

  SELECT * INTO v_operation
    FROM app_private.wallet_topup_operations
   WHERE id = p_operation_id;
  RETURN to_jsonb(v_operation);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.apply_wallet_topup_payment(
  p_operation_id uuid,
  p_owner_user_id uuid,
  p_session_id text,
  p_payment_intent_id text,
  p_amount_sen bigint,
  p_currency text,
  p_is_live boolean,
  p_expected_is_live boolean,
  p_payment_status text,
  p_event_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_operation app_private.wallet_topup_operations%ROWTYPE;
  v_identity app_private.wallet_topup_provider_payments%ROWTYPE;
  v_ledger_exists boolean;
  v_ledger public.wallet_transactions%ROWTYPE;
BEGIN
  IF p_payment_status <> 'paid' OR p_amount_sen IS NULL OR p_amount_sen <= 0
     OR upper(coalesce(p_currency, '')) <> 'MYR' OR p_is_live IS DISTINCT FROM p_expected_is_live
     OR nullif(p_session_id, '') IS NULL OR nullif(p_event_id, '') IS NULL THEN
    RAISE EXCEPTION 'wallet_topup_payment_unverified';
  END IF;

  IF p_operation_id IS NOT NULL THEN
    SELECT * INTO v_operation
      FROM app_private.wallet_topup_operations
     WHERE id = p_operation_id AND owner_user_id = p_owner_user_id
     FOR UPDATE;
    IF NOT FOUND OR v_operation.amount_sen <> p_amount_sen
       OR v_operation.is_live IS DISTINCT FROM p_is_live
       OR (v_operation.state IN ('cancelled', 'expired', 'failed')
           AND NOT (v_operation.reconciliation_required
                    AND v_operation.stripe_session_id = p_session_id
                    AND v_operation.first_provider_attempt_at IS NOT NULL)) THEN
      RAISE EXCEPTION 'wallet_topup_operation_payment_mismatch';
    END IF;
    IF v_operation.stripe_session_id IS NOT NULL AND v_operation.stripe_session_id <> p_session_id THEN
      RAISE EXCEPTION 'wallet_topup_session_mismatch';
    END IF;
  END IF;

  SELECT * INTO v_identity
    FROM app_private.wallet_topup_provider_payments
   WHERE stripe_session_id = p_session_id
      OR (p_payment_intent_id IS NOT NULL AND stripe_payment_intent_id = p_payment_intent_id)
   FOR UPDATE;
  IF FOUND THEN
    IF v_identity.owner_user_id IS DISTINCT FROM p_owner_user_id
       OR v_identity.amount_sen IS DISTINCT FROM p_amount_sen
       OR v_identity.currency IS DISTINCT FROM upper(p_currency)
       OR v_identity.is_live IS DISTINCT FROM p_is_live
       OR v_identity.operation_id IS DISTINCT FROM p_operation_id
       OR v_identity.stripe_session_id IS DISTINCT FROM p_session_id
       OR v_identity.stripe_payment_intent_id IS DISTINCT FROM p_payment_intent_id THEN
      RAISE EXCEPTION 'wallet_topup_provider_identity_conflict';
    END IF;
    RETURN jsonb_build_object('credited', false, 'alreadyProcessed', true);
  END IF;

  INSERT INTO app_private.wallet_topup_provider_payments (
    stripe_session_id, stripe_payment_intent_id, operation_id, owner_user_id,
    amount_sen, currency, is_live, first_event_id
  ) VALUES (
    p_session_id, p_payment_intent_id, p_operation_id, p_owner_user_id,
    p_amount_sen, upper(p_currency), p_is_live, p_event_id
  );

  v_ledger_exists := false;
  IF p_payment_intent_id IS NOT NULL THEN
    SELECT * INTO v_ledger
      FROM public.wallet_transactions
     WHERE stripe_ref = p_payment_intent_id AND type = 'topup'
       AND bucket = 'topup' AND direction = 'credit'
     LIMIT 1 FOR UPDATE;
    IF FOUND THEN
      IF v_ledger.user_id IS DISTINCT FROM p_owner_user_id
         OR v_ledger.amount_sen IS DISTINCT FROM p_amount_sen THEN
        RAISE EXCEPTION 'wallet_topup_payment_ledger_mismatch';
      END IF;
      v_ledger_exists := true;
    END IF;
  END IF;
  IF NOT v_ledger_exists THEN
    SELECT EXISTS (
      SELECT 1 FROM public.wallet_transactions WHERE stripe_event_id = p_event_id
    ) INTO v_ledger_exists;
  END IF;
  IF NOT v_ledger_exists THEN
    PERFORM public.credit_topup(p_owner_user_id, p_amount_sen, p_event_id, p_payment_intent_id);
  END IF;

  IF p_operation_id IS NOT NULL THEN
    UPDATE app_private.wallet_topup_operations
       SET stripe_session_id = p_session_id,
           stripe_payment_intent_id = p_payment_intent_id,
           checkout_url = NULL,
           state = 'credited',
           reconciliation_required = false,
           email_state = CASE WHEN v_ledger_exists THEN email_state ELSE 'pending' END,
           updated_at = clock_timestamp()
     WHERE id = p_operation_id;
  END IF;
  RETURN jsonb_build_object('credited', NOT v_ledger_exists, 'alreadyProcessed', v_ledger_exists);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.claim_wallet_topup_reconciliation(
  p_limit integer,
  p_lease_seconds integer
) RETURNS SETOF jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100
     OR p_lease_seconds IS NULL OR p_lease_seconds < 30 OR p_lease_seconds > 1800 THEN
    RAISE EXCEPTION 'wallet_topup_reconcile_bounds_invalid';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT id
      FROM app_private.wallet_topup_operations
     WHERE (state IN ('creating', 'open', 'checking', 'paid_pending_credit')
            OR (reconciliation_required = true AND state IN ('cancelled', 'expired', 'failed'))
            OR email_state = 'pending')
       AND coalesce(reconcile_lease_expires_at, '-infinity'::timestamptz) <= clock_timestamp()
       AND coalesce(last_provider_check_at, '-infinity'::timestamptz) < clock_timestamp() - interval '1 minute'
     ORDER BY coalesce(last_provider_check_at, created_at), created_at
     LIMIT p_limit
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE app_private.wallet_topup_operations o
       SET reconcile_lease_token = gen_random_uuid(),
           reconcile_lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds),
           last_provider_check_at = clock_timestamp(),
           updated_at = clock_timestamp()
      FROM due
     WHERE o.id = due.id
     RETURNING o.*
  )
  SELECT to_jsonb(c) FROM claimed c;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.finish_wallet_topup_reconciliation(
  p_operation_id uuid,
  p_lease_token uuid,
  p_state text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
BEGIN
  UPDATE app_private.wallet_topup_operations
     SET state = CASE
           WHEN state = 'credited' OR p_state IS NULL OR p_state = 'terminal_confirmed' THEN state
           ELSE p_state
         END,
         reconciliation_required = CASE
           WHEN p_state = 'terminal_confirmed' THEN false
           ELSE reconciliation_required
         END,
         reconcile_lease_token = NULL,
         reconcile_lease_expires_at = NULL,
         updated_at = clock_timestamp()
   WHERE id = p_operation_id
     AND reconcile_lease_token = p_lease_token
     AND reconcile_lease_expires_at > clock_timestamp()
     AND (p_state IS NULL OR p_state IN ('open', 'checking', 'paid_pending_credit', 'credited', 'expired', 'cancelled', 'failed', 'terminal_confirmed'))
    AND (p_state IS DISTINCT FROM 'terminal_confirmed' OR (state IN ('cancelled', 'expired', 'failed') AND reconciliation_required));
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION app_private.record_wallet_topup_session(uuid, uuid, text, text, timestamptz),
  app_private.apply_wallet_topup_payment(uuid, uuid, text, text, bigint, text, boolean, boolean, text, text),
  app_private.claim_wallet_topup_reconciliation(integer, integer),
  app_private.finish_wallet_topup_reconciliation(uuid, uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION app_private.record_wallet_topup_session(uuid, uuid, text, text, timestamptz),
  app_private.apply_wallet_topup_payment(uuid, uuid, text, text, bigint, text, boolean, boolean, text, text),
  app_private.claim_wallet_topup_reconciliation(integer, integer),
  app_private.finish_wallet_topup_reconciliation(uuid, uuid, text)
TO service_role;
