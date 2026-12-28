-- Shop bans, as agreed on 2026-12-28.
--   * A ban freezes first. Stalls and paid event orders stay for 5 days, but no later than 1 day
--     before the event; with less than a day left, or once the event runs, they go at once.
--   * An approved shop that is asked for documents has 7 days, then it is banned.
--   * A banned shop's owner can appeal, send documents and hand over paid orders, but not withdraw.
-- The deadline is always computed from vendors.suspended_at, so there is no second copy to keep in step.
SET lock_timeout = '5s';

ALTER TABLE public.vendors ADD COLUMN suspended_at timestamptz;
UPDATE public.vendors SET suspended_at = updated_at WHERE status = 'suspended';
CREATE INDEX vendors_suspended_at_idx ON public.vendors (suspended_at) WHERE status = 'suspended';

-- Set only while staff wait for documents from an approved shop: this is what "open request" means.
ALTER TABLE public.vendor_onboarding_profiles ADD COLUMN information_due_at timestamptz;
CREATE INDEX vendor_onboarding_information_due_idx
  ON public.vendor_onboarding_profiles (information_due_at) WHERE status = 'needs_information' AND information_due_at IS NOT NULL;

-- A stall removed by a ban stays as history; the shop may apply to the same location again.
ALTER TABLE public.promotion_campaign_vendors ADD COLUMN released_by_suspension boolean NOT NULL DEFAULT false;
ALTER TABLE public.promotion_campaign_vendors DROP CONSTRAINT promotion_campaign_vendors_location_vendor_unique;
CREATE UNIQUE INDEX promotion_campaign_vendors_location_vendor_open_unique
  ON public.promotion_campaign_vendors (event_location_id, vendor_id) WHERE NOT released_by_suspension;

CREATE INDEX audit_logs_vendor_suspension_idx
  ON public.audit_logs (entity_id, created_at DESC) WHERE entity_type = 'vendor' AND action = 'vendor.suspended';

-- Hours, not days: the result must not depend on the session's time zone.
CREATE FUNCTION app_private.stall_release_at(p_suspended_at timestamptz, p_event_start timestamptz)
RETURNS timestamptz LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT greatest(p_suspended_at, least(p_suspended_at + interval '120 hours', p_event_start - interval '24 hours'));
$$;

