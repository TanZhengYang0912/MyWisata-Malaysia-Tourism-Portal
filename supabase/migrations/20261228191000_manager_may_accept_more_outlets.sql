-- An email that already manages an outlet can accept another one, also of another shop. Everything
-- else stays: the invited email must match, and an outlet has at most one manager.
-- Apply it after the shop picker is deployed: the code before it cannot show a second shop.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app_private.accept_outlet_manager_invitation(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id      UUID := auth.uid();
  v_user_email   TEXT;
  v_outlet_id    UUID;
  v_invitation   public.outlet_manager_invitations%ROWTYPE;
  v_role_id      INTEGER;
  v_vendor_ok    BOOLEAN;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  SELECT outlet_id INTO v_outlet_id
  FROM public.outlet_manager_invitations WHERE token_hash = p_token_hash;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_invitation';
  END IF;

  -- Match invitation creation's lock order so acceptance and replacement serialize.
  PERFORM 1 FROM public.outlets WHERE id = v_outlet_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'vendor_or_outlet_unavailable';
  END IF;

  SELECT * INTO v_invitation
  FROM public.outlet_manager_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_invitation';
  END IF;
  IF v_invitation.status <> 'pending' THEN
    RAISE EXCEPTION 'invitation_not_pending';
  END IF;
  IF v_invitation.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'invitation_expired';
  END IF;

  -- One person may manage outlets of several vendors; the portal asks which one they work in.
  -- The user row lock makes two acceptances by the same person run one after the other.
  PERFORM 1 FROM public.users WHERE id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'email_mismatch'; END IF;
  SELECT email INTO v_user_email FROM auth.users
  WHERE id = v_user_id AND email_confirmed_at IS NOT NULL;
  IF v_user_email IS NULL OR lower(trim(v_user_email)) <> lower(trim(v_invitation.invited_email)) THEN
    RAISE EXCEPTION 'email_mismatch';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.outlets o
    JOIN public.vendors v ON v.id = o.vendor_id
    WHERE o.id = v_invitation.outlet_id
      AND o.vendor_id = v_invitation.vendor_id
      AND v.status = 'approved'
  ) INTO v_vendor_ok;
  IF NOT v_vendor_ok THEN
    RAISE EXCEPTION 'vendor_or_outlet_unavailable';
  END IF;

  IF EXISTS (SELECT 1 FROM public.outlet_managers WHERE outlet_id = v_invitation.outlet_id) THEN
    RAISE EXCEPTION 'outlet_already_assigned';
  END IF;

  SELECT id INTO v_role_id FROM public.roles WHERE name = 'outlet_manager';
  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'outlet_manager_role_missing';
  END IF;

  INSERT INTO public.outlet_managers (user_id, outlet_id)
  VALUES (v_user_id, v_invitation.outlet_id);

  INSERT INTO public.user_roles (user_id, role_id, vendor_id, outlet_id)
  VALUES (v_user_id, v_role_id, v_invitation.vendor_id, v_invitation.outlet_id)
  ON CONFLICT DO NOTHING;

  UPDATE public.outlet_manager_invitations
  SET status = 'accepted', accepted_by = v_user_id, accepted_at = NOW()
  WHERE id = v_invitation.id;

  RETURN jsonb_build_object(
    'invitation_id', v_invitation.id,
    'vendor_id', v_invitation.vendor_id,
    'outlet_id', v_invitation.outlet_id,
    'user_id', v_user_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION app_private.accept_outlet_manager_invitation(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.accept_outlet_manager_invitation(text) TO authenticated, service_role;
