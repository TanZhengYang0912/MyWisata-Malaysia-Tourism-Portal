-- Removes the random demo events created by scripts/seed-demo-random-events.sql.
-- Refuses if any order item references them, since deleting would break order history.

BEGIN;

DO $$
DECLARE refs integer;
BEGIN
  SELECT count(*) INTO refs FROM public.order_items oi
   WHERE oi.event_location_id IN (SELECT l.id FROM public.promotion_campaign_locations l
                                    JOIN public.promotion_campaigns c ON c.id = l.campaign_id
                                   WHERE c.slug LIKE 'demo-random-%');
  IF refs > 0 THEN
    RAISE EXCEPTION 'random demo events have % order item(s); resolve those orders before removing', refs;
  END IF;
END $$;

DELETE FROM public.promotion_campaigns
 WHERE slug LIKE 'demo-random-%'
RETURNING slug;

COMMIT;