-- Automatic refunds stop at the campaign start, so a later location of a running campaign counts as started.
CREATE FUNCTION app_private.stall_event_start(p_registration_id uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT least(c.starts_at, (l.starts_on + l.opens_at) AT TIME ZONE 'Asia/Kuala_Lumpur')
    FROM public.promotion_campaign_vendors r
    JOIN public.promotion_campaigns c ON c.id = r.campaign_id
    JOIN public.promotion_campaign_locations l ON l.id = r.event_location_id
   WHERE r.id = p_registration_id;
$$;

-- One lock order everywhere: campaigns by id, then the vendor row. Checkout takes the campaign first
-- and then needs a key-share lock on the vendor, so the other order could deadlock with it.
CREATE FUNCTION app_private.lock_vendor_campaigns(p_vendor_id uuid)
RETURNS uuid[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_campaign uuid;
  v_locked uuid[] := '{}';
BEGIN
  FOR v_campaign IN
    SELECT DISTINCT r.campaign_id FROM public.promotion_campaign_vendors r
     WHERE r.vendor_id = p_vendor_id AND r.status IN ('approved', 'pending')
     ORDER BY r.campaign_id
  LOOP
    PERFORM app_private.lock_event_campaign(v_campaign);
    v_locked := v_locked || v_campaign;
  END LOOP;
  RETURN v_locked;
END;
$$;

-- Removes the stalls of a banned shop whose time is up. The existing trigger on this table cancels
-- the orders and refunds them. The status is read again under the lock, so a ban that was lifted
-- a moment earlier wins.
CREATE FUNCTION app_private.release_suspended_stalls(p_vendor_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_locked uuid[];
  v_suspended_at timestamptz;
  v_stall record;
  v_count integer := 0;
BEGIN
  v_locked := app_private.lock_vendor_campaigns(p_vendor_id);
  SELECT v.suspended_at INTO v_suspended_at FROM public.vendors v
   WHERE v.id = p_vendor_id AND v.status = 'suspended' FOR NO KEY UPDATE;
  IF v_suspended_at IS NULL THEN RETURN 0; END IF;

  FOR v_stall IN
    SELECT r.id, r.status FROM public.promotion_campaign_vendors r
      JOIN public.promotion_campaign_locations l ON l.id = r.event_location_id
     WHERE r.vendor_id = p_vendor_id AND r.status = 'approved' AND l.status = 'active'
       -- A stall approved in another campaign meanwhile is left for the next run.
       AND r.campaign_id = ANY (v_locked)
       AND (l.ends_on + l.closes_at) AT TIME ZONE 'Asia/Kuala_Lumpur' > now()
       AND app_private.stall_release_at(v_suspended_at, app_private.stall_event_start(r.id)) <= now()
     ORDER BY r.id
  LOOP
    UPDATE public.promotion_campaign_vendors
       SET status = 'removed', released_by_suspension = true, closed_at = now(),
           closed_reason = 'This shop is suspended.', updated_at = now()
     WHERE id = v_stall.id;
    INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data, note)
    VALUES (NULL, 'promotion_campaign_vendor.released_by_suspension', 'promotion_campaign_vendor', v_stall.id,
      jsonb_build_object('status', v_stall.status), jsonb_build_object('status', 'removed'), 'This shop is suspended.');
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

-- The only place that bans a shop. A NULL actor means the system did it.
CREATE FUNCTION app_private.apply_vendor_suspension(p_vendor_id uuid, p_actor uuid, p_reason text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM app_private.lock_vendor_campaigns(p_vendor_id);
  UPDATE public.vendors SET status = 'suspended', suspended_at = now(), updated_at = now()
   WHERE id = p_vendor_id AND status = 'approved';
  IF NOT FOUND THEN RAISE EXCEPTION 'vendor_invalid_state'; END IF;
  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (p_actor, 'vendor.suspended', 'vendor', p_vendor_id,
    jsonb_build_object('status', 'approved'), jsonb_build_object('status', 'suspended'), left(btrim(p_reason), 500));
  RETURN app_private.release_suspended_stalls(p_vendor_id);
END;
$$;

-- One notice per active staff member who holds the permission, once per key. Service role only:
-- has_staff_permission answers false when a member asks about someone else.
CREATE FUNCTION app_private.notify_staff(p_permission text, p_type text, p_title text, p_body text, p_link text, p_key text, p_metadata jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.notifications (user_id, type, title, body, link, event_key, metadata)
  SELECT u.id, p_type, p_title, p_body, p_link, p_key || ':' || u.id::text, p_metadata
    FROM public.users u
   WHERE u.status = 'active'
     AND EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
                  WHERE ur.user_id = u.id AND ur.vendor_id IS NULL AND ur.outlet_id IS NULL AND r.name <> 'customer')
     AND app_private.has_staff_permission(u.id, p_permission)
  ON CONFLICT (event_key) DO NOTHING;
$$;

REVOKE ALL ON FUNCTION app_private.stall_release_at(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.stall_event_start(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.lock_vendor_campaigns(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.release_suspended_stalls(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.apply_vendor_suspension(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.notify_staff(text, text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.staff_set_vendor_suspension(p_vendor_id uuid, p_action text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_vendor public.vendors%ROWTYPE;
  v_new_status TEXT;
  v_released INTEGER := 0;
BEGIN
  IF v_actor_id IS NULL OR NOT public.has_staff_permission(v_actor_id, 'admin.vendor.manage') THEN
    RAISE EXCEPTION 'vendor_permission_required';
  END IF;
  IF p_action NOT IN ('suspend', 'unsuspend') THEN
    RAISE EXCEPTION 'vendor_suspension_action_invalid';
  END IF;
  IF p_action = 'suspend' AND char_length(BTRIM(COALESCE(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'vendor_suspension_reason_required';
  END IF;

  PERFORM app_private.lock_vendor_campaigns(p_vendor_id);
  SELECT *
    INTO v_vendor
    FROM public.vendors
   WHERE id = p_vendor_id
   FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'vendor_not_found';
  END IF;
  -- Nobody reviews a vendor they own or manage.
  IF EXISTS (
    SELECT 1
      FROM public.vendors dealer
     WHERE dealer.id = p_vendor_id
       AND (dealer.owner_id = v_actor_id OR EXISTS (
         SELECT 1
           FROM public.outlet_managers dealer_manager
           JOIN public.outlets dealer_outlet ON dealer_outlet.id = dealer_manager.outlet_id
          WHERE dealer_outlet.vendor_id = dealer.id
            AND dealer_manager.user_id = v_actor_id
       ))
  ) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;

  IF (p_action = 'suspend' AND v_vendor.status <> 'approved')
     OR (p_action = 'unsuspend' AND v_vendor.status <> 'suspended') THEN
    RAISE EXCEPTION 'vendor_invalid_state';
  END IF;

  v_new_status := CASE WHEN p_action = 'suspend' THEN 'suspended' ELSE 'approved' END;
  IF p_action = 'suspend' THEN
    v_released := app_private.apply_vendor_suspension(p_vendor_id, v_actor_id, p_reason);
  ELSE
    UPDATE public.vendors
       SET status = v_new_status,
           suspended_at = NULL,
           updated_at = NOW()
     WHERE id = p_vendor_id;
    -- Lifting settles a document request that is over or answered; otherwise the job would ban
    -- the shop again within minutes. A request that is not due yet stays open.
    UPDATE public.vendor_onboarding_profiles
       SET status = 'approved', information_due_at = NULL, updated_at = NOW()
     WHERE vendor_id = p_vendor_id
       AND information_due_at IS NOT NULL
       AND (information_due_at <= NOW() OR status = 'submitted');

    INSERT INTO public.audit_logs (
      actor_id, action, entity_type, entity_id, before_data, after_data, note
    ) VALUES (
      v_actor_id,
      'vendor.unsuspended',
      'vendor',
      p_vendor_id,
      jsonb_build_object('status', v_vendor.status),
      jsonb_build_object('status', v_new_status),
      NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), '')
    );
  END IF;

  RETURN jsonb_build_object(
    'vendor_id', p_vendor_id,
    'previous_status', v_vendor.status,
    'status', v_new_status,
    'reason_recorded', NULLIF(BTRIM(p_reason), '') IS NOT NULL,
    'suspended_at_ms', (SELECT floor(extract(epoch FROM suspended_at) * 1000)::bigint FROM public.vendors WHERE id = p_vendor_id),
    'released_stalls', v_released
  );
END;
$function$;

REVOKE ALL ON FUNCTION app_private.staff_set_vendor_suspension(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.staff_set_vendor_suspension(uuid, text, text) TO authenticated, service_role;

-- Nobody can approve a stall for a shop that is not approved, whichever screen or function does it.
CREATE OR REPLACE FUNCTION app_private.guard_event_booth_registration()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE l public.promotion_campaign_locations%ROWTYPE; occupied integer; changed_assignment boolean;
BEGIN
  PERFORM app_private.lock_event_campaign(NEW.campaign_id);
  IF TG_OP='UPDATE' AND (NEW.campaign_id,NEW.event_location_id,NEW.vendor_id,NEW.submitted_by)
    IS DISTINCT FROM (OLD.campaign_id,OLD.event_location_id,OLD.vendor_id,OLD.submitted_by) THEN RAISE EXCEPTION 'event_registration_identity_immutable'; END IF;
  SELECT * INTO l FROM public.promotion_campaign_locations WHERE id=NEW.event_location_id AND campaign_id=NEW.campaign_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'promotion_campaign_location_not_found'; END IF;
  IF TG_OP='INSERT' OR (NEW.status='pending' AND OLD.status='changes_requested') THEN
    PERFORM app_private.assert_event_location_open(l.id);
    IF TG_OP='INSERT' THEN
      IF NOT l.applications_open OR l.applications_close_at IS NULL OR l.applications_close_at<=clock_timestamp() THEN RAISE EXCEPTION 'event_applications_closed'; END IF;
    ELSE
      IF l.approvals_close_at IS NULL OR l.approvals_close_at<=clock_timestamp() THEN RAISE EXCEPTION 'event_approvals_closed'; END IF;
    END IF;
    -- Preserve legacy RPC arguments as a preference; only review assigns a booth.
    NEW.requested_stall_number:=nullif(btrim(NEW.stall_number),'');
    NEW.stall_number:=NULL;
  END IF;
  IF NEW.status IN ('pending','changes_requested') THEN NEW.stall_number:=NULL; END IF;
  IF TG_OP='UPDATE' AND NEW.status='changes_requested' AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF NOT public.has_staff_permission(auth.uid(),'admin.promotion_campaign.manage') THEN RAISE EXCEPTION 'admin_required'; END IF;
    PERFORM app_private.assert_event_location_open(l.id);
    IF l.approvals_close_at IS NULL OR l.approvals_close_at<=clock_timestamp() THEN RAISE EXCEPTION 'event_approvals_closed'; END IF;
  END IF;
  IF NEW.status='approved' THEN
    changed_assignment:=TG_OP='INSERT' OR OLD.status<>'approved' OR OLD.stall_number IS DISTINCT FROM NEW.stall_number;
    IF changed_assignment THEN
      IF NOT public.has_staff_permission(auth.uid(),'admin.promotion_campaign.manage') THEN RAISE EXCEPTION 'admin_required'; END IF;
      IF nullif(btrim(NEW.stall_number),'') IS NULL OR char_length(btrim(NEW.stall_number))>40 THEN RAISE EXCEPTION 'invalid_stall_number'; END IF;
      NEW.stall_number:=btrim(NEW.stall_number);
      IF TG_OP='INSERT' OR OLD.status<>'approved' THEN
        PERFORM 1 FROM public.vendors WHERE id=NEW.vendor_id AND status='approved' FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'vendor_not_approved'; END IF;
        PERFORM app_private.assert_event_location_open(l.id);
        IF l.approvals_close_at IS NULL OR l.approvals_close_at<=clock_timestamp() THEN RAISE EXCEPTION 'event_approvals_closed'; END IF;
        IF l.max_stalls IS NULL THEN RAISE EXCEPTION 'event_capacity_unconfirmed'; END IF;
        SELECT count(*) INTO occupied FROM public.promotion_campaign_vendors WHERE event_location_id=l.id AND status='approved' AND id<>NEW.id;
        IF occupied>=l.max_stalls THEN RAISE EXCEPTION 'event_capacity_full'; END IF;
      ELSE
        IF l.status<>'active' THEN RAISE EXCEPTION 'promotion_campaign_location_cancelled'; END IF;
        IF (l.ends_on+l.closes_at) AT TIME ZONE 'Asia/Kuala_Lumpur'<=clock_timestamp() THEN RAISE EXCEPTION 'promotion_campaign_location_ended'; END IF;
        IF char_length(coalesce(btrim(current_setting('mywisata.event_change_reason',true)),'')) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'event_change_reason_required'; END IF;
      END IF;
      IF EXISTS(SELECT 1 FROM public.promotion_campaign_vendors WHERE event_location_id=l.id AND status='approved'
        AND id<>NEW.id AND lower(btrim(stall_number))=lower(NEW.stall_number)) THEN RAISE EXCEPTION 'event_stall_conflict'; END IF;
    END IF;
  END IF;
  RETURN NEW;
END; $function$;

REVOKE ALL ON FUNCTION app_private.guard_event_booth_registration() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.submit_campaign_vendor_registration(p_location_id uuid, p_vendor_id uuid, p_stall_number text, p_stall_description text, p_stall_poster_url text, p_products jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_is_owner BOOLEAN;
  v_location public.promotion_campaign_locations%ROWTYPE;
  v_campaign public.promotion_campaigns%ROWTYPE;
  v_registration_id UUID;
BEGIN
  PERFORM app_private.assert_event_location_open(p_location_id);
  SELECT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.id = p_vendor_id AND v.owner_id = auth.uid() AND v.status = 'approved'
  ) OR EXISTS (
    SELECT 1 FROM public.outlet_managers om
    JOIN public.outlets o ON o.id = om.outlet_id
    JOIN public.vendors mv ON mv.id = o.vendor_id AND mv.status = 'approved'
   WHERE om.user_id = auth.uid() AND o.vendor_id = p_vendor_id
  ) INTO v_is_owner;
  IF NOT v_is_owner THEN RAISE EXCEPTION 'forbidden'; END IF;

  SELECT * INTO v_location FROM public.promotion_campaign_locations WHERE id = p_location_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'campaign_not_found'; END IF;
  SELECT * INTO v_campaign FROM public.promotion_campaigns WHERE id = v_location.campaign_id;
  IF v_campaign.status <> 'approved' OR v_campaign.ends_at <= now()
     OR v_location.ends_on < (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN
    RAISE EXCEPTION 'campaign_not_open';
  END IF;

  IF char_length(btrim(COALESCE(p_stall_number, ''))) > 40 THEN RAISE EXCEPTION 'invalid_stall_number'; END IF;
  IF char_length(btrim(COALESCE(p_stall_description, ''))) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'invalid_stall_description'; END IF;
  IF p_stall_poster_url IS NULL OR btrim(p_stall_poster_url) = '' THEN RAISE EXCEPTION 'poster_required'; END IF;

  IF EXISTS (SELECT 1 FROM public.promotion_campaign_vendors WHERE event_location_id = p_location_id AND vendor_id = p_vendor_id
      AND NOT released_by_suspension) THEN
    RAISE EXCEPTION 'already_registered';
  END IF;

  INSERT INTO public.promotion_campaign_vendors
    (campaign_id, event_location_id, vendor_id, submitted_by, stall_number, stall_description, stall_poster_url)
  VALUES
    (v_location.campaign_id, p_location_id, p_vendor_id, auth.uid(), btrim(p_stall_number), btrim(p_stall_description), p_stall_poster_url)
  RETURNING id INTO v_registration_id;

  PERFORM public.write_campaign_listings(v_registration_id, p_vendor_id, p_products);

  INSERT INTO public.promotion_campaign_vendor_review_events
    (registration_id, from_status, to_status, action, actor_id, actor_role, note)
  VALUES
    (v_registration_id, 'none', 'pending', 'submit', auth.uid(), 'vendor', NULL);

  RETURN v_registration_id;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.submit_campaign_vendor_registration(uuid, uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.submit_campaign_vendor_registration(uuid, uuid, text, text, text, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.staff_review_vendor(p_vendor_id uuid, p_action text, p_reason text, p_override_missing_documents boolean DEFAULT false, p_reason_category text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_vendor public.vendors%ROWTYPE;
  v_approval JSONB;
  -- A caller that sends no category is still counted, under 'other'.
  v_reason_category TEXT := CASE WHEN p_action NOT IN ('approve', 'accept_information') THEN COALESCE(p_reason_category, 'other') END;
  v_information_due_at TIMESTAMPTZ;
BEGIN
  IF v_actor_id IS NULL OR NOT public.has_staff_permission(v_actor_id, 'admin.vendor.manage') THEN
    RAISE EXCEPTION 'vendor_permission_required';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('approve', 'reject', 'request_information', 'accept_information') THEN
    RAISE EXCEPTION 'vendor_review_action_invalid';
  END IF;
  IF p_reason_category IS NOT NULL AND p_reason_category NOT IN ('incomplete_information', 'inaccurate_information', 'inappropriate_content', 'duplicate_listing', 'image_problem', 'other') THEN
    RAISE EXCEPTION 'invalid_reason_category';
  END IF;
  -- Callers that do not know the categories yet keep their own minimum of 5 characters.
  IF p_action NOT IN ('approve', 'accept_information') AND char_length(BTRIM(COALESCE(p_reason, ''))) < (CASE WHEN p_reason_category IS NULL THEN 5 ELSE 10 END) THEN
    RAISE EXCEPTION 'review_reason_required';
  END IF;

  SELECT *
    INTO v_vendor
    FROM public.vendors
   WHERE id = p_vendor_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'vendor_not_found';
  END IF;
  -- Nobody reviews a vendor they own or manage.
  IF EXISTS (
    SELECT 1
      FROM public.vendors dealer
     WHERE dealer.id = p_vendor_id
       AND (dealer.owner_id = v_actor_id OR EXISTS (
         SELECT 1
           FROM public.outlet_managers dealer_manager
           JOIN public.outlets dealer_outlet ON dealer_outlet.id = dealer_manager.outlet_id
          WHERE dealer_outlet.vendor_id = dealer.id
            AND dealer_manager.user_id = v_actor_id
       ))
  ) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  IF p_action = 'accept_information' THEN
    UPDATE public.vendor_onboarding_profiles
       SET status = 'approved', information_due_at = NULL,
           reviewed_by = v_actor_id, reviewed_at = NOW(), updated_at = NOW()
     WHERE vendor_id = p_vendor_id AND information_due_at IS NOT NULL AND v_vendor.status = 'approved';
    IF NOT FOUND THEN RAISE EXCEPTION 'vendor_invalid_state'; END IF;
    INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data, note)
    VALUES (v_actor_id, 'vendor.information_accepted', 'vendor', p_vendor_id,
      jsonb_build_object('vendor_status', v_vendor.status), jsonb_build_object('onboarding_status', 'approved'),
      NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), ''));
    RETURN jsonb_build_object('vendor_id', p_vendor_id, 'status', v_vendor.status, 'onboarding_status', 'approved');
  END IF;
  IF v_vendor.status NOT IN ('pending', 'rejected') AND NOT (p_action = 'request_information' AND v_vendor.status = 'approved') THEN
    RAISE EXCEPTION 'vendor_invalid_state';
  END IF;
  IF p_action = 'request_information' AND v_vendor.status = 'approved' THEN
    -- An event vendor has no page to send documents from.
    IF v_vendor.kind = 'event' THEN RAISE EXCEPTION 'vendor_information_not_supported'; END IF;
    v_information_due_at := NOW() + interval '7 days';
  END IF;

  IF p_action = 'approve' THEN
    v_approval := public.admin_approve_claimed_vendor(
      p_vendor_id,
      COALESCE(p_override_missing_documents, FALSE),
      p_reason
    );
    INSERT INTO public.audit_logs (
      actor_id, action, entity_type, entity_id, before_data, after_data, note
    ) VALUES (
      v_actor_id,
      'vendor.approved',
      'vendor',
      p_vendor_id,
      jsonb_build_object('status', v_vendor.status),
      jsonb_build_object(
        'status', 'approved',
        'converted', COALESCE((v_approval->>'converted')::BOOLEAN, FALSE),
        'recommendation_id', v_approval->>'recommendation_id',
        'conversion_id', v_approval->>'conversion_id',
        'approved_outlet_id', v_approval->>'approved_outlet_id',
        'document_exception_recorded', COALESCE((v_approval->>'document_exception_recorded')::BOOLEAN, FALSE),
        'override_missing_documents', COALESCE(p_override_missing_documents, FALSE)
      ),
      NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), '')
    );
    RETURN v_approval;
  END IF;

  IF p_action = 'request_information' THEN
    INSERT INTO public.vendor_onboarding_profiles (
      vendor_id, status, review_note, review_reason_category, reviewed_by, reviewed_at, updated_at, information_due_at
    ) VALUES (
      p_vendor_id, 'needs_information', NULLIF(BTRIM(p_reason), ''), v_reason_category, v_actor_id, NOW(), NOW(), v_information_due_at
    )
    ON CONFLICT (vendor_id) DO UPDATE SET
      information_due_at = EXCLUDED.information_due_at,
      status = EXCLUDED.status,
      review_note = EXCLUDED.review_note,
      review_reason_category = EXCLUDED.review_reason_category,
      reviewed_by = EXCLUDED.reviewed_by,
      reviewed_at = EXCLUDED.reviewed_at,
      updated_at = EXCLUDED.updated_at;

    INSERT INTO public.audit_logs (
      actor_id, action, entity_type, entity_id, before_data, after_data, note
    ) VALUES (
      v_actor_id,
      'vendor.information_requested',
      'vendor',
      p_vendor_id,
      jsonb_build_object('vendor_status', v_vendor.status),
      jsonb_build_object('onboarding_status', 'needs_information', 'reason_category', v_reason_category),
      NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), '')
    );

    RETURN jsonb_build_object(
      'vendor_id', p_vendor_id,
      'status', v_vendor.status,
      'onboarding_status', 'needs_information',
      'information_due_at', v_information_due_at
    );
  END IF;

  UPDATE public.vendors
     SET status = 'rejected',
         rejection_reason = NULLIF(BTRIM(p_reason), '')
   WHERE id = p_vendor_id;

  INSERT INTO public.vendor_onboarding_profiles (
    vendor_id, status, review_note, review_reason_category, reviewed_by, reviewed_at, updated_at
  ) VALUES (
    p_vendor_id, 'rejected', NULLIF(BTRIM(p_reason), ''), v_reason_category, v_actor_id, NOW(), NOW()
  )
  ON CONFLICT (vendor_id) DO UPDATE SET
    status = EXCLUDED.status,
    review_note = EXCLUDED.review_note,
      review_reason_category = EXCLUDED.review_reason_category,
    reviewed_by = EXCLUDED.reviewed_by,
    reviewed_at = EXCLUDED.reviewed_at,
    updated_at = EXCLUDED.updated_at;

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data, note
  ) VALUES (
    v_actor_id,
    'vendor.rejected',
    'vendor',
    p_vendor_id,
    jsonb_build_object('status', v_vendor.status),
    jsonb_build_object('status', 'rejected', 'reason_category', v_reason_category),
    NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), '')
  );

  RETURN jsonb_build_object(
    'vendor_id', p_vendor_id,
    'status', 'rejected',
    'converted', FALSE,
    'recommendation_id', NULL,
    'conversion_id', NULL
  );
END;
$function$;

REVOKE ALL ON FUNCTION app_private.staff_review_vendor(uuid, text, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.staff_review_vendor(uuid, text, text, boolean, text) TO authenticated, service_role;

-- Staff see what a shop still has to send, and until when.
CREATE OR REPLACE FUNCTION public.list_admin_vendors(p_page integer DEFAULT 1, p_page_size integer DEFAULT 10, p_filter text DEFAULT 'all'::text, p_state text DEFAULT 'all'::text, p_kyc text DEFAULT 'all'::text, p_search text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_page_size integer := least(100, greatest(1, coalesce(p_page_size, 10)));
  v_offset integer := (greatest(1, coalesce(p_page, 1)) - 1) * least(100, greatest(1, coalesce(p_page_size, 10)));
  v_filter text := coalesce(nullif(btrim(p_filter), ''), 'all');
  v_state text := coalesce(nullif(btrim(p_state), ''), 'all');
  v_kyc text := coalesce(nullif(btrim(p_kyc), ''), 'all');
  v_search text := coalesce(btrim(p_search), '');
  v_like text := '%' || replace(replace(replace(coalesce(btrim(p_search), ''), E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
  v_vendors jsonb;
  v_total bigint;
  v_counts jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  WITH filtered AS (
    SELECT v.id, v.name, v.slug, v.status, v.kind, v.created_at, v.description,
      v.business_type, v.business_types, v.logo_url, v.cover_url, v.approved_at,
      v.approval_email_sent_at, v.rejection_reason, v.owner_id,
      u.full_name AS owner_full_name, u.email AS owner_email, u.kyc_status AS owner_kyc_status,
      -- While the owner still has to send information, nobody is waiting for staff.
      CASE WHEN v.status = 'pending' AND profile.status IS DISTINCT FROM 'needs_information'
        THEN greatest(v.updated_at, profile.updated_at) END AS waiting_since
    FROM public.vendors v
    LEFT JOIN public.vendor_onboarding_profiles profile ON profile.vendor_id = v.id
    LEFT JOIN public.users u ON u.id = v.owner_id
    WHERE (
      v_filter = 'all'
      OR (v_filter = 'approved' AND v.status = 'approved' AND v.approval_email_sent_at IS NULL)
      OR (v_filter = 'welcomed' AND v.status = 'approved' AND v.approval_email_sent_at IS NOT NULL)
      OR (v_filter NOT IN ('all', 'approved', 'welcomed') AND v.status = v_filter)
    )
    AND (v_kyc = 'all' OR u.kyc_status = v_kyc)
    AND (v_state = 'all' OR EXISTS (SELECT 1 FROM public.outlets o WHERE o.vendor_id = v.id AND o.state = v_state))
    AND (
      v_search = ''
      OR v.name ILIKE v_like ESCAPE E'\\'
      OR v.slug ILIKE v_like ESCAPE E'\\'
      OR (v_search ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND v.id = v_search::uuid)
      OR u.full_name ILIKE v_like ESCAPE E'\\'
      OR u.email ILIKE v_like ESCAPE E'\\'
    )
  ),
  paged AS (
    SELECT * FROM filtered
    ORDER BY CASE WHEN v_filter = 'pending' THEN waiting_since END ASC NULLS LAST, created_at DESC, id DESC
    LIMIT v_page_size OFFSET v_offset
  )
  SELECT
    (SELECT count(*) FROM filtered),
    coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'slug', p.slug,
          'status', p.status,
          'kind', p.kind,
          'created_at', p.created_at,
          'waiting_since', p.waiting_since,
          'description', p.description,
          'business_type', p.business_type,
          'business_types', p.business_types,
          'logo_url', p.logo_url,
          'cover_url', p.cover_url,
          'approved_at', p.approved_at,
          'approval_email_sent_at', p.approval_email_sent_at,
          'rejection_reason', p.rejection_reason,
          'users', CASE WHEN p.owner_id IS NULL THEN NULL ELSE jsonb_build_object('full_name', p.owner_full_name, 'email', p.owner_email, 'kyc_status', p.owner_kyc_status) END,
          'outlets', jsonb_build_array(jsonb_build_object('count', (SELECT count(*) FROM public.outlets o WHERE o.vendor_id = p.id))),
          'products', jsonb_build_array(jsonb_build_object('count', (SELECT count(*) FROM public.products pr WHERE pr.vendor_id = p.id))),
          'vendor_documents', jsonb_build_array(jsonb_build_object('count', (SELECT count(*) FROM public.vendor_documents vd WHERE vd.vendor_id = p.id))),
          'vendor_onboarding_profiles', (
            SELECT coalesce(jsonb_agg(jsonb_build_object(
              'legal_business_name', vop.legal_business_name,
              'registration_number', vop.registration_number,
              'contact_name', vop.contact_name,
              'contact_email', vop.contact_email,
              'contact_phone', vop.contact_phone,
              'business_address', vop.business_address,
              'status', vop.status,
              'review_note', vop.review_note,
              'information_due_at', vop.information_due_at,
              'review_reason_category', vop.review_reason_category
            )), '[]'::jsonb)
            FROM public.vendor_onboarding_profiles vop WHERE vop.vendor_id = p.id
          )
        )
        ORDER BY CASE WHEN v_filter = 'pending' THEN p.waiting_since END ASC NULLS LAST, p.created_at DESC, p.id DESC
      )
      FROM paged p
    ), '[]'::jsonb)
  INTO v_total, v_vendors;

  SELECT jsonb_build_object(
    'all', count(*),
    'pending', count(*) FILTER (WHERE status = 'pending'),
    'approved', count(*) FILTER (WHERE status = 'approved' AND approval_email_sent_at IS NULL),
    'welcomed', count(*) FILTER (WHERE status = 'approved' AND approval_email_sent_at IS NOT NULL),
    'rejected', count(*) FILTER (WHERE status = 'rejected'),
    'suspended', count(*) FILTER (WHERE status = 'suspended')
  ) INTO v_counts
  FROM public.vendors;

  RETURN jsonb_build_object(
    'vendors', v_vendors,
    'total', v_total,
    'page', v_page,
    'pageSize', v_page_size,
    'counts', v_counts
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.list_admin_vendors(integer, integer, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_admin_vendors(integer, integer, text, text, text, text) TO service_role;

CREATE FUNCTION public.notify_vendor_documents_received(p_vendor_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_name text;
  v_since timestamptz;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  SELECT v.name, CASE WHEN v.status = 'suspended' THEN v.suspended_at WHEN v.status = 'approved' THEN p.information_due_at END
    INTO v_name, v_since
    FROM public.vendors v LEFT JOIN public.vendor_onboarding_profiles p ON p.vendor_id = v.id
   WHERE v.id = p_vendor_id;
  -- Only an answer to a request, or documents from a banned shop, wait for staff.
  IF v_since IS NULL THEN RETURN; END IF;
  PERFORM app_private.notify_staff('admin.vendor.manage', 'vendor_documents_received', v_name || ' sent documents',
    'Review them in Vendors.', '/admin/vendors',
    'vendor-documents:' || p_vendor_id::text || ':' || floor(extract(epoch FROM v_since))::bigint::text,
    jsonb_build_object('vendor_id', p_vendor_id, 'vendorName', v_name));
END;
$$;
REVOKE ALL ON FUNCTION public.notify_vendor_documents_received(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_vendor_documents_received(uuid) TO service_role;

CREATE FUNCTION public.create_vendor_suspension_appeal(p_user_id uuid, p_vendor_id uuid, p_operation_id uuid, p_payload_hash text, p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_vendor public.vendors%ROWTYPE;
  v_subject text;
  v_ticket_id uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501'; END IF;
  IF p_user_id IS NULL OR p_vendor_id IS NULL OR p_operation_id IS NULL
     OR p_payload_hash IS NULL OR p_payload_hash !~ '^[0-9a-f]{64}$'
     OR p_body IS NULL OR char_length(btrim(p_body)) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION 'vendor_appeal_invalid';
  END IF;
  -- Appeals of one person run one after the other, so two clicks make one ticket.
  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;
  SELECT * INTO v_vendor FROM public.vendors WHERE id = p_vendor_id AND owner_id = p_user_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'vendor_not_found'; END IF;
  IF v_vendor.status <> 'suspended' THEN RAISE EXCEPTION 'vendor_not_suspended'; END IF;

  -- The shop's name tells staff, and a person who owns two shops, which ban this is about.
  v_subject := 'Shop suspension appeal: ' || left(v_vendor.name, 100);
  SELECT t.id INTO v_ticket_id FROM public.support_tickets t
   WHERE t.user_id = p_user_id AND t.subject = v_subject AND t.status IN ('open', 'in_progress')
     AND t.created_at >= v_vendor.suspended_at
   ORDER BY t.created_at DESC LIMIT 1;
  IF FOUND THEN RETURN jsonb_build_object('id', v_ticket_id, 'created', false); END IF;

  INSERT INTO public.support_tickets (user_id, session_id, subject, body, category, classification_method, status, operation_id, operation_payload_hash)
  VALUES (p_user_id, NULL, v_subject, btrim(p_body), 'vendor', 'keyword', 'open', p_operation_id, p_payload_hash)
  RETURNING id INTO v_ticket_id;
  PERFORM app_private.notify_staff('admin.vendor.manage', 'vendor_suspension_appeal', v_vendor.name || ' appealed its suspension',
    'Read the appeal in Support.', '/admin/support', 'vendor-appeal:' || v_ticket_id::text,
    jsonb_build_object('vendor_id', p_vendor_id, 'ticket_id', v_ticket_id, 'vendorName', v_vendor.name));
  RETURN jsonb_build_object('id', v_ticket_id, 'created', true);
END;
$$;
REVOKE ALL ON FUNCTION public.create_vendor_suspension_appeal(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_vendor_suspension_appeal(uuid, uuid, uuid, text, text) TO service_role;

-- What the owner of a banned shop is told: why, since when, until when, and their open appeal.
CREATE FUNCTION public.get_vendor_suspension(p_vendor_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501'; END IF;
  RETURN (
    SELECT jsonb_build_object(
      'suspendedAt', v.suspended_at,
      'reason', (SELECT a.note FROM public.audit_logs a
                  WHERE a.entity_type = 'vendor' AND a.action = 'vendor.suspended' AND a.entity_id = v.id
                  ORDER BY a.created_at DESC LIMIT 1),
      'deadline', (SELECT min(app_private.stall_release_at(v.suspended_at, app_private.stall_event_start(r.id)))
                     FROM public.promotion_campaign_vendors r
                     JOIN public.promotion_campaign_locations l ON l.id = r.event_location_id
                    WHERE r.vendor_id = v.id AND r.status = 'approved' AND l.status = 'active'
                      AND (l.ends_on + l.closes_at) AT TIME ZONE 'Asia/Kuala_Lumpur' > now()),
      'ticketId', (SELECT t.id FROM public.support_tickets t
                    WHERE t.user_id = v.owner_id AND t.subject = 'Shop suspension appeal: ' || left(v.name, 100)
                      AND t.status IN ('open', 'in_progress') AND t.created_at >= v.suspended_at
                    ORDER BY t.created_at DESC LIMIT 1))
      FROM public.vendors v WHERE v.id = p_vendor_id AND v.status = 'suspended');
END;
$$;
REVOKE ALL ON FUNCTION public.get_vendor_suspension(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_vendor_suspension(uuid) TO service_role;

-- Runs every five minutes. Each shop has its own exception block, so one bad row cannot stop the
-- others; failures are returned and the route answers 500. The lists describe the last 24 hours of
-- stored state, not this run, and leave out what was already mailed, so a lost mail is sent once.
CREATE FUNCTION public.run_vendor_suspension_deadlines()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_campaign uuid;
  v_vendor record;
  v_held record;
  v_failed jsonb := '[]'::jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501'; END IF;

  -- Locks of one transaction add up, so take the campaigns of every shop concerned in one order first.
  FOR v_campaign IN
    SELECT DISTINCT r.campaign_id
      FROM public.promotion_campaign_vendors r
      JOIN public.vendors v ON v.id = r.vendor_id
      LEFT JOIN public.vendor_onboarding_profiles p ON p.vendor_id = v.id
     WHERE r.status IN ('approved', 'pending')
       AND ((v.status = 'suspended' AND r.status = 'approved'
             AND app_private.stall_release_at(v.suspended_at, app_private.stall_event_start(r.id)) <= now())
         OR (v.status = 'approved' AND p.status = 'needs_information' AND p.information_due_at <= now()))
     ORDER BY r.campaign_id
  LOOP
    PERFORM app_private.lock_event_campaign(v_campaign);
  END LOOP;

  FOR v_vendor IN
    SELECT v.id FROM public.vendors v JOIN public.vendor_onboarding_profiles p ON p.vendor_id = v.id
     WHERE v.status = 'approved' AND p.status = 'needs_information' AND p.information_due_at <= now()
     ORDER BY v.id
  LOOP
    BEGIN
      -- Documents may have arrived since the list was read.
      PERFORM 1 FROM public.vendor_onboarding_profiles
        WHERE vendor_id = v_vendor.id AND status = 'needs_information' AND information_due_at <= now() FOR UPDATE;
      IF FOUND THEN
        PERFORM app_private.apply_vendor_suspension(v_vendor.id, NULL, 'Requested documents were not sent within 7 days.');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'vendor suspension failed for %: %', v_vendor.id, SQLERRM;
      v_failed := v_failed || jsonb_build_object('vendorId', v_vendor.id, 'step', 'suspend');
    END;
  END LOOP;

  FOR v_vendor IN
    SELECT DISTINCT v.id FROM public.vendors v
      JOIN public.promotion_campaign_vendors r ON r.vendor_id = v.id AND r.status = 'approved'
     WHERE v.status = 'suspended'
     ORDER BY v.id
  LOOP
    BEGIN
      PERFORM app_private.release_suspended_stalls(v_vendor.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'stall release failed for %: %', v_vendor.id, SQLERRM;
      v_failed := v_failed || jsonb_build_object('vendorId', v_vendor.id, 'step', 'release');
    END;
  END LOOP;

  FOR v_vendor IN
    SELECT v.id, v.name, v.suspended_at,
           min(app_private.stall_release_at(v.suspended_at, app_private.stall_event_start(r.id))) AS deadline
      FROM public.vendors v
      JOIN public.promotion_campaign_vendors r ON r.vendor_id = v.id AND r.status = 'approved'
      JOIN public.promotion_campaign_locations l ON l.id = r.event_location_id AND l.status = 'active'
     WHERE v.status = 'suspended' AND (l.ends_on + l.closes_at) AT TIME ZONE 'Asia/Kuala_Lumpur' > now()
     GROUP BY v.id
    HAVING min(app_private.stall_release_at(v.suspended_at, app_private.stall_event_start(r.id))) BETWEEN now() AND now() + interval '24 hours'
  LOOP
    PERFORM app_private.notify_staff('admin.vendor.manage', 'vendor_suspension_deadline', v_vendor.name || ' loses its stall soon',
      'Its event stalls are removed and customers refunded on ' || to_char(v_vendor.deadline AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD HH24:MI') || '. Lift the ban before then to keep them.',
      '/admin/vendors', 'vendor-suspension-deadline:' || v_vendor.id::text || ':' || floor(extract(epoch FROM v_vendor.suspended_at))::bigint::text,
      jsonb_build_object('vendor_id', v_vendor.id, 'vendorName', v_vendor.name,
        'deadline', to_char(v_vendor.deadline AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD HH24:MI')));
  END LOOP;

  -- A payout held by a ban blocks every new request of its owner until someone resumes it. The
  -- reason is the one start_withdrawal_payout_attempt writes; a later hold by staff replaces it.
  FOR v_held IN
    SELECT wr.id, wr.customer_visible_at FROM public.withdrawal_requests wr
     WHERE wr.status = 'hold' AND wr.customer_reason = 'Withdrawals are paused while your shop is suspended.'
       AND NOT EXISTS (SELECT 1 FROM public.vendors v WHERE v.owner_id = wr.user_id AND v.status = 'suspended')
  LOOP
    PERFORM app_private.notify_staff('admin.withdrawal.approve', 'vendor_withdrawal_on_hold',
      'A held withdrawal can continue', 'The ban on this shop was lifted. Resume or reject the withdrawal.',
      '/admin/withdrawals/' || v_held.id::text,
      'vendor-withdrawal-hold:' || v_held.id::text || ':' || floor(extract(epoch FROM v_held.customer_visible_at))::bigint::text,
      jsonb_build_object('withdrawal_id', v_held.id));
  END LOOP;

  RETURN jsonb_build_object(
    'released', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('registrationId', r.id, 'vendorId', r.vendor_id, 'campaignId', r.campaign_id, 'eventTitle', c.title) ORDER BY r.closed_at)
        FROM public.promotion_campaign_vendors r
        JOIN public.promotion_campaigns c ON c.id = r.campaign_id
        JOIN public.vendors v ON v.id = r.vendor_id
       WHERE r.released_by_suspension AND r.closed_at > now() - interval '24 hours'
         AND NOT EXISTS (SELECT 1 FROM public.email_outbox e
                          WHERE e.event_key = 'vendor:stall-released:' || r.id::text || ':' || v.owner_id::text)), '[]'::jsonb),
    'suspended', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('vendorId', s.id, 'vendorName', s.name, 'suspendedAtMs', s.at_ms,
               'reason', (SELECT a.note FROM public.audit_logs a
                           WHERE a.entity_type = 'vendor' AND a.action = 'vendor.suspended' AND a.entity_id = s.id
                           ORDER BY a.created_at DESC LIMIT 1)))
        FROM (SELECT v.id, v.name, v.owner_id, floor(extract(epoch FROM v.suspended_at) * 1000)::bigint AS at_ms
                FROM public.vendors v WHERE v.status = 'suspended' AND v.suspended_at > now() - interval '24 hours') s
       WHERE NOT EXISTS (SELECT 1 FROM public.email_outbox e
                          WHERE e.event_key = 'vendor:suspend:' || s.id::text || ':' || s.at_ms::text || ':' || s.owner_id::text)), '[]'::jsonb),
    'informationReminders', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('vendorId', d.id, 'vendorName', d.name, 'dueAtMs', d.due_ms))
        FROM (SELECT v.id, v.name, v.owner_id, floor(extract(epoch FROM p.information_due_at) * 1000)::bigint AS due_ms
                FROM public.vendors v JOIN public.vendor_onboarding_profiles p ON p.vendor_id = v.id
               WHERE v.status = 'approved' AND p.status = 'needs_information'
                 AND p.information_due_at > now() AND p.information_due_at <= now() + interval '24 hours') d
       WHERE NOT EXISTS (SELECT 1 FROM public.email_outbox e
                          WHERE e.event_key = 'vendor:information-reminder:' || d.id::text || ':' || d.due_ms::text || ':' || d.owner_id::text)), '[]'::jsonb),
    'failed', v_failed);
END;
$$;
REVOKE ALL ON FUNCTION public.run_vendor_suspension_deadlines() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_vendor_suspension_deadlines() TO service_role;

-- No withdrawals while a shop of this person is banned. Outlet managers with their own earnings are not affected.
CREATE OR REPLACE FUNCTION public.submit_wallet_withdrawal_server(p_user_id uuid, p_request_id uuid, p_amount_sen bigint, p_destination_id uuid, p_expected_tng_phone text, p_expected_provider_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user RECORD;
  v_wallet public.wallets%ROWTYPE;
  v_destination public.payout_destinations%ROWTYPE;
  v_existing public.withdrawal_requests%ROWTYPE;
  v_min_amount_sen BIGINT;
  v_dual_threshold_sen BIGINT;
  v_dual BOOLEAN;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'user_id_required'; END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'request_id_required'; END IF;
  IF p_destination_id IS NULL THEN RAISE EXCEPTION 'payout_destination_required'; END IF;
  IF p_amount_sen IS NULL OR p_amount_sen <= 0 THEN RAISE EXCEPTION 'amount_must_be_positive'; END IF;

  SELECT email_verified_at, phone_verified_at, profile_completed_at, status, kyc_status, stripe_connect_account_id,
         stripe_payouts_enabled, phone, phone_verified_at
    INTO v_user
    FROM public.users
   WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found'; END IF;
  IF v_user.email_verified_at IS NULL OR v_user.phone_verified_at IS NULL OR v_user.profile_completed_at IS NULL OR NOT public.profile_completion_eligible(p_user_id) OR COALESCE(v_user.status, 'suspended') <> 'active' OR v_user.kyc_status <> 'approved' THEN RAISE EXCEPTION 'kyc_required'; END IF;

  SELECT * INTO v_existing
    FROM public.withdrawal_requests
   WHERE id = p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_existing.user_id <> p_user_id
       OR ROUND(v_existing.amount * 100)::BIGINT <> p_amount_sen
       OR v_existing.destination_id IS DISTINCT FROM p_destination_id THEN
      RAISE EXCEPTION 'withdrawal_request_id_conflict';
    END IF;
    RETURN jsonb_build_object(
      'request_id', v_existing.id,
      'requires_dual_approval', v_existing.requires_dual_approval,
      'status', v_existing.status,
      'replayed', true
    );
  END IF;
  IF EXISTS (SELECT 1 FROM public.vendors WHERE owner_id = p_user_id AND status = 'suspended') THEN
    RAISE EXCEPTION 'vendor_suspended';
  END IF;

  SELECT * INTO v_destination
    FROM public.payout_destinations
   WHERE id = p_destination_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_destination.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'payout_destination_required';
  END IF;
  IF v_destination.cooldown_until IS NOT NULL AND v_destination.cooldown_until > NOW() THEN
    RAISE EXCEPTION 'payout_destination_cooldown';
  END IF;

  IF v_destination.dest_type = 'ewallet' THEN
    IF v_destination.provider <> 'tng_direct_credit' THEN RAISE EXCEPTION 'payout_provider_unsupported'; END IF;
    IF v_user.phone_verified_at IS NULL
       OR NULLIF(BTRIM(COALESCE(p_expected_tng_phone, '')), '') IS NULL
       OR v_user.phone IS DISTINCT FROM p_expected_tng_phone
       OR NULLIF(BTRIM(COALESCE(p_expected_provider_reference, '')), '') IS NULL
       OR v_destination.provider_reference IS DISTINCT FROM p_expected_provider_reference THEN
      RAISE EXCEPTION 'payout_destination_identity_mismatch';
    END IF;
  ELSIF v_destination.dest_type = 'bank' THEN
    IF v_destination.provider <> 'stripe_connect'
       OR v_user.stripe_connect_account_id IS NULL
       OR NOT COALESCE(v_user.stripe_payouts_enabled, FALSE) THEN
      RAISE EXCEPTION 'payout_account_required';
    END IF;
    IF p_expected_tng_phone IS NOT NULL OR p_expected_provider_reference IS NOT NULL THEN
      RAISE EXCEPTION 'payout_destination_identity_mismatch';
    END IF;
  ELSE
    RAISE EXCEPTION 'payout_provider_unsupported';
  END IF;

  SELECT COALESCE(value::BIGINT, 5000) INTO v_min_amount_sen
    FROM public.platform_settings WHERE key = 'withdrawal.min_amount_sen';
  IF p_amount_sen < COALESCE(v_min_amount_sen, 5000) THEN RAISE EXCEPTION 'below_min_withdrawal'; END IF;
  SELECT COALESCE(value::BIGINT, 50000) INTO v_dual_threshold_sen
    FROM public.platform_settings WHERE key = 'withdrawal.dual_approval_threshold_sen';
  v_dual := p_amount_sen >= COALESCE(v_dual_threshold_sen, 50000);

  IF EXISTS (
    SELECT 1 FROM public.withdrawal_requests wr
     WHERE wr.user_id = p_user_id
       AND wr.status IN ('pending', 'pending_second_approval', 'approved', 'processing', 'hold', 'overdue')
     FOR UPDATE
  ) THEN RAISE EXCEPTION 'active_withdrawal_exists'; END IF;

  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
  IF v_wallet.earnings_sen < p_amount_sen THEN RAISE EXCEPTION 'insufficient_earnings'; END IF;

  INSERT INTO public.withdrawal_requests
    (id, user_id, wallet_id, destination_id, amount, destination_label, status, requires_dual_approval)
  VALUES (
    p_request_id, p_user_id, v_wallet.id, v_destination.id, p_amount_sen::NUMERIC / 100,
    CASE WHEN v_destination.dest_type = 'ewallet'
      THEN CONCAT('TNG eWallet ', COALESCE(v_destination.masked_ref, ''))
      ELSE COALESCE(v_destination.label, 'Verified payout destination') END,
    'pending', v_dual
  );

  PERFORM app_private.assess_withdrawal_risk(p_request_id);

  UPDATE public.wallets
     SET earnings_sen = earnings_sen - p_amount_sen,
         reserved_earnings_sen = reserved_earnings_sen + p_amount_sen,
         updated_at = NOW()
   WHERE id = v_wallet.id;

  INSERT INTO public.wallet_transactions(user_id, wallet_id, type, amount_sen, bucket, direction, withdrawal_id, note)
  VALUES (p_user_id, v_wallet.id, 'withdrawal_reserve', p_amount_sen, 'earnings', 'debit', p_request_id,
    'Withdrawal reserved — pending review');
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    p_user_id, 'withdrawal.submitted', 'withdrawal', p_request_id,
    jsonb_build_object('earnings_sen', v_wallet.earnings_sen, 'reserved_earnings_sen', v_wallet.reserved_earnings_sen),
    jsonb_build_object('earnings_sen', v_wallet.earnings_sen - p_amount_sen,
      'reserved_earnings_sen', v_wallet.reserved_earnings_sen + p_amount_sen),
    'Customer submitted withdrawal request'
  );
  INSERT INTO public.notifications(user_id, type, title, body, link)
  VALUES (p_user_id, 'withdrawal_submitted', 'Withdrawal request submitted',
    'Your withdrawal is pending review. You will receive an update when its status changes.', '/customer/wallet');

  RETURN jsonb_build_object(
    'request_id', p_request_id,
    'requires_dual_approval', v_dual,
    'status', 'pending',
    'replayed', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_wallet_withdrawal_server(uuid, uuid, bigint, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_wallet_withdrawal_server(uuid, uuid, bigint, uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION app_private.withdrawal_execution_failure(p_request uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r public.withdrawal_requests%ROWTYPE; u public.users%ROWTYPE; d public.payout_destinations%ROWTYPE; BEGIN
 SELECT * INTO r FROM public.withdrawal_requests WHERE id=p_request;
 SELECT * INTO u FROM public.users WHERE id=r.user_id;
 IF NOT FOUND THEN RETURN 'account_unavailable'; END IF;
 IF EXISTS (SELECT 1 FROM public.vendors WHERE owner_id=r.user_id AND status='suspended') THEN RETURN 'vendor_suspended'; END IF;
 -- Called only by the service-only claim, so the existing resolver can safely
 -- evaluate this recipient without impersonating them or changing JWT claims.
 IF NOT coalesce((public.resolve_user_capability(r.user_id,'wallet.request_withdrawal')->>'allowed')::boolean,false) THEN RETURN 'withdrawal_eligibility_lost'; END IF;
 SELECT * INTO d FROM public.payout_destinations WHERE id=r.destination_id AND user_id=r.user_id FOR SHARE;
 IF NOT FOUND OR d.verification_status IS DISTINCT FROM 'verified'
  OR d.provider IS DISTINCT FROM r.payout_provider OR d.provider_reference IS DISTINCT FROM r.destination_provider_reference
  OR (d.cooldown_until IS NOT NULL AND d.cooldown_until>now()) THEN RETURN 'withdrawal_destination_changed'; END IF;
 IF r.payout_provider='tng_direct_credit' THEN
  IF d.dest_type<>'ewallet' OR u.phone_verified_at IS NULL OR u.phone IS NULL
   OR u.phone_verified_at IS DISTINCT FROM r.payout_phone_verified_at THEN RETURN 'withdrawal_identity_changed'; END IF;
 ELSIF r.payout_provider='stripe_connect' THEN
  IF d.dest_type<>'bank' OR NOT coalesce(u.stripe_payouts_enabled,false)
   OR u.stripe_connect_account_id IS DISTINCT FROM r.destination_provider_reference THEN RETURN 'withdrawal_destination_changed'; END IF;
 ELSE RETURN 'withdrawal_provider_unsupported'; END IF;
 RETURN NULL;
END; $function$;

REVOKE ALL ON FUNCTION app_private.withdrawal_execution_failure(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.start_withdrawal_payout_attempt(p_withdrawal_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_request public.withdrawal_requests%ROWTYPE; reason text; owner_id uuid; BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 SELECT user_id INTO owner_id FROM public.withdrawal_requests WHERE id=p_withdrawal_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
 -- Match submission lock order: user, request, destination, then wallet.
 PERFORM 1 FROM public.users WHERE id=owner_id FOR UPDATE;
 SELECT * INTO v_request FROM public.withdrawal_requests WHERE id=p_withdrawal_id FOR UPDATE;
 IF v_request.status<>'approved' THEN RAISE EXCEPTION 'withdrawal_not_approved'; END IF;
 -- Claimed/ambiguous attempts must be reconciled, never relabelled or released.
 IF v_request.payout_execution_claim_token IS NOT NULL THEN
  RETURN jsonb_build_object('request_id',p_withdrawal_id,'acquired',false,'started_at',v_request.payout_attempt_started_at);
 END IF;
 reason:=app_private.withdrawal_execution_failure(p_withdrawal_id);
 IF reason IS NOT NULL THEN
  UPDATE public.withdrawal_requests SET status='hold',customer_reason=CASE WHEN reason='vendor_suspended'
   THEN 'Withdrawals are paused while your shop is suspended.' ELSE 'Your withdrawal is paused for eligibility and destination review.' END,
   customer_reason_category='other',customer_visible_at=now(),updated_at=now() WHERE id=p_withdrawal_id;
  INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id,before_data,after_data,note)
  VALUES(NULL,'withdrawal.eligibility_hold','withdrawal',p_withdrawal_id,
   jsonb_build_object('status',v_request.status,'approval_cycle',v_request.approval_cycle),
   jsonb_build_object('status','hold','reason_code',reason,'approval_cycle',v_request.approval_cycle),
   'Payout paused before provider request; reserved funds retained for manual review.');
  IF reason='vendor_suspended' THEN
   INSERT INTO public.notifications(user_id,type,title,body,link,category,event_key,metadata)
   VALUES(owner_id,'withdrawal_hold','Withdrawal on hold','Withdrawals are paused while your shop is suspended.','/customer/wallet','wallet',
    'withdrawal-suspension-hold:'||p_withdrawal_id::text||':'||coalesce(v_request.approval_cycle,0)::text,jsonb_build_object('withdrawal_id',p_withdrawal_id))
   ON CONFLICT (event_key) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('request_id',p_withdrawal_id,'acquired',false,'requires_review',true,'reason_code',reason,'status','hold');
 END IF;
 UPDATE public.withdrawal_requests SET payout_attempt_started_at=coalesce(payout_attempt_started_at,now()),
  payout_execution_claim_token=gen_random_uuid(),payout_execution_claimed_at=now()
 WHERE id=p_withdrawal_id RETURNING * INTO v_request;
 RETURN jsonb_build_object('request_id',p_withdrawal_id,'acquired',true,'started_at',v_request.payout_attempt_started_at);
END; $function$;

REVOKE ALL ON FUNCTION public.start_withdrawal_payout_attempt(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_withdrawal_payout_attempt(uuid) TO service_role;

-- The portal can ask for the messages of one outlet only. Without the argument it counts as before.
DROP FUNCTION public.get_chat_unread_count();
CREATE OR REPLACE FUNCTION public.get_chat_unread_count(p_outlet_ids uuid[] DEFAULT NULL)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_is_super_admin BOOLEAN;
  v_count INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.user_roles AS ur
      JOIN public.roles AS r ON r.id = ur.role_id
     WHERE ur.user_id = v_user_id
       AND r.name = 'super_admin'
  ) AND public.has_staff_permission(v_user_id, 'admin.chat_reports.manage')
  INTO v_is_super_admin;

  SELECT COUNT(*)::INTEGER
    INTO v_count
    FROM public.chat_messages AS chat_message
    JOIN public.chat_threads AS chat_thread ON chat_thread.id = chat_message.thread_id
   WHERE chat_message.sender_id <> v_user_id
     AND (p_outlet_ids IS NULL OR chat_thread.outlet_id = ANY (p_outlet_ids))
     AND (
       chat_thread.customer_id = v_user_id
       OR v_is_super_admin
       OR chat_message.sender_id = chat_thread.customer_id
     )
     AND (
       chat_thread.customer_id = v_user_id
       OR v_is_super_admin
       OR EXISTS (
         SELECT 1
           FROM public.outlets AS outlet
           JOIN public.vendors AS vendor ON vendor.id = outlet.vendor_id
          WHERE outlet.id = chat_thread.outlet_id
            AND vendor.owner_id = v_user_id
       )
       OR EXISTS (
         SELECT 1
           FROM public.outlet_managers AS manager
          WHERE manager.outlet_id = chat_thread.outlet_id
            AND manager.user_id = v_user_id
       )
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.chat_thread_mutes AS mute
        WHERE mute.thread_id = chat_thread.id
          AND mute.user_id = v_user_id
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.chat_message_reads AS message_read
        WHERE message_read.message_id = chat_message.id
          AND message_read.user_id = v_user_id
     );

  RETURN COALESCE(v_count, 0);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_chat_unread_count(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_chat_unread_count(uuid[]) TO authenticated, service_role;
