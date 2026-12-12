-- Staff sign-in and step-up: password + authenticator code replace passkeys.
--
-- A verified staff session is now a password-started session that also has an
-- authenticator (TOTP) claim at or after the password, within 12 hours. Money
-- and permission actions keep their existing single-use, 2-minute, binding-
-- checked proofs; only the evidence behind a proof changes from a passkey
-- assertion to a server-checked password + code ("password_totp").
--
-- Passkey tables and rows are kept (not dropped) so this can be undone; the
-- passkey RPCs are revoked so an old passkey proof can no longer authorise
-- anything. `staff_passkey_status()` keeps its name for app compatibility and
-- now reports the password + code state through `staff_session_verified`.

ALTER TABLE app_private.staff_session_assurance
  ALTER COLUMN credential_id DROP NOT NULL,
  ADD COLUMN method text NOT NULL DEFAULT 'passkey' CHECK (method IN ('passkey','password_totp'));
ALTER TABLE app_private.withdrawal_authorization_proofs
  ALTER COLUMN credential_id DROP NOT NULL,
  ADD COLUMN method text NOT NULL DEFAULT 'passkey' CHECK (method IN ('passkey','password_totp'));
ALTER TABLE app_private.staff_jit_activation_proofs
  ALTER COLUMN credential_id DROP NOT NULL,
  ADD COLUMN method text NOT NULL DEFAULT 'passkey' CHECK (method IN ('passkey','password_totp'));

