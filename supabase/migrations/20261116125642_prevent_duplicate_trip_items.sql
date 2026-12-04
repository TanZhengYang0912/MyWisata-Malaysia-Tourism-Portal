CREATE FUNCTION app_private.prevent_duplicate_trip_product()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.source IS DISTINCT FROM 'vendor' OR NEW.experience_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Trip mutations serialize on the parent row; take the same lock here so
  -- concurrent writers cannot both pass the duplicate check.
  PERFORM 1 FROM public.trips WHERE id = NEW.trip_id FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM public.trip_items existing
    WHERE existing.trip_id = NEW.trip_id
      AND existing.experience_id = NEW.experience_id
      AND existing.source = 'vendor'
      AND existing.id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'trip_activity_already_added';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_private.prevent_duplicate_trip_product() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS prevent_duplicate_trip_product ON public.trip_items;
CREATE TRIGGER prevent_duplicate_trip_product
  BEFORE INSERT OR UPDATE OF trip_id, experience_id, source ON public.trip_items
  FOR EACH ROW
  EXECUTE FUNCTION app_private.prevent_duplicate_trip_product();

NOTIFY pgrst, 'reload schema';
;
