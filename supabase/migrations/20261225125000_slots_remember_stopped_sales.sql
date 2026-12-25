-- "Stop selling" lowered the capacity to the guests already booked. A later refund then put the free place back
-- on sale, and nobody could undo the stop because the old capacity was gone. The slot now remembers it.
ALTER TABLE public.booking_slots ADD COLUMN IF NOT EXISTS capacity_before_stop integer;
COMMENT ON COLUMN public.booking_slots.capacity_before_stop IS 'Set while the shop has stopped selling this slot: the capacity to return to. NULL = on sale.';

CREATE OR REPLACE FUNCTION app_private.keep_stopped_slot_closed()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'app_private'
AS $function$
BEGIN
  NEW.capacity := NEW.booked;
  IF NEW.status = 'available' THEN
    NEW.status := 'full';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.keep_stopped_slot_closed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS booking_slots_keep_stopped_closed ON public.booking_slots;
CREATE TRIGGER booking_slots_keep_stopped_closed
  BEFORE UPDATE ON public.booking_slots
  FOR EACH ROW
  WHEN (NEW.capacity_before_stop IS NOT NULL)
  EXECUTE FUNCTION app_private.keep_stopped_slot_closed();
