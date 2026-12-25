-- Every room night was opened with 10 rooms whatever the hotel really has, so a type with 3 rooms could be
-- sold 10 times. Nights now use the number the hotel entered; rooms that never had one keep 10.
CREATE OR REPLACE FUNCTION app_private.ensure_stay_nights(p_days integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  v_inserted integer;
BEGIN
  IF p_days IS NULL OR p_days < 1 OR p_days > 730 THEN
    RAISE EXCEPTION 'invalid_stay_horizon';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('app_private.ensure_stay_nights'));

  INSERT INTO public.booking_slots (product_id, outlet_id, starts_at, ends_at, capacity, booked, status)
  SELECT pr.product_id, pr.outlet_id,
         ((v_today + g.k)::timestamp + time '15:00') AT TIME ZONE 'Asia/Kuala_Lumpur',
         ((v_today + g.k + 1)::timestamp + time '12:00') AT TIME ZONE 'Asia/Kuala_Lumpur',
         pr.rooms, 0, 'available'
  FROM (
    SELECT p.id AS product_id, p.outlet_id, COALESCE(p.default_capacity, 10) AS rooms
    FROM public.products p
    WHERE p.category_id = '11111111-0000-0000-0000-000000000008' AND p.status = 'active' AND p.outlet_id IS NOT NULL
    UNION
    SELECT p.id, oo.outlet_id, COALESCE(p.default_capacity, 10)
    FROM public.products p
    JOIN public.outlet_offers oo ON oo.product_id = p.id AND oo.status = 'active'
    JOIN public.outlets o ON o.id = oo.outlet_id AND o.vendor_id = p.vendor_id
    WHERE p.category_id = '11111111-0000-0000-0000-000000000008' AND p.status = 'active' AND p.outlet_id IS NULL
  ) pr
  CROSS JOIN generate_series(0, p_days) AS g(k)
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$function$;

-- Nights are opened 180 days ahead, so a changed room count must also reach the nights that already exist.
-- Nights the hotel adjusted by hand (another number, or "stop selling") keep their own number, and a night
-- never drops below the rooms already booked.
CREATE OR REPLACE FUNCTION app_private.sync_room_night_capacity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private'
AS $function$
BEGIN
  UPDATE public.booking_slots s
  SET capacity_before_stop = COALESCE(NEW.default_capacity, 10)
  WHERE s.product_id = NEW.id AND s.starts_at > now()
    AND (s.starts_at AT TIME ZONE 'Asia/Kuala_Lumpur')::time = time '15:00'
    AND s.capacity_before_stop = COALESCE(OLD.default_capacity, 10);

  UPDATE public.booking_slots s
  SET capacity = GREATEST(COALESCE(NEW.default_capacity, 10), s.booked),
      status = CASE WHEN s.booked >= GREATEST(COALESCE(NEW.default_capacity, 10), s.booked) AND s.booked > 0 THEN 'full' ELSE 'available' END
  WHERE s.product_id = NEW.id
    AND s.starts_at > now()
    AND (s.starts_at AT TIME ZONE 'Asia/Kuala_Lumpur')::time = time '15:00'
    AND s.status IN ('available', 'full')
    AND s.capacity_before_stop IS NULL
    AND (s.capacity = COALESCE(OLD.default_capacity, 10)
      OR (s.capacity = s.booked AND s.booked > COALESCE(OLD.default_capacity, 10)));
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.sync_room_night_capacity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS products_sync_room_nights ON public.products;
CREATE TRIGGER products_sync_room_nights
  AFTER UPDATE OF default_capacity ON public.products
  FOR EACH ROW
  WHEN (NEW.category_id = '11111111-0000-0000-0000-000000000008' AND OLD.default_capacity IS DISTINCT FROM NEW.default_capacity)
  EXECUTE FUNCTION app_private.sync_room_night_capacity();

-- Nights already open still have the old fixed 10, although the hotel had saved its real number.
UPDATE public.booking_slots s
SET capacity = GREATEST(p.default_capacity, s.booked),
    status = CASE WHEN s.booked >= GREATEST(p.default_capacity, s.booked) AND s.booked > 0 THEN 'full' ELSE 'available' END
FROM public.products p
WHERE p.id = s.product_id
  AND p.category_id = '11111111-0000-0000-0000-000000000008'
  AND p.default_capacity IS NOT NULL AND p.default_capacity <> 10
  AND s.starts_at > now()
  AND (s.starts_at AT TIME ZONE 'Asia/Kuala_Lumpur')::time = time '15:00'
  AND s.status IN ('available', 'full')
  AND s.capacity_before_stop IS NULL
  AND s.capacity = 10;
