-- Customers ask to be reminded the day before an event location starts.
-- location_id NULL = every location of the campaign that has not started yet.
-- The (location_id, campaign_id) foreign key keeps a location reminder inside its own campaign.
CREATE TABLE IF NOT EXISTS public.promotion_campaign_reminders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES public.promotion_campaigns(id) ON DELETE CASCADE,
  location_id UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT promotion_campaign_reminders_location_fk FOREIGN KEY (location_id, campaign_id)
    REFERENCES public.promotion_campaign_locations(id, campaign_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS promotion_campaign_reminders_unique
  ON public.promotion_campaign_reminders (user_id, campaign_id, COALESCE(location_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS promotion_campaign_reminders_location_idx
  ON public.promotion_campaign_reminders (location_id) WHERE location_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS promotion_campaign_reminders_campaign_idx
  ON public.promotion_campaign_reminders (campaign_id) WHERE location_id IS NULL;

ALTER TABLE public.promotion_campaign_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.promotion_campaign_reminders FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.promotion_campaign_reminders TO authenticated;

DROP POLICY IF EXISTS promotion_campaign_reminders_own_select ON public.promotion_campaign_reminders;
CREATE POLICY promotion_campaign_reminders_own_select ON public.promotion_campaign_reminders
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS promotion_campaign_reminders_own_insert ON public.promotion_campaign_reminders;
CREATE POLICY promotion_campaign_reminders_own_insert ON public.promotion_campaign_reminders
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS promotion_campaign_reminders_own_delete ON public.promotion_campaign_reminders;
CREATE POLICY promotion_campaign_reminders_own_delete ON public.promotion_campaign_reminders
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

-- One row per reminder notice sent, so a re-run of the daily cron never sends it twice.
CREATE TABLE IF NOT EXISTS public.promotion_campaign_reminder_deliveries (
  reminder_id UUID NOT NULL REFERENCES public.promotion_campaign_reminders(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.promotion_campaign_locations(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('day_before')),
  sent_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (reminder_id, location_id, kind)
);
CREATE INDEX IF NOT EXISTS promotion_campaign_reminder_deliveries_location_idx
  ON public.promotion_campaign_reminder_deliveries (location_id);

ALTER TABLE public.promotion_campaign_reminder_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.promotion_campaign_reminder_deliveries FROM anon, authenticated;

-- Sends the in-app notice for every public location starting on p_day (default: tomorrow in Malaysia).
-- A user subscribed both to the whole campaign and to that location still gets one notice: any earlier
-- delivery to the same user for that location skips the rest. Delivery and notification commit together.
CREATE OR REPLACE FUNCTION app_private.send_event_stop_reminders(p_day DATE DEFAULT NULL)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_day DATE := COALESCE(p_day, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + 1);
  v_sent INTEGER := 0;
  v_row RECORD;
BEGIN
  FOR v_row IN
    SELECT DISTINCT ON (r.user_id, l.id)
      r.id AS reminder_id, r.user_id, l.id AS location_id, l.name AS location_name, l.address,
      l.starts_on, l.opens_at, l.closes_at, c.slug, c.title
    FROM public.promotion_campaign_locations l
    JOIN public.promotion_campaigns c ON c.id = l.campaign_id
    JOIN public.promotion_campaign_reminders r
      ON r.campaign_id = l.campaign_id AND (r.location_id IS NULL OR r.location_id = l.id)
    WHERE l.starts_on = v_day
      AND l.status = 'active'
      AND c.status = 'approved'
      AND c.ends_at > now()
      AND NOT EXISTS (
        SELECT 1
        FROM public.promotion_campaign_reminder_deliveries d
        JOIN public.promotion_campaign_reminders sent ON sent.id = d.reminder_id
        WHERE d.location_id = l.id AND d.kind = 'day_before' AND sent.user_id = r.user_id
      )
    ORDER BY r.user_id, l.id, (r.location_id IS NULL), r.id
  LOOP
    INSERT INTO public.promotion_campaign_reminder_deliveries (reminder_id, location_id, kind)
    VALUES (v_row.reminder_id, v_row.location_id, 'day_before')
    ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN CONTINUE; END IF;

    INSERT INTO public.notifications (user_id, type, title, body, link)
    VALUES (
      v_row.user_id,
      'event_stop_reminder',
      left(format('%s arrives at %s tomorrow', v_row.title, v_row.location_name), 200),
      format('%s, %s – %s · %s',
        to_char(v_row.starts_on, 'FMDD Mon'),
        to_char(v_row.opens_at, 'FMHH12:MI AM'),
        to_char(v_row.closes_at, 'FMHH12:MI AM'),
        COALESCE(v_row.address, 'Address to be announced')),
      format('/customer/events/%s?stop=%s', v_row.slug, v_row.location_id)
    );
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.send_event_stop_reminders(DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.send_event_stop_reminders(DATE) TO service_role;

CREATE OR REPLACE FUNCTION public.send_event_stop_reminders(p_day DATE DEFAULT NULL)
RETURNS INTEGER
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
  SELECT app_private.send_event_stop_reminders(p_day);
$function$;

REVOKE ALL ON FUNCTION public.send_event_stop_reminders(DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_event_stop_reminders(DATE) TO service_role;

NOTIFY pgrst, 'reload schema';