-- All 15 functions wrapped with staff_authority_assurance() follow this definition.
CREATE OR REPLACE FUNCTION app_private.staff_session_verified(p_user_id uuid, p_session_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT app_private.staff_password_session(p_user_id,p_session_id) AND EXISTS (
    SELECT 1 FROM auth.mfa_amr_claims pw
    JOIN auth.mfa_amr_claims code ON code.session_id = pw.session_id AND code.authentication_method = 'totp'
    WHERE pw.session_id = p_session_id AND pw.authentication_method = 'password'
      AND code.updated_at >= pw.updated_at AND pw.updated_at > now() - INTERVAL '12 hours');
$$;

CREATE OR REPLACE FUNCTION app_private.require_staff_jit_admin()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor uuid:=auth.uid(); v_session uuid:=NULLIF(auth.jwt()->>'session_id','')::uuid;
BEGIN
  IF auth.role()<>'authenticated' OR v_actor IS NULL OR auth.jwt()->>'aal'<>'aal2' OR v_session IS NULL
    OR NOT public.is_active_global_staff_super_admin(v_actor)
    OR NOT app_private.staff_session_verified(v_actor,v_session)
    OR NOT EXISTS (SELECT 1 FROM app_private.staff_session_assurance assurance_row
      WHERE assurance_row.user_id=v_actor AND assurance_row.session_id=v_session AND assurance_row.method='password_totp'
        AND assurance_row.verified_at>statement_timestamp()-interval '2 minutes'
        AND assurance_row.expires_at>statement_timestamp()) THEN
    RAISE EXCEPTION 'staff_jit_admin_assurance_required';
  END IF;
  RETURN v_actor;
END; $$;

CREATE OR REPLACE FUNCTION app_private.activate_staff_jit_access(p_request_id uuid, p_proof_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor uuid:=auth.uid(); v_session uuid:=NULLIF(auth.jwt()->>'session_id','')::uuid; v_row app_private.staff_jit_requests%ROWTYPE; v_proof app_private.staff_jit_activation_proofs%ROWTYPE; v_now timestamptz:=statement_timestamp(); v_session_end timestamptz;
BEGIN
  IF auth.role()<>'authenticated' OR v_actor IS NULL OR auth.jwt()->>'aal'<>'aal2' OR v_session IS NULL THEN RAISE EXCEPTION 'staff_jit_aal2_required'; END IF;
  SELECT * INTO v_row FROM app_private.staff_jit_requests WHERE id=p_request_id AND user_id=v_actor FOR UPDATE;
  IF NOT FOUND OR v_row.state<>'approved' OR v_row.activation_expires_at<=v_now THEN RAISE EXCEPTION 'staff_jit_request_unavailable'; END IF;
  IF NOT app_private.staff_jit_request_is_current(v_row.id) THEN RAISE EXCEPTION 'staff_jit_ineligible'; END IF;
  SELECT * INTO v_proof FROM app_private.staff_jit_activation_proofs WHERE id=p_proof_id AND request_id=v_row.id
    AND user_id=v_actor AND session_id=v_session AND request_version=v_row.version AND consumed_at IS NULL AND expires_at>v_now
    AND method='password_totp' FOR UPDATE;
  IF NOT FOUND OR NOT app_private.staff_session_verified(v_actor,v_session) THEN RAISE EXCEPTION 'staff_jit_passkey_required'; END IF;
  SELECT s.not_after INTO v_session_end FROM auth.sessions s WHERE s.id=v_session AND s.user_id=v_actor AND (s.not_after IS NULL OR s.not_after>v_now);
  IF NOT FOUND THEN RAISE EXCEPTION 'staff_jit_session_invalid'; END IF;
  UPDATE app_private.staff_jit_activation_proofs SET consumed_at=v_now WHERE id=v_proof.id;
  UPDATE app_private.staff_jit_requests SET state='active',session_id=v_session,activated_at=v_now,
    expires_at=CASE WHEN v_session_end IS NULL THEN v_now+make_interval(mins=>v_row.duration_minutes)
      ELSE least(v_now+make_interval(mins=>v_row.duration_minutes),v_session_end) END,version=version+1,updated_at=v_now
    WHERE id=v_row.id RETURNING * INTO v_row;
  INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id,after_data,note)
    VALUES(v_actor,'staff.jit.activated','staff_jit_request',v_row.id,jsonb_build_object('permissionKey',v_row.permission_key,'expiresAt',v_row.expires_at),'Password and code verified JIT activation');
  RETURN app_private.staff_jit_request_response(v_row);
END; $$;

CREATE OR REPLACE FUNCTION public.authorize_staff_withdrawal_action(p_withdrawal_id uuid, p_action text, p_payload jsonb, p_proof_id uuid,
  p_ip inet DEFAULT NULL::inet, p_actor_id uuid DEFAULT NULL::uuid, p_session_id uuid DEFAULT NULL::uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor uuid; v_session uuid; v_binding jsonb; v_proof app_private.withdrawal_authorization_proofs%ROWTYPE; v_result jsonb;
BEGIN
  IF auth.role()='authenticated' THEN
    v_actor:=auth.uid(); v_session:=NULLIF(auth.jwt()->>'session_id','')::uuid;
    IF p_actor_id IS NOT NULL OR p_session_id IS NOT NULL THEN RAISE EXCEPTION 'actor_override_forbidden'; END IF;
  ELSIF auth.role()='service_role' AND p_action='retry-payout' THEN
    v_actor:=p_actor_id; v_session:=p_session_id;
  ELSE RAISE EXCEPTION 'authenticated_actor_required'; END IF;
  IF NOT app_private.staff_session_verified(v_actor,v_session) THEN RAISE EXCEPTION 'staff_verification_required'; END IF;
  -- Locks the request before checking the immutable financial snapshot.
  v_binding:=app_private.staff_withdrawal_binding(v_actor,p_action,p_withdrawal_id,p_payload);
  SELECT * INTO v_proof FROM app_private.withdrawal_authorization_proofs
    WHERE id=p_proof_id AND user_id=v_actor AND session_id=v_session AND expires_at>now() AND consumed_at IS NULL
      AND method='password_totp' FOR UPDATE;
  IF NOT FOUND OR v_proof.binding IS DISTINCT FROM v_binding THEN RAISE EXCEPTION 'proof_required'; END IF;
  UPDATE app_private.withdrawal_authorization_proofs SET consumed_at=now() WHERE id=v_proof.id;
  IF p_action='approve' THEN
    v_result:=app_private.approve_wallet_withdrawal(p_withdrawal_id,p_payload->>'note',p_ip,p_payload->>'reasonCategory');
  ELSIF p_action='fraud-override' THEN
    v_result:=app_private.override_withdrawal_risk(p_withdrawal_id,p_payload->>'reason',p_ip);
  ELSIF p_action='retry-payout' AND auth.role()='service_role' THEN
    v_result:=public.record_withdrawal_payout_retry(p_withdrawal_id,v_actor,p_payload->>'note',p_ip,p_payload->>'reasonCategory');
  ELSE RAISE EXCEPTION 'invalid_action'; END IF;
  RETURN v_result;
END; $$;

-- Service-only password re-check for step-ups. Called only after the
-- authenticator code passed, so each guess also needs a valid fresh code;
-- five failures in 15 minutes block further checks. Never raises on a wrong
-- password, so the attempt record is kept.
CREATE FUNCTION public.staff_password_matches(p_user_id uuid, p_password text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_hash text; v_ok boolean;
BEGIN
  PERFORM app_private.staff_passkey_service();
  PERFORM 1 FROM auth.users WHERE id=p_user_id FOR UPDATE;
  IF (SELECT count(*) FROM public.audit_logs WHERE actor_id=p_user_id AND action='staff.step_up_password_failed'
      AND created_at>now()-INTERVAL '15 minutes')>=5 THEN RAISE EXCEPTION 'step_up_rate_limited'; END IF;
  SELECT encrypted_password INTO v_hash FROM auth.users WHERE id=p_user_id;
  v_ok := coalesce(v_hash,'')<>'' AND extensions.crypt(p_password, v_hash)=v_hash;
  IF NOT v_ok THEN
    INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id) VALUES(p_user_id,'staff.step_up_password_failed','user',p_user_id);
  END IF;
  RETURN v_ok;
END; $$;

-- Service-only: records a passed password + code step-up and, for money and
-- JIT actions, issues the same bound 2-minute single-use proof as before.
CREATE FUNCTION public.record_staff_step_up(p_user_id uuid, p_session_id uuid, p_operation text,
  p_withdrawal_id uuid DEFAULT NULL, p_payload jsonb DEFAULT '{}'::jsonb, p_expected_version text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_binding jsonb; v_proof uuid; v_row app_private.staff_jit_requests%ROWTYPE; v_now timestamptz:=statement_timestamp();
BEGIN
  PERFORM app_private.staff_passkey_service();
  PERFORM 1 FROM auth.users WHERE id=p_user_id FOR UPDATE;
  IF NOT app_private.staff_session_verified(p_user_id,p_session_id) THEN RAISE EXCEPTION 'staff_verification_required'; END IF;
  DELETE FROM app_private.withdrawal_authorization_proofs WHERE user_id=p_user_id AND expires_at<v_now-INTERVAL '1 day';
  DELETE FROM app_private.staff_jit_activation_proofs WHERE user_id=p_user_id AND expires_at<v_now-INTERVAL '1 day';
  IF p_operation IN ('approve','retry-payout','fraud-override') THEN
    v_binding:=app_private.staff_withdrawal_binding(p_user_id,p_operation,p_withdrawal_id,p_payload);
    IF p_expected_version IS DISTINCT FROM md5((v_binding-'action'-'payload')::text) THEN RAISE EXCEPTION 'withdrawal_changed'; END IF;
  ELSIF p_operation='jit-activate' THEN
    SELECT * INTO v_row FROM app_private.staff_jit_requests WHERE id=(p_payload->>'requestId')::uuid AND user_id=p_user_id
      AND version=(p_payload->>'requestVersion')::bigint AND state='approved' AND activation_expires_at>v_now FOR UPDATE;
    IF NOT FOUND OR NOT app_private.staff_jit_request_is_current(v_row.id) THEN RAISE EXCEPTION 'staff_jit_request_unavailable'; END IF;
  ELSIF p_operation<>'manage' THEN RAISE EXCEPTION 'invalid_operation';
  END IF;
  INSERT INTO app_private.staff_session_assurance(session_id,user_id,credential_id,method,verified_at,expires_at)
    VALUES(p_session_id,p_user_id,NULL,'password_totp',v_now,v_now+INTERVAL '12 hours')
    ON CONFLICT(session_id) DO UPDATE SET credential_id=NULL,method='password_totp',verified_at=v_now,expires_at=v_now+INTERVAL '12 hours';
  IF v_binding IS NOT NULL THEN
    INSERT INTO app_private.withdrawal_authorization_proofs(user_id,session_id,credential_id,method,binding)
      VALUES(p_user_id,p_session_id,NULL,'password_totp',v_binding) RETURNING id INTO v_proof;
  ELSIF p_operation='jit-activate' THEN
    INSERT INTO app_private.staff_jit_activation_proofs(request_id,user_id,session_id,request_version,credential_id,method)
      VALUES(v_row.id,p_user_id,p_session_id,v_row.version,NULL,'password_totp') RETURNING id INTO v_proof;
  END IF;
  INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id,after_data)
    VALUES(p_user_id,'staff.step_up_'||p_operation,'user',p_user_id,jsonb_build_object('proofId',v_proof));
  RETURN jsonb_build_object('proofId',v_proof);
END; $$;

REVOKE ALL ON FUNCTION public.staff_password_matches(uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_staff_step_up(uuid,uuid,text,uuid,jsonb,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_password_matches(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_staff_step_up(uuid,uuid,text,uuid,jsonb,text) TO service_role;

-- Passkey RPCs stay defined (for undo) but nobody may call them.
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('begin_staff_passkey_challenge','claim_staff_passkey_challenge',
      'finish_staff_passkey_challenge','begin_staff_jit_passkey_challenge','finish_staff_jit_passkey_challenge',
      'issue_staff_passkey_enrollment_grant','revoke_staff_passkey_credential','staff_passkey_credentials')
  LOOP EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f.signature); END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
