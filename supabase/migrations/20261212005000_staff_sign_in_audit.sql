-- Staff sign-in outcomes from /api/auth/staff-sign-in go to the Access Control
-- audit log (replacing the old staff.passkey_login entries).
-- Only active staff accounts are logged, so random emails can't fill the log,
-- and the function returns nothing either way, so it reveals no accounts.
-- Plan: Docs/plans/2026-12-11-2348-staff-password-plus-code-login.md

CREATE FUNCTION public.record_staff_sign_in(p_email text, p_outcome text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_user uuid; v_action text;
BEGIN
  PERFORM app_private.staff_passkey_service();
  v_action := CASE p_outcome WHEN 'success' THEN 'staff.login' WHEN 'setup' THEN 'staff.login_setup'
    WHEN 'failed' THEN 'staff.login_failed' WHEN 'rate_limited' THEN 'staff.login_rate_limited' END;
  IF v_action IS NULL THEN RAISE EXCEPTION 'invalid_outcome'; END IF;
  SELECT id INTO v_user FROM auth.users WHERE lower(email)=lower(trim(p_email)) LIMIT 1;
  IF v_user IS NULL OR NOT app_private.staff_passkey_account(v_user) THEN RETURN; END IF;
  -- Blocked attempts can repeat without limit; keep one entry per 15 minutes.
  IF v_action='staff.login_rate_limited' AND EXISTS (SELECT 1 FROM public.audit_logs
      WHERE actor_id=v_user AND action=v_action AND created_at>now()-INTERVAL '15 minutes') THEN RETURN; END IF;
  INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id) VALUES(v_user,v_action,'user',v_user);
END; $$;

REVOKE ALL ON FUNCTION public.record_staff_sign_in(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_staff_sign_in(text,text) TO service_role;

NOTIFY pgrst, 'reload schema';
