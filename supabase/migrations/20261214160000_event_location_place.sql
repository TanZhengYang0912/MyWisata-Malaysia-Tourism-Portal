-- An event location can name the listed place (POI) it runs at, so the place
-- page shows that event first. Nullable: most stops are not at a listed place.
-- Writes still go only through save_promotion_campaign_location_protected (ADR-002).

ALTER TABLE public.promotion_campaign_locations
  ADD COLUMN IF NOT EXISTS place_id UUID REFERENCES public.places(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS promotion_campaign_locations_place_idx
  ON public.promotion_campaign_locations (place_id) WHERE place_id IS NOT NULL;

-- Same as the installed definition plus placeId. A link is checked only when it
-- changes, so a location linked to a place that was later hidden still saves.
CREATE OR REPLACE FUNCTION app_private.event_location_input(p_current public.promotion_campaign_locations, p_input jsonb)
RETURNS public.promotion_campaign_locations LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE next_location public.promotion_campaign_locations:=p_current;
BEGIN
  next_location.name:=btrim(p_input->>'name'); next_location.address:=nullif(btrim(p_input->>'address'),'');
  next_location.lat:=(p_input->>'lat')::double precision; next_location.lng:=(p_input->>'lng')::double precision;
  next_location.starts_on:=(p_input->>'startsOn')::date; next_location.ends_on:=(p_input->>'endsOn')::date;
  next_location.opens_at:=(p_input->>'opensAt')::time; next_location.closes_at:=(p_input->>'closesAt')::time;
  IF p_input ? 'maxStalls' THEN next_location.max_stalls:=(p_input->>'maxStalls')::integer; END IF;
  IF p_input ? 'applicationsOpen' THEN next_location.applications_open:=(p_input->>'applicationsOpen')::boolean; END IF;
  IF p_input ? 'applicationsCloseAt' THEN next_location.applications_close_at:=(p_input->>'applicationsCloseAt')::timestamptz; END IF;
  IF p_input ? 'approvalsCloseAt' THEN next_location.approvals_close_at:=(p_input->>'approvalsCloseAt')::timestamptz; END IF;
  IF p_input ? 'setupStartsAt' THEN next_location.setup_starts_at:=(p_input->>'setupStartsAt')::timestamptz; END IF;
  IF p_input ? 'placeId' THEN next_location.place_id:=nullif(p_input->>'placeId','')::uuid; END IF;
  IF next_location.place_id IS NOT NULL AND next_location.place_id IS DISTINCT FROM p_current.place_id
    AND NOT EXISTS (SELECT 1 FROM public.places place WHERE place.id=next_location.place_id AND place.level = 'poi' AND place.status = 'active') THEN
    RAISE EXCEPTION 'promotion_campaign_location_invalid';
  END IF;
  IF next_location.name IS NULL OR char_length(next_location.name) NOT BETWEEN 2 AND 120
    OR (next_location.address IS NOT NULL AND char_length(next_location.address) NOT BETWEEN 3 AND 300)
    OR (next_location.lat IS NULL)<>(next_location.lng IS NULL)
    OR next_location.lat NOT BETWEEN -90 AND 90 OR next_location.lng NOT BETWEEN -180 AND 180
    OR next_location.starts_on IS NULL OR next_location.ends_on IS NULL OR next_location.ends_on<next_location.starts_on
    OR next_location.opens_at IS NULL OR next_location.closes_at IS NULL OR next_location.closes_at<=next_location.opens_at THEN
    RAISE EXCEPTION 'promotion_campaign_location_invalid';
  END IF;
  RETURN next_location;
END; $function$;

-- Same as the installed definition, with place_id written and compared.
CREATE OR REPLACE FUNCTION app_private.save_promotion_campaign_location_protected(p_campaign_id uuid, p_location_id uuid, p_input jsonb, p_expected_updated_at timestamp with time zone, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE l public.promotion_campaign_locations%ROWTYPE; n public.promotion_campaign_locations%ROWTYPE;
  c public.promotion_campaigns%ROWTYPE; before_row jsonb; preview jsonb; queued boolean:=false;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_staff_permission(auth.uid(),'admin.promotion_campaign.manage') THEN RAISE EXCEPTION 'promotion_campaign_permission_required'; END IF;
  PERFORM app_private.lock_event_campaign(p_campaign_id);
  SELECT * INTO c FROM public.promotion_campaigns WHERE id=p_campaign_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'promotion_campaign_not_found'; END IF;
  IF c.status='archived' THEN RAISE EXCEPTION 'promotion_campaign_invalid_transition'; END IF;
  IF p_location_id IS NOT NULL THEN
    SELECT * INTO l FROM public.promotion_campaign_locations WHERE id=p_location_id AND campaign_id=p_campaign_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'promotion_campaign_location_not_found'; END IF;
    preview:=app_private.preview_promotion_campaign_location_change(p_campaign_id,p_location_id,p_input,p_expected_updated_at);
    queued:=(preview->>'affectedVendors')::integer>0;
    before_row:=to_jsonb(l);
  ELSE
    l.id:=gen_random_uuid(); l.campaign_id:=p_campaign_id; l.applications_open:=false; l.status:='active';
  END IF;
  n:=app_private.event_location_input(l,p_input);
  IF n.starts_on<(c.starts_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date OR n.ends_on>(c.ends_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN RAISE EXCEPTION 'promotion_campaign_location_outside_event'; END IF;
  IF p_location_id IS NOT NULL AND (l.name,l.address,l.lat,l.lng,l.starts_on,l.ends_on,l.opens_at,l.closes_at,l.max_stalls,l.applications_open,l.applications_close_at,l.approvals_close_at,l.setup_starts_at,l.place_id)
    IS NOT DISTINCT FROM (n.name,n.address,n.lat,n.lng,n.starts_on,n.ends_on,n.opens_at,n.closes_at,n.max_stalls,n.applications_open,n.applications_close_at,n.approvals_close_at,n.setup_starts_at,n.place_id) THEN
    RETURN to_jsonb(l)||jsonb_build_object('notificationQueued',false);
  END IF;
  PERFORM set_config('mywisata.event_change_reason',coalesce(btrim(p_reason),''),true);
  IF p_location_id IS NULL THEN
    INSERT INTO public.promotion_campaign_locations(id,campaign_id,name,address,lat,lng,starts_on,ends_on,opens_at,closes_at,
      max_stalls,applications_open,applications_close_at,approvals_close_at,setup_starts_at,place_id)
      VALUES(n.id,p_campaign_id,n.name,n.address,n.lat,n.lng,n.starts_on,n.ends_on,n.opens_at,n.closes_at,
        n.max_stalls,n.applications_open,n.applications_close_at,n.approvals_close_at,n.setup_starts_at,n.place_id) RETURNING * INTO n;
  ELSE
    UPDATE public.promotion_campaign_locations SET name=n.name,address=n.address,lat=n.lat,lng=n.lng,
      starts_on=n.starts_on,ends_on=n.ends_on,opens_at=n.opens_at,closes_at=n.closes_at,max_stalls=n.max_stalls,
      applications_open=n.applications_open,applications_close_at=n.applications_close_at,approvals_close_at=n.approvals_close_at,
      setup_starts_at=n.setup_starts_at,place_id=n.place_id,updated_at=clock_timestamp() WHERE id=l.id RETURNING * INTO n;
  END IF;
  INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id,before_data,after_data,note)
    VALUES(auth.uid(),'promotion_campaign_location.save','promotion_campaign_location',n.id,before_row,to_jsonb(n),p_reason);
  PERFORM set_config('mywisata.event_change_reason','',true);
  RETURN to_jsonb(n)||jsonb_build_object('notificationQueued',queued);
END; $function$;

-- Public projection: patch the installed body (its full text lives only in the
-- database after 20261007034900), adding placeId next to each location's hours.
DO $projection$
DECLARE src TEXT; updated TEXT;
BEGIN
  src:=pg_get_functiondef('app_private.get_public_promotion_campaigns(text)'::regprocedure);
  updated:=replace(src,'''closesAt'', to_char(l.closes_at, ''HH24:MI''),',
    '''closesAt'', to_char(l.closes_at, ''HH24:MI''), ''placeId'', l.place_id,');
  IF updated=src THEN RAISE EXCEPTION 'event_public_projection_preflight_required'; END IF;
  EXECUTE updated;
END; $projection$;

NOTIFY pgrst,'reload schema';
