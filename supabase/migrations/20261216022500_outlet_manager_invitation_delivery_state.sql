ALTER TABLE public.outlet_manager_invitations
  ADD COLUMN email_delivery_status TEXT NOT NULL DEFAULT 'untracked'
    CHECK (email_delivery_status IN ('untracked', 'sending', 'sent', 'unconfirmed')),
  ADD COLUMN email_delivery_started_at TIMESTAMPTZ,
  ADD COLUMN email_sent_at TIMESTAMPTZ;

CREATE FUNCTION public.issue_outlet_manager_invitation(
  p_vendor_id UUID, p_outlet_id UUID, p_actor_id UUID, p_email TEXT,
  p_token_hash TEXT, p_expected_invitation_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_outlet public.outlets%ROWTYPE;
  v_invitation public.outlet_manager_invitations%ROWTYPE;
  v_now TIMESTAMPTZ;
BEGIN
  SELECT o.* INTO v_outlet
    FROM public.outlets o
    WHERE o.id = p_outlet_id AND o.vendor_id = p_vendor_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'INVALID_OUTLET');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.id = p_vendor_id
      AND v.owner_id = p_actor_id AND v.status = 'approved' AND v.kind::text <> 'event'
  ) THEN
    RETURN jsonb_build_object('outcome', 'FORBIDDEN');
  END IF;

  IF EXISTS (SELECT 1 FROM public.outlet_managers WHERE outlet_id = p_outlet_id) THEN
    RETURN jsonb_build_object('outcome', 'OUTLET_ALREADY_ASSIGNED');
  END IF;

  v_now := clock_timestamp();
  SELECT * INTO v_invitation FROM public.outlet_manager_invitations
    WHERE outlet_id = p_outlet_id AND status = 'pending' FOR UPDATE;

  IF FOUND AND v_invitation.expires_at > v_now THEN
    IF v_invitation.id IS DISTINCT FROM p_expected_invitation_id
      OR (v_invitation.email_delivery_status = 'sending'
        AND v_invitation.email_delivery_started_at > v_now - INTERVAL '2 minutes') THEN
      RETURN jsonb_build_object(
        'outcome', 'INVITATION_PENDING', 'id', v_invitation.id,
        'invitedEmail', v_invitation.invited_email, 'expiresAt', v_invitation.expires_at,
        'emailDeliveryStatus', CASE WHEN v_invitation.email_delivery_status = 'sending'
          AND v_invitation.email_delivery_started_at <= v_now - INTERVAL '2 minutes'
          THEN 'unconfirmed' ELSE v_invitation.email_delivery_status END
      );
    END IF;
    UPDATE public.outlet_manager_invitations SET status = 'revoked' WHERE id = v_invitation.id;
  ELSE
    IF p_expected_invitation_id IS NOT NULL THEN
      RETURN jsonb_build_object('outcome', 'INVITATION_CHANGED');
    END IF;
    IF v_invitation.id IS NOT NULL THEN
      UPDATE public.outlet_manager_invitations SET status = 'expired' WHERE id = v_invitation.id;
    END IF;
  END IF;

  INSERT INTO public.outlet_manager_invitations (
    vendor_id, outlet_id, invited_email, invited_by, token_hash, expires_at,
    email_delivery_status, email_delivery_started_at
  ) VALUES (
    p_vendor_id, p_outlet_id, p_email, p_actor_id, p_token_hash, v_now + INTERVAL '7 days',
    'sending', v_now
  ) RETURNING * INTO v_invitation;

  RETURN jsonb_build_object(
    'outcome', 'created', 'id', v_invitation.id, 'expiresAt', v_invitation.expires_at,
    'outlet', jsonb_build_object('id', v_outlet.id, 'name', v_outlet.name,
      'city', v_outlet.city, 'state', v_outlet.state)
  );
END;
$$;

