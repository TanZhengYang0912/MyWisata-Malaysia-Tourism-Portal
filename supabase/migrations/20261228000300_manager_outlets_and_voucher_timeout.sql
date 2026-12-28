-- One person may manage several outlets of one vendor, and a manager's voucher that waits
-- more than seven days for the owner returns to draft.
SET lock_timeout = '5s';

-- Another vendor's outlet is still refused, and an outlet still has at most one manager.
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

  -- One person may manage several outlets of one vendor. The user row lock makes two
  -- acceptances by the same person run one after the other.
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

  IF EXISTS (
    SELECT 1 FROM public.outlet_managers om JOIN public.outlets o ON o.id = om.outlet_id
    WHERE om.user_id = v_user_id AND o.vendor_id <> v_invitation.vendor_id
  ) THEN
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
$function$;

REVOKE ALL ON FUNCTION app_private.accept_outlet_manager_invitation(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.accept_outlet_manager_invitation(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.assign_existing_outlet_manager(p_vendor_id uuid, p_outlet_id uuid, p_actor_id uuid, p_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
    OR EXISTS (
      SELECT 1 FROM public.outlet_managers om JOIN public.outlets o ON o.id = om.outlet_id
      WHERE om.user_id = p_user_id AND o.vendor_id <> p_vendor_id
    ) THEN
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
$function$;

REVOKE ALL ON FUNCTION public.assign_existing_outlet_manager(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_existing_outlet_manager(uuid, uuid, uuid, uuid) TO service_role;

ALTER TABLE public.vouchers
  ADD COLUMN vendor_submitted_at timestamptz,
  ADD COLUMN vendor_submitted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  DROP CONSTRAINT vouchers_vendor_review_status_check,
  ADD CONSTRAINT vouchers_vendor_review_status_check
    CHECK (vendor_review_status IN ('draft', 'pending', 'approved', 'rejected'));

-- The last change is the closest known submission time of the vouchers that wait already.
UPDATE public.vouchers SET vendor_submitted_at = updated_at, vendor_submitted_by = created_by
WHERE vendor_review_status = 'pending' AND vendor_id IS NOT NULL;

CREATE INDEX vouchers_waiting_for_owner_idx ON public.vouchers (vendor_submitted_at)
  WHERE vendor_review_status = 'pending';

CREATE FUNCTION app_private.record_voucher_submission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_is_new_submission boolean := TG_OP = 'INSERT' OR OLD.vendor_review_status <> 'pending';
  -- Every edit by a manager sends a new vendor_submitted_at with vendor_submitted_by. Other
  -- updates, such as a review or an edit by an earlier release, leave both as they were.
  v_names_manager boolean := TG_OP = 'INSERT' OR NEW.vendor_submitted_at IS DISTINCT FROM OLD.vendor_submitted_at;
  v_outlets uuid[] := ARRAY[NEW.outlet_id];
  v_assigned uuid[];
BEGIN
  IF TG_OP = 'INSERT' THEN NEW.vendor_submitted_by := coalesce(NEW.vendor_submitted_by, NEW.created_by); END IF;
  IF v_is_new_submission AND NOT v_names_manager THEN NEW.vendor_submitted_by := NULL; END IF;

  -- The time itself is set here. A change to a voucher that waits already keeps its period.
  NEW.vendor_submitted_at := CASE WHEN v_is_new_submission THEN clock_timestamp() ELSE OLD.vendor_submitted_at END;

  IF NEW.vendor_submitted_by IS NOT NULL AND v_names_manager THEN
    -- Moving a voucher to another outlet needs both outlets.
    IF TG_OP = 'UPDATE' AND OLD.outlet_id IS DISTINCT FROM NEW.outlet_id THEN v_outlets := v_outlets || OLD.outlet_id; END IF;
    -- Removing a manager locks the outlet first; the same order here avoids a deadlock.
    PERFORM 1 FROM public.outlets o WHERE o.id = ANY (v_outlets) AND o.vendor_id = NEW.vendor_id ORDER BY o.id FOR KEY SHARE;
    v_assigned := ARRAY(SELECT om.outlet_id FROM public.outlet_managers om
      WHERE om.outlet_id = ANY (v_outlets) AND om.user_id = NEW.vendor_submitted_by ORDER BY om.outlet_id FOR SHARE);
    IF cardinality(v_assigned) <> cardinality(v_outlets) THEN RAISE EXCEPTION 'voucher_outlet_not_assigned'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_private.record_voucher_submission() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER vouchers_vendor_submission BEFORE INSERT OR UPDATE ON public.vouchers
  FOR EACH ROW WHEN (NEW.vendor_review_status = 'pending')
  EXECUTE FUNCTION app_private.record_voucher_submission();

CREATE OR REPLACE FUNCTION public.vendor_voucher_page(p_vendor uuid, p_outlets uuid[], p_query text, p_status text, p_page integer, p_size integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with scoped as materialized (
    select id,created_at,case
      when vendor_review_status in ('rejected','draft') then vendor_review_status
      when review_status<>'approved' then review_status
      when vendor_review_status='pending' then 'pending_review'
      when not is_active then 'inactive'
      when valid_from>now() then 'scheduled'
      when valid_until<now() or uses_count>=max_uses then 'expired'
      else 'active' end as badge
    from public.vouchers where vendor_id=p_vendor
      and (p_outlets is null or outlet_id=any(p_outlets))
      and (coalesce(p_query,'')='' or code ilike '%'||p_query||'%' or name ilike '%'||p_query||'%')
  ), filtered as (
    select * from scoped where p_status='all' or badge=p_status
  ), page_rows as (
    select * from filtered order by created_at desc,id desc
    limit least(50,greatest(1,p_size))
    offset (greatest(p_page,1)::bigint-1)*least(50,greatest(1,p_size))
  )
  select jsonb_build_object(
    'total',(select count(*) from filtered),
    'stats',coalesce((select jsonb_object_agg(badge,n) from (
      select badge,count(*) n from scoped group by badge
    ) counts),'{}'::jsonb),
    'items',coalesce((select jsonb_agg(to_jsonb(v) || jsonb_build_object(
      'status',r.badge,
      'owner_review_due_at',case when v.vendor_review_status='pending' and v.review_status in ('approved','pending_review')
        then v.vendor_submitted_at+interval '7 days' end,
      'outlets',case when o.id is not null then
        jsonb_build_object('id',o.id,'name',o.name,'city',o.city,'state',o.state) end
    ) order by r.created_at desc,r.id desc)
    from page_rows r join public.vouchers v on v.id=r.id
    left join public.outlets o on o.id=v.outlet_id and o.vendor_id=v.vendor_id),'[]'::jsonb)
  );
$function$;

REVOKE ALL ON FUNCTION public.vendor_voucher_page(uuid, uuid[], text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vendor_voucher_page(uuid, uuid[], text, text, integer, integer) TO service_role;

-- A voucher the owner is deciding on right now is locked, so it is skipped; if this runs first,
-- the owner's decision finds a changed version and is refused.
CREATE FUNCTION app_private.return_unanswered_vouchers(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.vouchers%ROWTYPE;
  manager record;
  v_vendor_name text;
  v_body text;
  v_key text;
  v_returned integer := 0;
BEGIN
  FOR v IN
    SELECT * FROM public.vouchers
    WHERE vendor_id IS NOT NULL AND vendor_review_status = 'pending'
      AND review_status IN ('approved', 'pending_review')
      AND vendor_submitted_at <= now() - interval '7 days'
    ORDER BY vendor_submitted_at, id
    LIMIT least(500, greatest(1, coalesce(p_limit, 100)))
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.vouchers SET vendor_review_status = 'draft', is_active = false WHERE id = v.id;

    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
    VALUES (NULL, 'voucher.vendor.expired', 'voucher', v.id,
      jsonb_build_object('vendor_review_status', 'pending', 'vendor_submitted_at', v.vendor_submitted_at),
      jsonb_build_object('vendor_review_status', 'draft', 'vendor_id', v.vendor_id, 'outlet_id', v.outlet_id),
      'No owner decision within 7 days');

    SELECT name INTO v_vendor_name FROM public.vendors WHERE id = v.vendor_id;
    v_body := v.name || ' got no decision from the owner within 7 days and is a draft again. You can send it again.';
    FOR manager IN
      SELECT u.id, u.email, u.full_name, u.preferred_locale
      FROM public.outlet_managers om JOIN public.users u ON u.id = om.user_id
      WHERE om.outlet_id = v.outlet_id AND u.status = 'active'
    LOOP
      v_key := 'voucher:returned:' || v.id || ':' || extract(epoch FROM v.vendor_submitted_at) || ':' || manager.id;
      INSERT INTO public.notifications(user_id, vendor_id, outlet_id, audience_role, type, title, body, link, category, metadata, event_key)
      VALUES (manager.id, v.vendor_id, v.outlet_id, 'outlet_manager', 'vendor_voucher_returned',
        'Voucher returned to draft', v_body, '/vendor/vouchers', 'vendor_products',
        jsonb_build_object('entityType', 'voucher', 'entityName', v.name), v_key)
      ON CONFLICT(event_key) WHERE event_key IS NOT NULL DO NOTHING;

      IF nullif(btrim(manager.email), '') IS NOT NULL THEN
        INSERT INTO public.email_outbox(event_key, user_id, to_email, event_type, payload, status, next_attempt_at)
        VALUES (v_key, manager.id, btrim(manager.email), 'vendor_listing_review',
          jsonb_build_object('locale', coalesce(manager.preferred_locale, 'en'), 'recipientName', manager.full_name,
            'vendorName', v_vendor_name, 'reason', v_body, 'reference', v.id, 'actionPath', '/vendor/vouchers',
            'accountStatus', 'review_returned', 'occurredAt', now()),
          'pending', now())
        ON CONFLICT(event_key) DO NOTHING;
      END IF;
    END LOOP;
    v_returned := v_returned + 1;
  END LOOP;
  RETURN v_returned;
END;
$$;
REVOKE ALL ON FUNCTION app_private.return_unanswered_vouchers(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.return_unanswered_vouchers(integer) TO service_role;

CREATE FUNCTION public.return_unanswered_vouchers(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE sql SET search_path = '' AS $$
  SELECT app_private.return_unanswered_vouchers(p_limit);
$$;
REVOKE ALL ON FUNCTION public.return_unanswered_vouchers(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.return_unanswered_vouchers(integer) TO service_role;

-- Event pickups belong to no outlet. Leaving them out here keeps a manager's pages and totals right.
DROP FUNCTION public.list_vendor_redemption_history(uuid, uuid[], uuid, text, text, integer, integer);
CREATE FUNCTION public.list_vendor_redemption_history(p_vendor_id uuid, p_scope_outlet_ids uuid[], p_outlet_id uuid, p_kind text, p_query text, p_page integer, p_page_size integer, p_include_event_pickups boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH args AS (
    SELECT greatest(1, coalesce(p_page, 1)) AS requested_page,
      least(50, greatest(1, coalesce(p_page_size, 15))) AS page_size,
      lower(trim(coalesce(p_query, ''))) AS search_query,
      coalesce(nullif(trim(coalesce(p_kind, 'all')), ''), 'all') AS requested_kind
  ), records AS (
    SELECT r.id::TEXT AS id, 'voucher'::TEXT AS kind, r.redeemed_at,
      o.id AS outlet_id, coalesce(o.name, 'Assigned outlet') AS outlet_name,
      concat_ws(', ', o.city, o.state) AS outlet_location,
      coalesce(v.code, '—') AS item_code, coalesce(v.name, 'Store Voucher') AS item_name,
      CASE WHEN v.voucher_type = 'percent' THEN coalesce(v.discount_value, 0)::TEXT || '% OFF'
        WHEN v.voucher_type = 'fixed' THEN 'RM' || to_char(coalesce(v.discount_value, 0), 'FM999999990.00') || ' OFF'
        ELSE 'Buy ' || coalesce(v.buy_quantity, 1) || ' Free ' || coalesce(v.free_quantity, 1) END AS item_details,
      coalesce(customer.full_name, 'Verified Customer') AS customer_name, coalesce(customer.email, '—') AS customer_email,
      staff.full_name AS staff_name, staff.email AS staff_email, coalesce(v.discount_value, 0)::NUMERIC AS discount_value,
      0::INTEGER AS ticket_admissions
    FROM public.voucher_store_redemptions r
    JOIN public.vouchers v ON v.id = r.voucher_id
    JOIN public.outlets o ON o.id = r.outlet_id AND o.vendor_id = p_vendor_id
    LEFT JOIN public.users customer ON customer.id = r.user_id
    LEFT JOIN public.users staff ON staff.id = r.redeemed_by
    WHERE r.vendor_id = p_vendor_id AND r.outlet_id = ANY(coalesce(p_scope_outlet_ids, ARRAY[]::UUID[]))
      AND (p_outlet_id IS NULL OR r.outlet_id = p_outlet_id)
    UNION ALL
    SELECT e.id::TEXT, 'ticket', e.scanned_at, o.id, coalesce(o.name, 'Assigned outlet'), concat_ws(', ', o.city, o.state),
      coalesce(b.display_id, upper(left(b.id::TEXT, 8))), coalesce(oi.product_name, 'Experience Ticket'),
      coalesce(e.entries_admitted, 0)::TEXT || CASE WHEN e.entries_admitted = 1 THEN ' entry admitted' ELSE ' entries admitted' END, coalesce(u.full_name, 'Guest Ticket Holder'),
      coalesce(u.email, '—'), operator.full_name, operator.email, 0::NUMERIC, greatest(coalesce(e.entries_admitted, 0), 0)::INTEGER
    FROM public.check_in_events e
    JOIN public.bookings b ON b.id = e.booking_id LEFT JOIN public.users operator ON operator.id = e.operator_user_id
    JOIN public.order_items oi ON oi.id = b.order_item_id AND oi.vendor_id = p_vendor_id AND oi.outlet_id = e.outlet_id
    LEFT JOIN public.products product ON product.id = oi.product_id
    JOIN public.outlets o ON o.id = e.outlet_id AND o.vendor_id = p_vendor_id
    LEFT JOIN public.users u ON u.id = b.customer_id
    WHERE e.vendor_id = p_vendor_id AND e.outlet_id = ANY(coalesce(p_scope_outlet_ids, ARRAY[]::UUID[]))
      AND (p_outlet_id IS NULL OR e.outlet_id = p_outlet_id)
      AND (product.id IS NULL OR product.requires_booking IS TRUE OR EXISTS (
        SELECT 1
          FROM public.product_places AS admission_place
         WHERE admission_place.product_id = product.id
           AND admission_place.relation_type = 'admission'
      ))
    UNION ALL
    SELECT b.id::TEXT, 'ticket', b.check_in_at, o.id, coalesce(o.name, 'Assigned outlet'), concat_ws(', ', o.city, o.state),
      coalesce(b.display_id, upper(left(b.id::TEXT, 8))), coalesce(oi.product_name, 'Experience Ticket'),
      coalesce(tp.entries_used, oi.quantity, 1)::TEXT || CASE WHEN coalesce(tp.entries_used, oi.quantity, 1) = 1 THEN ' entry admitted' ELSE ' entries admitted' END, coalesce(u.full_name, 'Guest Ticket Holder'),
      coalesce(u.email, '—'), NULL::TEXT, NULL::TEXT, 0::NUMERIC, greatest(coalesce(tp.entries_used, oi.quantity, 1), 0)::INTEGER
    FROM public.bookings b
    JOIN public.order_items oi ON oi.id = b.order_item_id AND oi.vendor_id = p_vendor_id
    LEFT JOIN public.products product ON product.id = oi.product_id
    JOIN public.outlets o ON o.id = oi.outlet_id AND o.vendor_id = p_vendor_id
    LEFT JOIN public.users u ON u.id = b.customer_id
    LEFT JOIN public.ticket_passes tp ON tp.booking_id = b.id
    WHERE b.check_in_at IS NOT NULL AND oi.outlet_id = ANY(coalesce(p_scope_outlet_ids, ARRAY[]::UUID[]))
      AND (p_outlet_id IS NULL OR oi.outlet_id = p_outlet_id)
      AND (product.id IS NULL OR product.requires_booking IS TRUE OR EXISTS (
        SELECT 1
          FROM public.product_places AS admission_place
         WHERE admission_place.product_id = product.id
           AND admission_place.relation_type = 'admission'
      ))
      AND NOT EXISTS (SELECT 1 FROM public.check_in_events e WHERE e.booking_id = b.id)
    UNION ALL
    SELECT a.id::TEXT, 'food_order'::TEXT, a.created_at, o.id, coalesce(o.name, 'Assigned outlet'), concat_ws(', ', o.city, o.state),
      coalesce(ord.display_id, upper(left(a.entity_id::TEXT, 8))),
      coalesce((SELECT string_agg(DISTINCT item->>'name', ', ') FROM jsonb_array_elements(coalesce(a.after_data->'item_details', '[]'::JSONB)) AS elements(item)), 'Food order'),
      initcap(replace(coalesce(a.after_data->>'mode', 'food'), '_', ' ')) || ' · ' || coalesce(a.after_data->>'items_scanned', '0') || CASE WHEN a.after_data->>'items_scanned' = '1' THEN ' item scanned' ELSE ' items scanned' END,
      coalesce(customer.full_name, 'Verified Customer'), coalesce(customer.email, '—'), staff.full_name, staff.email,
      0::NUMERIC, 0::INTEGER
    FROM public.audit_logs a
    JOIN public.outlets o ON o.id::TEXT = a.after_data->>'outlet_id' AND o.vendor_id = p_vendor_id
    JOIN public.orders ord ON ord.id = a.entity_id
    LEFT JOIN public.users customer ON customer.id = ord.user_id
    LEFT JOIN public.users staff ON staff.id = a.actor_id
    WHERE a.action = 'food_order.scanned' AND a.entity_type = 'order'
      AND a.after_data->>'vendor_id' = p_vendor_id::TEXT
      AND o.id = ANY(coalesce(p_scope_outlet_ids, ARRAY[]::UUID[]))
      AND (p_outlet_id IS NULL OR o.id = p_outlet_id)
    UNION ALL
    SELECT a.id::TEXT, 'event_pickup', a.created_at, loc.id, coalesce(loc.name, 'Event location'), coalesce(loc.address, ''),
      coalesce(ord.display_id, upper(left(a.entity_id::TEXT, 8))),
      coalesce((SELECT string_agg(DISTINCT item->>'name', ', ') FROM jsonb_array_elements(coalesce(a.after_data->'item_details', '[]'::JSONB)) AS elements(item)), 'Event pickup'),
      'Collected', coalesce(customer.full_name, 'Verified Customer'), coalesce(customer.email, '—'), staff.full_name, staff.email,
      0::NUMERIC, 0::INTEGER
    FROM public.audit_logs a
    LEFT JOIN public.orders ord ON ord.id = a.entity_id
    LEFT JOIN public.users customer ON customer.id = ord.user_id
    LEFT JOIN public.users staff ON staff.id = a.actor_id
    LEFT JOIN public.promotion_campaign_locations loc ON loc.id::TEXT = a.after_data->>'location_id'
    WHERE coalesce(p_include_event_pickups, true)
      AND a.action = 'event_pickup.fulfilled' AND a.entity_type = 'order'
      AND a.after_data->>'vendor_id' = p_vendor_id::TEXT
      AND (p_outlet_id IS NULL OR loc.id = p_outlet_id)
    UNION ALL
    SELECT a.id::TEXT, 'retail_pickup', a.created_at, o.id, coalesce(o.name, 'Assigned outlet'), concat_ws(', ', o.city, o.state),
      coalesce(ord.display_id, upper(left(oi.order_id::TEXT, 8))), coalesce(oi.product_name, 'Retail item'), 'Quantity: ' || coalesce(oi.quantity, 0)::TEXT,
      coalesce(customer.full_name, 'Verified Customer'), coalesce(customer.email, '—'), staff.full_name, staff.email,
      0::NUMERIC, 0::INTEGER
    FROM public.audit_logs a
    JOIN public.order_items oi ON oi.id = a.entity_id
    JOIN public.products product ON product.id = oi.product_id AND product.product_type = 'product' AND product.requires_booking IS FALSE
    JOIN public.categories category ON category.id = product.category_id AND category.slug = 'retail'
    JOIN public.outlets o ON o.id = oi.outlet_id AND o.vendor_id = p_vendor_id
    JOIN public.orders ord ON ord.id = oi.order_id
    LEFT JOIN public.users customer ON customer.id = ord.user_id
    LEFT JOIN public.users staff ON staff.id = a.actor_id
    WHERE a.action = 'retail_pickup.fulfilled' AND a.entity_type = 'order_item'
      AND a.after_data->>'vendor_id' = p_vendor_id::TEXT AND a.after_data->>'outlet_id' = oi.outlet_id::TEXT
      AND oi.vendor_id = p_vendor_id AND oi.retail_qr_scanned_at IS NOT NULL
      AND oi.outlet_id = ANY(coalesce(p_scope_outlet_ids, ARRAY[]::UUID[]))
      AND (p_outlet_id IS NULL OR oi.outlet_id = p_outlet_id)
  ), searched AS (
    SELECT r.* FROM records r CROSS JOIN args a
    WHERE a.search_query = '' OR concat_ws(' ', r.item_name, r.item_details, r.item_code, r.customer_name, r.customer_email, r.outlet_name, r.staff_name) ILIKE '%' || a.search_query || '%'
  ), filtered AS (
    SELECT s.* FROM searched s CROSS JOIN args a
    WHERE a.requested_kind = 'all' OR s.kind = a.requested_kind
  ), stats AS (
    SELECT count(*)::INTEGER AS total_count,
      count(*) FILTER (WHERE (redeemed_at AT TIME ZONE 'Asia/Kuala_Lumpur')::DATE = (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::DATE)::INTEGER AS today_count,
      count(*) FILTER (WHERE kind = 'voucher')::INTEGER AS voucher_count,
      coalesce(sum(ticket_admissions) FILTER (WHERE kind = 'ticket'), 0)::INTEGER AS ticket_count,
      count(DISTINCT outlet_id)::INTEGER AS active_outlets_count,
      count(*) FILTER (WHERE kind = 'retail_pickup')::INTEGER AS retail_count,
      count(*) FILTER (WHERE kind = 'event_pickup')::INTEGER AS event_pickup_count,
      count(*) FILTER (WHERE kind = 'food_order')::INTEGER AS food_order_count
    FROM searched
  ), page_counts AS (
    SELECT count(*)::INTEGER AS filtered_total FROM filtered
  ), page_info AS (
    SELECT s.*, pc.filtered_total,
      greatest(1, ceil(pc.filtered_total::NUMERIC / a.page_size)::INTEGER) AS total_pages,
      least(a.requested_page, greatest(1, ceil(pc.filtered_total::NUMERIC / a.page_size)::INTEGER)) AS page,
      a.page_size
    FROM stats s CROSS JOIN page_counts pc CROSS JOIN args a
  )
  SELECT jsonb_build_object(
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id, 'kind', f.kind, 'redeemedAt', f.redeemed_at,
        'outlet', jsonb_build_object('id', f.outlet_id, 'name', f.outlet_name, 'fullName', f.outlet_name, 'location', f.outlet_location),
        'item', jsonb_build_object('code', f.item_code, 'name', f.item_name, 'details', f.item_details, 'discountValue', f.discount_value),
        'customer', jsonb_build_object('name', f.customer_name, 'email', f.customer_email),
        'staff', CASE WHEN f.staff_name IS NULL THEN NULL ELSE jsonb_build_object('name', f.staff_name, 'email', coalesce(f.staff_email, '—')) END
      ) ORDER BY f.redeemed_at DESC, f.id DESC)
      FROM (
        SELECT filtered.* FROM filtered CROSS JOIN page_info
        ORDER BY filtered.redeemed_at DESC, filtered.id DESC
        LIMIT (SELECT page_size FROM page_info)
        OFFSET (SELECT (page - 1) * page_size FROM page_info)
      ) f
    ), '[]'::JSONB),
    'pagination', jsonb_build_object('page', page_info.page, 'pageSize', page_info.page_size, 'total', page_info.filtered_total, 'totalPages', page_info.total_pages),
    'stats', jsonb_build_object('totalCount', page_info.total_count, 'todayCount', page_info.today_count,
      'voucherCount', page_info.voucher_count, 'ticketCount', page_info.ticket_count,
      'activeOutletsCount', page_info.active_outlets_count, 'retailCount', page_info.retail_count,
      'eventPickupCount', page_info.event_pickup_count, 'foodOrderCount', page_info.food_order_count)
  )
  FROM page_info;
$function$;

REVOKE ALL ON FUNCTION public.list_vendor_redemption_history(uuid, uuid[], uuid, text, text, integer, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_vendor_redemption_history(uuid, uuid[], uuid, text, text, integer, integer, boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
