-- Forward migration:
-- 1. Prevent late Stripe sessions.create responses from reactivating terminal
--    wallet_topup_operations rows (avoiding 23505 collisions against a newer
--    active operation) or downgrading paid_pending_credit back to open.
-- 2. Add a read-only, service_role-only step-up proof pre-check RPC so
--    POST /api/admin/withdrawals/[id]/reconcile-payout can verify the
--    password_totp proof BEFORE executing irreversible Stripe transfer
--    reversals or inserting payout_provider_events rows.

CREATE OR REPLACE FUNCTION app_private.record_wallet_topup_session(
  p_operation_id uuid,
  p_owner_user_id uuid,
  p_session_id text,
  p_checkout_url text,
  p_expires_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
DECLARE
  v_operation app_private.wallet_topup_operations%ROWTYPE;
BEGIN
  SELECT * INTO v_operation
    FROM app_private.wallet_topup_operations
   WHERE id = p_operation_id
     AND owner_user_id = p_owner_user_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'wallet_topup_operation_not_found';
  END IF;

  IF v_operation.stripe_session_id IS NOT NULL
     AND v_operation.stripe_session_id <> p_session_id THEN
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
           state = 'open',
           updated_at = clock_timestamp()
     WHERE id = p_operation_id;
  ELSE
    -- Preserve paid_pending_credit and terminal states (cancelled / expired / failed).
    -- Late responses still persist stripe_session_id with checkout_url = NULL so
    -- webhook/cron reconciliation can safely detect any payment without restoring
    -- a checkout link or colliding with wallet_topup_one_active_operation_per_owner_idx.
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
$function$;

REVOKE ALL ON FUNCTION app_private.record_wallet_topup_session(uuid, uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.verify_staff_withdrawal_proof(
  p_withdrawal_id uuid,
  p_action text,
  p_payload jsonb,
  p_proof_id uuid,
  p_actor_id uuid,
  p_session_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_binding jsonb;
  v_proof app_private.withdrawal_authorization_proofs%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  IF p_action NOT IN ('retry-payout', 'reconcile-payout') THEN
    RAISE EXCEPTION 'invalid_action';
  END IF;

  IF NOT app_private.staff_session_verified(p_actor_id, p_session_id) THEN
    RAISE EXCEPTION 'staff_verification_required';
  END IF;

  v_binding := app_private.staff_withdrawal_binding(p_actor_id, p_action, p_withdrawal_id, p_payload);

  SELECT * INTO v_proof
    FROM app_private.withdrawal_authorization_proofs
   WHERE id = p_proof_id
     AND user_id = p_actor_id
     AND session_id = p_session_id
     AND expires_at > now()
     AND consumed_at IS NULL
     AND method = 'password_totp';

  IF NOT FOUND OR v_proof.binding IS DISTINCT FROM v_binding THEN
    RAISE EXCEPTION 'proof_required';
  END IF;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.verify_staff_withdrawal_proof(uuid, text, jsonb, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_staff_withdrawal_proof(uuid, text, jsonb, uuid, uuid, uuid) TO service_role;
