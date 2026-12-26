-- Event stalls belong to the vendor owner. Outlet managers run one outlet; event
-- sales have no outlet, and registrations are already owner-only to submit.
-- Before this, a manager could withdraw a stall (refunding every customer),
-- change event stock and edit pickup times by calling the API or RPC directly.
-- CREATE OR REPLACE keeps the existing grants.

CREATE OR REPLACE FUNCTION app_private.can_manage_vendor_events(p_vendor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.id = p_vendor_id AND v.owner_id = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION app_private.update_campaign_listing(p_listing_id uuid, p_daily_quantity integer, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_vendor_id UUID;
  v_status TEXT;
  v_listing public.promotion_campaign_vendor_products%ROWTYPE;
BEGIN
 PERFORM app_private.lock_event_campaign((SELECT r.campaign_id FROM public.promotion_campaign_vendor_products p JOIN public.promotion_campaign_vendors r ON r.id=p.registration_id WHERE p.id=p_listing_id));
  SELECT reg.vendor_id, reg.status INTO v_vendor_id, v_status
    FROM public.promotion_campaign_vendor_products vp
    JOIN public.promotion_campaign_vendors reg ON reg.id = vp.registration_id
   WHERE vp.id = p_listing_id
     FOR UPDATE OF vp;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;

  IF NOT app_private.can_manage_vendor_events(v_vendor_id) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = v_vendor_id AND v.status = 'approved') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF v_status NOT IN ('pending', 'approved') THEN RAISE EXCEPTION 'not_editable'; END IF;
  IF p_daily_quantity IS NULL OR p_daily_quantity NOT BETWEEN 0 AND 10000 OR p_active IS NULL THEN
    RAISE EXCEPTION 'invalid_product_entry';
  END IF;

  UPDATE public.promotion_campaign_vendor_products
     SET daily_quantity = p_daily_quantity, active = p_active, updated_at = now()
   WHERE id = p_listing_id
   RETURNING * INTO v_listing;

  RETURN to_jsonb(v_listing);
END;
$function$;

NOTIFY pgrst, 'reload schema';
