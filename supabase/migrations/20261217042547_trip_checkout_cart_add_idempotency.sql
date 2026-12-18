CREATE TABLE app_private.trip_checkout_cart_add_receipts (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  -- Keep the receipt if the cart line is later removed so a delayed retry cannot add it again.
  cart_item_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trip_checkout_cart_add_receipts_owner_request_key UNIQUE (user_id, request_id)
);

ALTER TABLE app_private.trip_checkout_cart_add_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE app_private.trip_checkout_cart_add_receipts FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.add_trip_checkout_cart_item(
  p_user_id uuid,
  p_request_id uuid,
  p_variant_id uuid,
  p_slot_id uuid,
  p_outlet_id uuid,
  p_qty integer,
  p_nights integer,
  p_unit_price numeric,
  p_stay_details jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_existing_hash text;
  v_cart_item_id uuid;
  v_request_hash text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'cart_owner_required' USING ERRCODE = '22023';
  END IF;

  IF p_request_id IS NULL THEN
    RETURN app_private.upsert_cart_item_core(
      p_user_id, NULL, p_variant_id, p_slot_id, p_outlet_id, p_qty, p_nights, p_unit_price, p_stay_details
    );
  END IF;

  -- Bind the durable receipt to the values this function will actually write.
  v_request_hash := encode(extensions.digest(convert_to(jsonb_build_object(
    'variant_id', p_variant_id,
    'slot_id', p_slot_id,
    'outlet_id', p_outlet_id,
    'quantity', p_qty,
    'nights', COALESCE(p_nights, 1),
    'unit_price', ROUND(COALESCE(p_unit_price, 0), 2),
    'stay_details', p_stay_details
  )::text, 'UTF8'), 'sha256'), 'hex');

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_request_id::text, 0));

  SELECT receipt.request_hash, receipt.cart_item_id
    INTO v_existing_hash, v_cart_item_id
    FROM app_private.trip_checkout_cart_add_receipts AS receipt
   WHERE receipt.user_id = p_user_id
     AND receipt.request_id = p_request_id;

  IF FOUND THEN
    IF v_existing_hash IS DISTINCT FROM v_request_hash THEN
      RAISE EXCEPTION 'idempotency_key_reused' USING ERRCODE = '23505';
    END IF;
    RETURN v_cart_item_id;
  END IF;

  v_cart_item_id := app_private.upsert_cart_item_core(
    p_user_id,
    NULL,
    p_variant_id,
    p_slot_id,
    p_outlet_id,
    p_qty,
    p_nights,
    p_unit_price,
    p_stay_details
  );

  INSERT INTO app_private.trip_checkout_cart_add_receipts (user_id, request_id, request_hash, cart_item_id)
  VALUES (p_user_id, p_request_id, v_request_hash, v_cart_item_id);

  RETURN v_cart_item_id;
END;
$function$;

-- Retain the legacy grant until the application cutover; revoke it only in the
-- later hardening migration after the customer cart route uses this RPC.

REVOKE ALL ON FUNCTION public.add_trip_checkout_cart_item(uuid, uuid, uuid, uuid, uuid, integer, integer, numeric, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.add_trip_checkout_cart_item(uuid, uuid, uuid, uuid, uuid, integer, integer, numeric, jsonb)
  TO service_role;

CREATE OR REPLACE FUNCTION public.purge_expired_trip_checkout_cart_adds(p_batch_size integer DEFAULT 100)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_deleted integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  DELETE FROM app_private.trip_checkout_cart_add_receipts AS receipt
   WHERE receipt.ctid IN (
     SELECT expired.ctid
       FROM app_private.trip_checkout_cart_add_receipts AS expired
      WHERE expired.created_at < now() - interval '90 days'
      ORDER BY expired.created_at, expired.user_id, expired.request_id
      FOR UPDATE SKIP LOCKED
      LIMIT LEAST(COALESCE(p_batch_size, 100), 100)
   );

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$function$;

REVOKE ALL ON FUNCTION public.purge_expired_trip_checkout_cart_adds(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_trip_checkout_cart_adds(integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';
