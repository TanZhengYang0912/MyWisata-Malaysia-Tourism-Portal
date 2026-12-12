-- Staff passwords are stored in Supabase as a keyed version made by the server
-- (HMAC of the typed password with a server-only secret), so the typed password
-- is useless if sent straight to Supabase's sign-in endpoint. Accounts still
-- holding a typed password (existing staff, new invitations, password resets,
-- seeds) are converted here at their next staff sign-in.
-- Only for active staff accounts; service_role only; returns false otherwise.
-- Plan: Docs/plans/2026-12-12-2345-staff-password-key-and-idle-timeout.md
-- Undo: DROP FUNCTION public.staff_password_upgrade(text, text, text);

CREATE FUNCTION public.staff_password_upgrade(p_email text, p_password text, p_new_password text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_user uuid; v_hash text;
BEGIN
  PERFORM app_private.staff_passkey_service();
  IF coalesce(p_password, '') = '' OR length(coalesce(p_new_password, '')) < 32 THEN RETURN false; END IF;
  SELECT id, encrypted_password INTO v_user, v_hash FROM auth.users
    WHERE lower(email) = lower(trim(p_email)) LIMIT 1 FOR UPDATE;
  IF v_user IS NULL OR NOT app_private.staff_passkey_account(v_user)
     OR coalesce(v_hash, '') = '' OR extensions.crypt(p_password, v_hash) <> v_hash THEN RETURN false; END IF;
  UPDATE auth.users SET encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10)),
    updated_at = now() WHERE id = v_user;
  RETURN true;
END; $$;

REVOKE ALL ON FUNCTION public.staff_password_upgrade(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_password_upgrade(text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
