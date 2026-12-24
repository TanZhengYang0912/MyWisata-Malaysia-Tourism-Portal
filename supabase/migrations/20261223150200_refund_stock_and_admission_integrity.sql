-- A refund request pauses food, retail and event handover. Ticket admission now
-- follows the same rule, decided under the order lock.
CREATE OR REPLACE FUNCTION public.admit_ticket_pass(p_pass_id uuid, p_vendor_id uuid, p_outlet_id uuid, p_operator_id uuid, p_entries_to_admit integer DEFAULT 1, p_scan_token_id text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_pass public.ticket_passes%ROWTYPE;
  v_booking public.bookings%ROWTYPE;
  v_new_used INT;
  v_new_status TEXT;
  v_event_id UUID;
BEGIN
  IF p_entries_to_admit IS NULL OR p_entries_to_admit < 1 THEN
    RAISE EXCEPTION 'invalid_entries_to_admit';
  END IF;

  -- Lock the order before the pass: a refund takes the same order lock first, so
  -- a ticket is either admitted or refunded, never both, and neither side deadlocks.
  SELECT o.* INTO v_order
    FROM public.ticket_passes tp
    JOIN public.order_items oi ON oi.id = tp.order_item_id
    JOIN public.orders o ON o.id = oi.order_id
   WHERE tp.id = p_pass_id
     FOR SHARE OF o;
  IF FOUND THEN
    IF lower(v_order.status) NOT IN ('paid', 'completed') THEN
      RETURN jsonb_build_object('success', false, 'code', 'ORDER_NOT_PAID',
        'message', 'This ticket cannot be admitted until its order is paid');
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.refunds r
       WHERE r.order_id = v_order.id AND r.status IN ('pending', 'approved', 'processed')
    ) THEN
      RETURN jsonb_build_object('success', false, 'code', 'REFUND_ACTIVE',
        'message', 'This order has a refund request, so its ticket cannot be admitted');
    END IF;
  END IF;

  SELECT * INTO v_pass
    FROM public.ticket_passes
   WHERE id = p_pass_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ticket_pass_not_found';
  END IF;

  IF v_pass.status = 'fully_redeemed' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'PASS_FULLY_REDEEMED',
      'message', 'Ticket pass has already been fully redeemed',
      'entries_used', v_pass.entries_used,
      'entry_limit', v_pass.entry_limit,
      'remaining', 0
    );
  END IF;

  IF v_pass.status <> 'active' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'PASS_INACTIVE',
      'message', 'Ticket pass is ' || v_pass.status,
      'status', v_pass.status
    );
  END IF;

  IF v_pass.valid_from IS NOT NULL AND v_pass.valid_from > now() THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'PASS_NOT_YET_VALID',
      'message', 'Ticket pass validity begins in the future',
      'valid_from', v_pass.valid_from
    );
  END IF;

  IF v_pass.valid_until IS NOT NULL AND v_pass.valid_until < now() THEN
    UPDATE public.ticket_passes SET status = 'expired', updated_at = now() WHERE id = v_pass.id;
    RETURN jsonb_build_object(
      'success', false,
      'code', 'PASS_EXPIRED',
      'message', 'Ticket pass expired',
      'valid_until', v_pass.valid_until
    );
  END IF;

  -- ATOMIC CONCURRENCY CHECK: entries_used + requested <= entry_limit
  IF v_pass.entries_used + p_entries_to_admit > v_pass.entry_limit THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'EXCEEDS_ENTRY_LIMIT',
      'message', 'Requested admission exceeds remaining entries',
      'entries_used', v_pass.entries_used,
      'entry_limit', v_pass.entry_limit,
      'requested', p_entries_to_admit,
      'remaining', v_pass.entry_limit - v_pass.entries_used
    );
  END IF;

  v_new_used := v_pass.entries_used + p_entries_to_admit;
  v_new_status := CASE WHEN v_new_used >= v_pass.entry_limit THEN 'fully_redeemed' ELSE 'active' END;

  UPDATE public.ticket_passes
     SET entries_used = v_new_used,
         status = v_new_status,
         updated_at = now()
   WHERE id = v_pass.id;

  -- Update parent booking
  UPDATE public.bookings
     SET status = CASE WHEN v_new_status = 'fully_redeemed' THEN 'checked_in' ELSE 'in_use' END,
         check_in_at = COALESCE(check_in_at, now()),
         updated_at = now()
   WHERE id = v_pass.booking_id;

  -- If fully redeemed, mark order_item fulfilled
  IF v_new_status = 'fully_redeemed' THEN
    UPDATE public.order_items
       SET fulfil_status = 'fulfilled',
           fulfilled_at = now()
     WHERE id = v_pass.order_item_id;
  END IF;

  -- Log immutable check-in audit event
  INSERT INTO public.check_in_events (
    ticket_pass_id, booking_id, vendor_id, outlet_id, operator_user_id,
    entries_admitted, entries_used_after, scan_token_id, metadata
  ) VALUES (
    v_pass.id, v_pass.booking_id, p_vendor_id, p_outlet_id, p_operator_id,
    p_entries_to_admit, v_new_used, p_scan_token_id, p_metadata
  ) RETURNING id INTO v_event_id;

  RETURN jsonb_build_object(
    'success', true,
    'code', 'CHECKIN_SUCCESS',
    'pass_id', v_pass.id,
    'booking_id', v_pass.booking_id,
    'policy', v_pass.policy,
    'entries_admitted', p_entries_to_admit,
    'entries_used', v_new_used,
    'entry_limit', v_pass.entry_limit,
    'remaining', v_pass.entry_limit - v_new_used,
    'pass_status', v_new_status,
    'event_id', v_event_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admit_ticket_pass(uuid, uuid, uuid, uuid, integer, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admit_ticket_pass(uuid, uuid, uuid, uuid, integer, text, jsonb) TO service_role;

-- Restocking a listing the vendor had hidden must not publish it again.
CREATE OR REPLACE FUNCTION public.write_vendor_variant_atomic(p_vendor uuid, p_actor uuid, p_outlet uuid, p_product uuid, p_variant uuid, p_body jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  prod public.products%rowtype;
  item public.product_variants%rowtype;
  stock public.inventory%rowtype;
  qty integer := (p_body->>'quantity')::integer;
  delta numeric := (p_body->>'priceOffset')::numeric;
  make_default boolean := coalesce((p_body->>'isDefault')::boolean,false);
  next_status text;
  changed boolean := false;
  had_stock boolean;
begin
  perform 1 from public.outlet_managers m
    join public.outlets o on o.id=m.outlet_id
    join public.vendors v on v.id=o.vendor_id
    where m.user_id=p_actor and o.id=p_outlet and v.id=p_vendor
      and v.status='approved' and v.kind='shop' for share of m,o,v;
  if not found then raise exception 'vendor_scope_changed'; end if;
  select * into prod from public.products where id=p_product and vendor_id=p_vendor for update;
  if not found then raise exception 'variant_not_found'; end if;
  if prod.outlet_id is distinct from p_outlet then
    if prod.outlet_id is not null then raise exception 'vendor_scope_changed'; end if;
    perform 1 from public.outlet_offers where product_id=p_product and outlet_id=p_outlet
      and status='active' for share;
    if not found then raise exception 'vendor_scope_changed'; end if;
  end if;
  if p_variant is not null then
    select * into item from public.product_variants where id=p_variant and product_id=p_product for update;
    if not found then raise exception 'variant_not_found'; end if;
  end if;
  if delta is not null and (abs(delta)>100000 or delta<>round(delta,2)
    or prod.base_price+delta<0 or exists (
      select 1 from public.outlet_offers where product_id=p_product and status='active' and price+delta<0
    )) then raise exception 'invalid_variant_price'; end if;
  if qty is not null and (qty<0 or qty>999999 or prod.requires_booking or prod.product_type='digital') then
    raise exception 'invalid_variant_quantity';
  end if;

  if qty is not null then
    select * into stock from public.inventory where variant_id=p_variant and outlet_id=p_outlet for update;
    if coalesce(stock.reserved,0)>qty
      or (p_body ? 'expectedReserved' and coalesce(stock.reserved,0) is distinct from (p_body->>'expectedReserved')::integer)
      or (p_body ? 'expectedUpdatedAt' and stock.updated_at is distinct from (p_body->>'expectedUpdatedAt')::timestamptz)
    then
      return jsonb_build_object('conflict',jsonb_build_object('currentQuantity',stock.quantity,
        'currentReserved',stock.reserved,'currentUpdatedAt',stock.updated_at));
    end if;
  end if;
  had_stock := exists (
    select 1 from public.product_variants pv join public.inventory i on i.variant_id=pv.id
    where pv.product_id=p_product and pv.is_active and i.quantity>i.reserved
  );
  if make_default then
    update public.product_variants set is_default=false
      where product_id=p_product and is_default and id is distinct from p_variant;
    changed := found;
  end if;
  if p_variant is null then
    insert into public.product_variants(product_id,name,price_offset,is_default,sku)
      values (p_product,p_body->>'name',coalesce(delta,0),make_default,p_body->>'sku')
      returning * into item;
    changed := true;
    if not prod.requires_booking and prod.product_type<>'digital' then qty:=coalesce(qty,0); end if;
  elsif (p_body ? 'name' and item.name is distinct from p_body->>'name')
    or (delta is not null and item.price_offset is distinct from delta)
    or (p_body ? 'sku' and item.sku is distinct from p_body->>'sku')
    or (make_default and not item.is_default)
    or (p_body ? 'isActive' and item.is_active is distinct from (p_body->>'isActive')::boolean) then
    update public.product_variants set name=coalesce(p_body->>'name',name),
      price_offset=coalesce(delta,price_offset), sku=coalesce(p_body->>'sku',sku),
      is_default=make_default or is_default, is_active=coalesce((p_body->>'isActive')::boolean,is_active)
      where id=p_variant and product_id=p_product returning * into item;
    changed := true;
  end if;
  if qty is not null and stock.quantity is distinct from qty then
    if stock.id is null then
      insert into public.inventory(variant_id,outlet_id,quantity,reserved) values(item.id,p_outlet,qty,0);
    else
      update public.inventory set quantity=qty,updated_at=clock_timestamp() where id=stock.id;
    end if;
    changed := true;
  end if;
  if changed and p_variant is not null and (qty is not null or p_body ? 'isActive')
    and not prod.requires_booking and prod.product_type<>'digital' and prod.status<>'archived' then
    next_status := case when prod.review_status='approved' and exists (
      select 1 from public.product_variants pv join public.inventory i on i.variant_id=pv.id
      where pv.product_id=p_product and pv.is_active and i.quantity>i.reserved
    ) then 'active' else 'inactive' end;
    -- Switched off while it still had stock means the vendor hid it on purpose.
    if next_status='active' and prod.status='inactive' and had_stock then next_status:='inactive'; end if;
    update public.products set status=next_status where id=p_product and status is distinct from next_status;
  end if;
  return jsonb_build_object('changed',changed,'variant',to_jsonb(item) || jsonb_build_object(
    'inventory',coalesce((select jsonb_agg(to_jsonb(i)) from public.inventory i
      where i.variant_id=item.id and i.outlet_id=p_outlet),'[]'::jsonb)));
end;
$function$;

REVOKE ALL ON FUNCTION public.write_vendor_variant_atomic(uuid, uuid, uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.write_vendor_variant_atomic(uuid, uuid, uuid, uuid, uuid, jsonb) TO service_role;

-- A fully refunded order gives back what the customer never received: unfulfilled
-- stock and places on sessions that have not started. Event items keep their own
-- release (release_event_reservations_on_order_close).
CREATE OR REPLACE FUNCTION app_private.release_refunded_order_stock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_refunded_sen bigint;
BEGIN
  SELECT round(coalesce(sum(r.amount), 0) * 100)::bigint INTO v_refunded_sen
    FROM public.refunds r WHERE r.order_id = NEW.id AND r.status = 'processed';
  -- A part refund (event compensation) leaves the rest of the order with the customer.
  IF v_refunded_sen < round(NEW.total_amount * 100)::bigint THEN RETURN NEW; END IF;

  -- Same lock order as checkout: inventory first, then slots by id.
  PERFORM 1
    FROM public.inventory i
   WHERE EXISTS (
     SELECT 1 FROM public.order_items oi
      WHERE oi.order_id = NEW.id AND oi.slot_id IS NULL AND oi.event_location_id IS NULL
        AND oi.variant_id = i.variant_id AND oi.outlet_id IS NOT DISTINCT FROM i.outlet_id
   )
   ORDER BY i.variant_id, i.outlet_id NULLS FIRST, i.id
     FOR UPDATE;

  UPDATE public.inventory i
     SET quantity = i.quantity + returned.quantity, updated_at = clock_timestamp()
    FROM (
      SELECT oi.variant_id, oi.outlet_id, sum(oi.quantity)::integer AS quantity
        FROM public.order_items oi
       WHERE oi.order_id = NEW.id AND oi.slot_id IS NULL AND oi.event_location_id IS NULL
         -- Food that is ready or already scanned has been prepared and cannot be resold.
         AND (oi.fulfil_status = 'pending' OR (oi.fulfil_status = 'ready' AND oi.food_fulfilment_mode IS NULL))
         AND oi.food_qr_scanned_at IS NULL
         -- Only stock that a checkout really took is given back.
         AND EXISTS (
           SELECT 1 FROM public.checkout_reservations cr
             JOIN public.checkout_sessions cs ON cs.id = cr.checkout_session_id
            WHERE cs.order_id = NEW.id AND cr.kind = 'inventory' AND cr.status = 'committed'
              AND cr.variant_id = oi.variant_id AND cr.outlet_id IS NOT DISTINCT FROM oi.outlet_id
         )
       GROUP BY oi.variant_id, oi.outlet_id
    ) returned
   WHERE i.variant_id = returned.variant_id AND i.outlet_id IS NOT DISTINCT FROM returned.outlet_id;

  -- The order line holds the current slot; the reservation still names the old
  -- one after a reschedule. A stay occupies one slot per night.
  PERFORM 1
    FROM public.booking_slots s
   WHERE EXISTS (
     SELECT 1 FROM public.order_items oi
      WHERE oi.order_id = NEW.id AND oi.slot_id IS NOT NULL
        AND oi.product_id = s.product_id AND oi.outlet_id = s.outlet_id
        AND s.starts_at IN (SELECT oi.slot_starts_at + k * interval '24 hours' FROM generate_series(0, coalesce(oi.nights, 1) - 1) AS k)
   )
   ORDER BY s.id
     FOR UPDATE;

  UPDATE public.booking_slots s
     SET booked = greatest(0, s.booked - returned.quantity),
         status = CASE WHEN s.status = 'full' AND s.booked - returned.quantity < s.capacity THEN 'available' ELSE s.status END
    FROM (
      SELECT night.id, sum(oi.quantity)::integer AS quantity
        FROM public.order_items oi
        JOIN public.bookings b ON b.order_item_id = oi.id AND b.status = 'confirmed'
        LEFT JOIN public.ticket_passes tp ON tp.booking_id = b.id
        JOIN public.booking_slots night
          ON night.product_id = oi.product_id AND night.outlet_id = oi.outlet_id
         AND night.starts_at IN (SELECT oi.slot_starts_at + k * interval '24 hours' FROM generate_series(0, coalesce(oi.nights, 1) - 1) AS k)
       WHERE oi.order_id = NEW.id AND oi.slot_id IS NOT NULL AND oi.event_location_id IS NULL
         AND oi.fulfil_status IN ('pending', 'ready')
         AND oi.slot_starts_at > now()
         AND coalesce(tp.entries_used, 0) = 0
       GROUP BY night.id
    ) returned
   WHERE s.id = returned.id;

  UPDATE public.ticket_passes tp
     SET status = 'voided', updated_at = now()
    FROM public.order_items oi
   WHERE oi.id = tp.order_item_id AND oi.order_id = NEW.id AND tp.status = 'active';

  UPDATE public.bookings b
     SET status = 'cancelled', cancelled_at = now(), updated_at = now()
    FROM public.order_items oi
   WHERE oi.id = b.order_item_id AND oi.order_id = NEW.id AND b.status = 'confirmed';

  UPDATE public.order_items
     SET fulfil_status = 'cancelled'
   WHERE order_id = NEW.id AND event_location_id IS NULL AND fulfil_status IN ('pending', 'ready');

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_private.release_refunded_order_stock() FROM PUBLIC, anon, authenticated;

-- The status change happens once per order, so the stock is given back once.
DROP TRIGGER IF EXISTS orders_release_refunded_stock ON public.orders;
CREATE TRIGGER orders_release_refunded_stock
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW
  WHEN (NEW.status = 'refunded' AND OLD.status IN ('paid', 'completed'))
  EXECUTE FUNCTION app_private.release_refunded_order_stock();
