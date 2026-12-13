-- Service-only bounded cursor for scheduled Trip weather scans.
CREATE TABLE app_private.trip_weather_reminder_cursor (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  last_scheduled_date date,
  last_trip_id text,
  lease_token uuid,
  lease_expires_at timestamptz,
  CHECK ((last_scheduled_date IS NULL) = (last_trip_id IS NULL)),
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL))
);

INSERT INTO app_private.trip_weather_reminder_cursor(singleton) VALUES (true)
ON CONFLICT (singleton) DO NOTHING;

ALTER TABLE app_private.trip_weather_reminder_cursor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE app_private.trip_weather_reminder_cursor FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS trip_items_weather_reminder_scan_idx
  ON public.trip_items (scheduled_date, trip_id, sequence, id)
  WHERE scheduled_date IS NOT NULL;

CREATE OR REPLACE FUNCTION app_private.read_trip_weather_reminder_page(
  p_from date,
  p_through date,
  p_after_date date,
  p_after_trip_id text,
  p_limit integer
)
RETURNS TABLE (
  trip_id text,
  trip_name text,
  user_id uuid,
  user_email text,
  email_verified_at timestamptz,
  preferred_locale text,
  scheduled_date date,
  item_label text,
  latitude double precision,
  longitude double precision
)
LANGUAGE sql STABLE SET search_path = public, app_private, pg_temp AS $$
  WITH day_keys AS (
    SELECT ti.scheduled_date, ti.trip_id
    FROM public.trip_items ti
    JOIN public.trips t ON t.id = ti.trip_id
    JOIN public.users u ON u.id = t.user_id
    WHERE ti.scheduled_date BETWEEN p_from AND p_through
      AND t.start_date IS NOT NULL AND t.end_date IS NOT NULL AND u.status = 'active'
      AND (p_after_date IS NULL OR (ti.scheduled_date, ti.trip_id) > (p_after_date, p_after_trip_id))
      AND EXISTS (
        SELECT 1 FROM public.trip_items located
        WHERE located.trip_id = ti.trip_id AND located.scheduled_date = ti.scheduled_date
          AND located.lat BETWEEN -90 AND 90 AND located.lng BETWEEN -180 AND 180
      )
    GROUP BY ti.scheduled_date, ti.trip_id
    ORDER BY ti.scheduled_date, ti.trip_id
    LIMIT GREATEST(1, LEAST(p_limit, 21))
  )
  SELECT t.id, t.name, t.user_id, u.email, u.email_verified_at,
    u.preferred_locale, days.scheduled_date, anchor.label, anchor.lat, anchor.lng
  FROM day_keys days
  JOIN public.trips t ON t.id = days.trip_id
  JOIN public.users u ON u.id = t.user_id
  CROSS JOIN LATERAL (
    SELECT ti.label, ti.lat, ti.lng
    FROM public.trip_items ti
    WHERE ti.trip_id = days.trip_id AND ti.scheduled_date = days.scheduled_date
      AND ti.lat BETWEEN -90 AND 90 AND ti.lng BETWEEN -180 AND 180
    ORDER BY ti.sequence, ti.id
    LIMIT 1
  ) anchor
  ORDER BY days.scheduled_date, days.trip_id;
$$;

