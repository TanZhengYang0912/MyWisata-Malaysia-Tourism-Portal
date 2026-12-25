-- 1. A stall may only offer products that are on sale: switched-off, archived and unreviewed ones are refused.
-- 2. A refund the system pays back by itself sent the shop two bells and two mails within minutes
--    ("awaiting confirmation", then "completed"). Now only the final result is sent; a failed refund and one that
--    waits for a person still send their own notice. Links open the event reservations, times have no seconds.
-- 3. When one stall leaves, the customer was told that the organiser cancelled. The notice now names the stall,
--    carries values for translation, and signed-in customers get a mail like guests do.
DO $patch$
DECLARE
  v_change text[];
  v_definition text;
  v_changes constant text[][] := ARRAY[
    ['public.write_campaign_listings(uuid,uuid,jsonb)',
     'RAISE EXCEPTION ''product_not_owned'';
      END IF;',
     'RAISE EXCEPTION ''product_not_owned'';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = v_product_id AND p.status = ''active'' AND p.review_status = ''approved'') THEN
        RAISE EXCEPTION ''product_not_on_sale'';
      END IF;'],
    ['app_private.queue_event_exception_vendor_notice(uuid)',
     'IF phase IS NULL THEN RETURN; END IF;',
     'IF phase IS NULL OR (phase=''refund_pending'' AND r.auto_process) THEN RETURN; END IF;'],
    ['app_private.queue_event_exception_vendor_notice(uuid)',
     'coalesce(i.pickup_date::text,''Date pending''),coalesce(s.starts_at::text,''Time pending''),coalesce(s.ends_at::text,''Time pending'')',
     'coalesce(to_char(i.pickup_date,''DD/MM/YYYY''),''Date pending''),coalesce(to_char(s.starts_at,''HH24:MI''),''Time pending''),coalesce(to_char(s.ends_at,''HH24:MI''),''Time pending'')'],
    ['app_private.queue_event_exception_vendor_notice(uuid)',
     '''Event order update'',message||'' ''||details,''/vendor/orders'',category,',
     '''Event order update'',message||'' ''||details,CASE WHEN recipient.outlet_id IS NULL THEN ''/vendor/event-orders'' ELSE ''/vendor/orders'' END,category,'],
    ['app_private.queue_event_exception_vendor_notice(uuid)',
     '''actionPath'',''/vendor/orders''',
     '''actionPath'',CASE WHEN recipient.outlet_id IS NULL THEN ''/vendor/event-orders'' ELSE ''/vendor/orders'' END'],
    ['public.cancel_event_reservations(uuid,uuid,uuid,text)',
     '  v_order_id UUID;
BEGIN',
     '  v_order_id UUID;
  -- A registration id means that one stall left, was removed or ran out of stock, unless its whole location was cancelled.
  v_stall_only BOOLEAN := p_registration_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.promotion_campaign_vendors reg
      JOIN public.promotion_campaign_locations l ON l.id = reg.event_location_id
     WHERE reg.id = p_registration_id AND l.status = ''cancelled'');
  v_notice TEXT := CASE WHEN v_stall_only THEN ''This stall can no longer take your reservation.''
                        ELSE ''The organiser cancelled this reservation.'' END;
BEGIN'],
    ['public.cancel_event_reservations(uuid,uuid,uuid,text)',
     'INSERT INTO public.notifications (user_id, type, title, body, link)',
     'INSERT INTO public.notifications (user_id, type, title, body, link, metadata)'],
    ['public.cancel_event_reservations(uuid,uuid,uuid,text)',
     'CASE WHEN v_order.total_amount = 0 THEN ''The organiser cancelled this reservation.''
                   ELSE ''The organiser cancelled this reservation. Your refund is being processed.'' END,
              ''/customer/orders/'' || v_order.id);',
     'v_notice || CASE WHEN v_order.total_amount = 0 THEN '''' ELSE '' Your refund is being processed.'' END,
              ''/customer/orders/'' || v_order.id,
              jsonb_build_object(''cause'', CASE WHEN v_stall_only THEN ''stall'' ELSE ''organiser'' END,
                                 ''isPaid'', v_order.total_amount > 0, ''orderReference'', v_order.display_id));
      INSERT INTO public.email_outbox (event_key, user_id, to_email, event_type, payload, status, next_attempt_at)
      SELECT ''event-cancelled:'' || v_order.id, u.id, btrim(u.email), ''checkout_succeeded'',
             jsonb_build_object(''recipientName'', u.full_name, ''amountRm'', v_order.total_amount,
               ''reference'', coalesce(v_order.display_id, v_order.id::text), ''orderId'', v_order.id, ''occurredAt'', now(),
               ''reason'', v_notice || '' Paid reservations follow the existing refund process.''),
             ''pending'', now()
        FROM public.users u
       WHERE u.id = v_order.user_id AND u.status = ''active'' AND nullif(btrim(u.email), '''') IS NOT NULL
      ON CONFLICT (event_key) DO NOTHING;'],
    ['public.cancel_event_reservations(uuid,uuid,uuid,text)',
     '''The organiser cancelled this reservation. Paid reservations follow the existing refund process.'');',
     'v_notice || '' Paid reservations follow the existing refund process.'');']
  ];
BEGIN
  FOREACH v_change SLICE 1 IN ARRAY v_changes LOOP
    v_definition := pg_get_functiondef(v_change[1]::regprocedure);
    IF (length(v_definition) - length(replace(v_definition, v_change[2], ''))) / length(v_change[2]) <> 1 THEN
      RAISE EXCEPTION 'event_stall_notice_drift: %', v_change[1];
    END IF;
    EXECUTE replace(v_definition, v_change[2], v_change[3]);
  END LOOP;
END;
$patch$;
