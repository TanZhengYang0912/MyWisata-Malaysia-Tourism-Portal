-- Allow password+TOTP step-up proof issuance for manual reconcile-payout actions.
CREATE OR REPLACE FUNCTION public.record_staff_step_up(
  p_user_id uuid,
  p_session_id uuid,
  p_operation text,
  p_withdrawal_id uuid DEFAULT NULL::uuid,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_expected_version text DEFAULT NULL::text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_binding jsonb;
  v_proof uuid;
  v_row app_private.staff_jit_requests%ROWTYPE;
  v_now timestamptz := statement_timestamp();
BEGIN
  PERFORM app_private.staff_passkey_service();
  PERFORM 1 FROM auth.users WHERE id = p_user_id FOR UPDATE;
  IF NOT app_private.staff_session_verified(p_user_id, p_session_id) THEN
    RAISE EXCEPTION 'staff_verification_required';
  END IF;
  DELETE FROM app_private.withdrawal_authorization_proofs WHERE user_id = p_user_id AND expires_at < v_now - INTERVAL '1 day';
  DELETE FROM app_private.staff_jit_activation_proofs WHERE user_id = p_user_id AND expires_at < v_now - INTERVAL '1 day';
  IF p_operation IN ('approve', 'retry-payout', 'fraud-override', 'reconcile-payout') THEN
    v_binding := app_private.staff_withdrawal_binding(p_user_id, p_operation, p_withdrawal_id, p_payload);
    IF p_expected_version IS DISTINCT FROM md5((v_binding - 'action' - 'payload')::text) THEN
      RAISE EXCEPTION 'withdrawal_changed';
    END IF;
  ELSIF p_operation = 'jit-activate' THEN
    SELECT * INTO v_row FROM app_private.staff_jit_requests
     WHERE id = (p_payload->>'requestId')::uuid AND user_id = p_user_id
       AND version = (p_payload->>'requestVersion')::bigint AND state = 'approved' AND activation_expires_at > v_now
     FOR UPDATE;
    IF NOT FOUND OR NOT app_private.staff_jit_request_is_current(v_row.id) THEN
      RAISE EXCEPTION 'staff_jit_request_unavailable';
    END IF;
  ELSIF p_operation <> 'manage' THEN
    RAISE EXCEPTION 'invalid_operation';
  END IF;
  INSERT INTO app_private.staff_session_assurance(session_id, user_id, credential_id, method, verified_at, expires_at)
    VALUES (p_session_id, p_user_id, NULL, 'password_totp', v_now, v_now + INTERVAL '12 hours')
    ON CONFLICT (session_id) DO UPDATE SET credential_id = NULL, method = 'password_totp', verified_at = v_now, expires_at = v_now + INTERVAL '12 hours';
  IF v_binding IS NOT NULL THEN
    INSERT INTO app_private.withdrawal_authorization_proofs(user_id, session_id, credential_id, method, binding)
      VALUES (p_user_id, p_session_id, NULL, 'password_totp', v_binding) RETURNING id INTO v_proof;
  ELSIF p_operation = 'jit-activate' THEN
    INSERT INTO app_private.staff_jit_activation_proofs(request_id, user_id, session_id, request_version, credential_id, method)
      VALUES (v_row.id, p_user_id, p_session_id, v_row.version, NULL, 'password_totp') RETURNING id INTO v_proof;
  END IF;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data)
    VALUES (p_user_id, 'staff.step_up_' || p_operation, 'user', p_user_id, jsonb_build_object('proofId', v_proof));
  RETURN jsonb_build_object('proofId', v_proof);
END;
$function$;

REVOKE ALL ON FUNCTION public.record_staff_step_up(uuid, uuid, text, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_staff_step_up(uuid, uuid, text, uuid, jsonb, text) TO service_role;