CREATE OR REPLACE FUNCTION public.claim_trip_weather_reminder_targets(
  p_from date,
  p_through date,
  p_limit integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, app_private, pg_temp AS $$
DECLARE
  v_state app_private.trip_weather_reminder_cursor%ROWTYPE;
  v_token uuid;
  v_rows jsonb;
  v_count integer;
  v_last_date date;
  v_last_trip_id text;
  v_has_more boolean;
BEGIN
  SELECT * INTO STRICT v_state
  FROM app_private.trip_weather_reminder_cursor
  WHERE singleton = true
  FOR UPDATE;

  IF v_state.lease_expires_at > clock_timestamp() THEN
    RETURN jsonb_build_object('busy', true, 'rows', '[]'::jsonb);
  END IF;
  IF p_from IS NULL OR p_through IS NULL OR p_through < p_from THEN
    RAISE EXCEPTION 'trip_weather_reminder_date_range_invalid';
  END IF;

  v_token := gen_random_uuid();
  UPDATE app_private.trip_weather_reminder_cursor
  SET lease_token = v_token, lease_expires_at = clock_timestamp() + interval '5 minutes'
  WHERE singleton = true;

  SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.scheduled_date, page.trip_id), '[]'::jsonb), count(*)
  INTO v_rows, v_count
  FROM (
    SELECT * FROM app_private.read_trip_weather_reminder_page(
      p_from, p_through, v_state.last_scheduled_date, v_state.last_trip_id, p_limit + 1
    )
  ) AS page;

  IF v_count = 0 AND v_state.last_scheduled_date IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.scheduled_date, page.trip_id), '[]'::jsonb), count(*)
    INTO v_rows, v_count
    FROM (
      SELECT * FROM app_private.read_trip_weather_reminder_page(p_from, p_through, NULL, NULL, p_limit + 1)
    ) AS page;
  END IF;

  IF v_count = 0 THEN
    UPDATE app_private.trip_weather_reminder_cursor
    SET last_scheduled_date = NULL, last_trip_id = NULL,
        lease_token = NULL, lease_expires_at = NULL
    WHERE singleton = true;
    RETURN jsonb_build_object('busy', false, 'rows', '[]'::jsonb);
  END IF;

  v_has_more := v_count > GREATEST(1, LEAST(p_limit, 20));
  v_rows := (
    SELECT coalesce(jsonb_agg(value), '[]'::jsonb)
    FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS rows(value, ordinal)
    WHERE ordinal <= GREATEST(1, LEAST(p_limit, 20))
  );
  SELECT (value->>'scheduled_date')::date, value->>'trip_id'
  INTO v_last_date, v_last_trip_id
  FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS rows(value, ordinal)
  ORDER BY ordinal DESC LIMIT 1;

  RETURN jsonb_build_object(
    'busy', false,
    'leaseToken', v_token,
    'rows', v_rows,
    'lastScheduledDate', v_last_date,
    'lastTripId', v_last_trip_id,
    'hasMore', v_has_more
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_trip_weather_reminder_targets(
  p_lease_token uuid,
  p_success boolean,
  p_last_scheduled_date date DEFAULT NULL,
  p_last_trip_id text DEFAULT NULL,
  p_has_more boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, app_private, pg_temp AS $$
DECLARE
  v_updated integer;
BEGIN
  UPDATE app_private.trip_weather_reminder_cursor
  SET last_scheduled_date = CASE WHEN NOT p_success THEN last_scheduled_date WHEN p_has_more THEN p_last_scheduled_date ELSE NULL END,
      last_trip_id = CASE WHEN NOT p_success THEN last_trip_id WHEN p_has_more THEN p_last_trip_id ELSE NULL END,
      lease_token = NULL,
      lease_expires_at = NULL
  WHERE singleton = true AND lease_token = p_lease_token;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$$;

REVOKE ALL ON FUNCTION app_private.read_trip_weather_reminder_page(date,date,date,text,integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.claim_trip_weather_reminder_targets(date,date,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_trip_weather_reminder_targets(uuid,boolean,date,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_trip_weather_reminder_targets(date,date,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_trip_weather_reminder_targets(uuid,boolean,date,text,boolean) TO service_role;

-- Preserve every currently installed event type while adding this operational mail.
DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression
  FROM pg_constraint
  WHERE conrelid = 'public.email_outbox'::regclass
    AND conname = 'email_outbox_event_type_check';
  IF expression IS NULL THEN
    RAISE EXCEPTION 'email_outbox_constraint_preflight_required';
  END IF;
  ALTER TABLE public.email_outbox DROP CONSTRAINT email_outbox_event_type_check;
  EXECUTE 'ALTER TABLE public.email_outbox ADD CONSTRAINT email_outbox_event_type_check CHECK (('
    || expression || ') OR event_type = ''trip_weather_risk'')';
END;
$$;

-- A queued reminder must not be delivered after the recipient email changes,
-- loses verification, or the account is deactivated.
CREATE OR REPLACE FUNCTION public.finish_email_outbox_delivery(
  p_id uuid,
  p_token uuid,
  p_outcome text,
  p_message_id text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e public.email_outbox%ROWTYPE;
BEGIN
  PERFORM app_private.require_email_delivery_service();
  SELECT * INTO e FROM public.email_outbox WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR p_token IS NULL OR e.lease_token IS DISTINCT FROM p_token THEN RETURN false; END IF;
  IF e.status = 'sent' THEN RETURN p_outcome = 'sent' AND e.delivery_state = 'accepted'; END IF;
  IF e.status = 'cancelled' THEN RETURN p_outcome = 'cancel'; END IF;

  IF p_outcome = 'sent' AND e.delivery_state IN ('in_flight','unknown')
    AND length(btrim(coalesce(p_message_id,''))) BETWEEN 1 AND 255 THEN
    UPDATE public.email_outbox SET status = 'sent', delivery_state = 'accepted', smtp_message_id = p_message_id,
      sent_at = now(), updated_at = now(), lease_expires_at = NULL, last_error = NULL,
      payload = payload - 'guestAccessToken' WHERE id = p_id;
  ELSIF p_outcome = 'retry' AND e.delivery_state IN ('ready','in_flight') THEN
    UPDATE public.email_outbox SET status = 'failed', delivery_state = 'ready', delivery_started_at = NULL,
      lease_expires_at = NULL, last_error = 'email_delivery_retryable',
      next_attempt_at = now() + interval '1 minute', updated_at = now() WHERE id = p_id;
  ELSIF p_outcome = 'unknown' AND e.delivery_state = 'in_flight' THEN
    UPDATE public.email_outbox SET status = 'failed', delivery_state = 'unknown',
      last_error = 'email_delivery_unknown', lease_expires_at = NULL, updated_at = now() WHERE id = p_id;
  ELSIF p_outcome = 'cancel' AND e.status = 'sending' AND e.delivery_state = 'ready' THEN
    UPDATE public.email_outbox SET status = 'cancelled', lease_expires_at = NULL,
      last_error = NULL, updated_at = now() WHERE id = p_id;
  ELSE
    RETURN false;
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.finish_email_outbox_delivery(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_email_outbox_delivery(uuid,uuid,text,text) TO service_role;

NOTIFY pgrst, 'reload schema';
;