CREATE FUNCTION public.finish_outlet_manager_invitation_email(
  p_invitation_id UUID, p_token_hash TEXT, p_sent BOOLEAN
) RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.outlet_manager_invitations
  SET email_delivery_status = CASE WHEN p_sent THEN 'sent' ELSE 'unconfirmed' END,
      email_sent_at = CASE WHEN p_sent THEN clock_timestamp() ELSE NULL END
  WHERE id = p_invitation_id AND token_hash = p_token_hash
    AND status = 'pending' AND email_delivery_status = 'sending';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_outlet_manager_invitation(UUID, UUID, UUID, TEXT, TEXT, UUID),
  public.finish_outlet_manager_invitation_email(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_outlet_manager_invitation(UUID, UUID, UUID, TEXT, TEXT, UUID),
  public.finish_outlet_manager_invitation_email(UUID, TEXT, BOOLEAN) TO service_role;

CREATE OR REPLACE FUNCTION app_private.accept_outlet_manager_invitation(p_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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

  -- The canonical schema has a composite assignment key and historical users
  -- may manage several outlets. Serialize new grants without rewriting history.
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

  IF EXISTS (SELECT 1 FROM public.outlet_managers WHERE user_id = v_user_id) THEN
    RAISE EXCEPTION 'manager_already_assigned';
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
$$;

REVOKE ALL ON FUNCTION app_private.accept_outlet_manager_invitation(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.accept_outlet_manager_invitation(TEXT) TO authenticated, service_role;
-- Legacy direct assignment and removal use the same locks as invitation acceptance.
-- Keep historical multi-outlet assignments; serialize new assignments by recipient.
CREATE FUNCTION public.assign_existing_outlet_manager(
  p_vendor_id UUID, p_outlet_id UUID, p_actor_id UUID, p_user_id UUID
) RETURNS TEXT
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role_id INTEGER;
  v_new_assignment BOOLEAN;
BEGIN
  PERFORM 1 FROM public.outlets o JOIN public.vendors v ON v.id = o.vendor_id
    WHERE o.id = p_outlet_id AND v.id = p_vendor_id AND v.owner_id = p_actor_id
      AND v.status = 'approved' AND v.kind <> 'event'
    FOR UPDATE OF o;
  IF NOT FOUND THEN RETURN 'INVALID_OUTLET'; END IF;

  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'FORBIDDEN'; END IF;

  SELECT id INTO v_role_id FROM public.roles WHERE name = 'outlet_manager';
  IF NOT FOUND THEN RETURN 'DB_ERROR'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_user_id
      AND role_id = v_role_id AND vendor_id = p_vendor_id
  ) THEN RETURN 'FORBIDDEN'; END IF;

  IF EXISTS (SELECT 1 FROM public.outlet_managers WHERE outlet_id = p_outlet_id AND user_id <> p_user_id)
    OR EXISTS (SELECT 1 FROM public.outlet_managers WHERE user_id = p_user_id AND outlet_id <> p_outlet_id) THEN
    RETURN 'CONFLICT';
  END IF;

  INSERT INTO public.outlet_managers (outlet_id, user_id)
  VALUES (p_outlet_id, p_user_id) ON CONFLICT (outlet_id, user_id) DO NOTHING;
  v_new_assignment := FOUND;

  INSERT INTO public.user_roles (user_id, role_id, vendor_id, outlet_id)
  VALUES (p_user_id, v_role_id, p_vendor_id, p_outlet_id) ON CONFLICT DO NOTHING;

  UPDATE public.outlet_manager_invitations SET status = 'revoked'
  WHERE outlet_id = p_outlet_id AND status = 'pending';
  RETURN CASE WHEN v_new_assignment THEN 'assigned' ELSE 'unchanged' END;
END;
$$;

CREATE FUNCTION public.remove_existing_outlet_manager(
  p_vendor_id UUID, p_outlet_id UUID, p_actor_id UUID, p_user_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := p_user_id;
  v_candidates UUID[];
BEGIN
  PERFORM 1 FROM public.outlets o JOIN public.vendors v ON v.id = o.vendor_id
    WHERE o.id = p_outlet_id AND v.id = p_vendor_id AND v.owner_id = p_actor_id AND v.kind <> 'event'
    FOR UPDATE OF o;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'INVALID_OUTLET'); END IF;

  IF v_user_id IS NULL THEN
    SELECT ARRAY(SELECT user_id FROM public.outlet_managers WHERE outlet_id = p_outlet_id LIMIT 2)
      INTO v_candidates;
    IF cardinality(v_candidates) > 1 THEN
      RETURN jsonb_build_object('outcome', 'MANAGER_REQUIRED');
    END IF;
    v_user_id := v_candidates[1];
  END IF;

  PERFORM 1 FROM public.users WHERE id = v_user_id FOR UPDATE;
  DELETE FROM public.outlet_managers WHERE outlet_id = p_outlet_id AND user_id = v_user_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'NOT_FOUND'); END IF;

  DELETE FROM public.user_roles ur USING public.roles r
  WHERE ur.user_id = v_user_id AND ur.outlet_id = p_outlet_id
    AND ur.vendor_id = p_vendor_id AND ur.role_id = r.id AND r.name = 'outlet_manager';
  -- Invalidate any invitation left over from assignments made before this migration.
  UPDATE public.outlet_manager_invitations SET status = 'revoked'
  WHERE outlet_id = p_outlet_id AND status = 'pending';

  RETURN jsonb_build_object('outcome', 'removed', 'userId', v_user_id);
END;
$$;

REVOKE ALL ON FUNCTION public.assign_existing_outlet_manager(UUID, UUID, UUID, UUID),
  public.remove_existing_outlet_manager(UUID, UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_existing_outlet_manager(UUID, UUID, UUID, UUID),
  public.remove_existing_outlet_manager(UUID, UUID, UUID, UUID) TO service_role;

NOTIFY pgrst, 'reload schema';
