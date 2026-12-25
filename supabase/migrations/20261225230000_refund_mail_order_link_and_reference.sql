-- MQ-5: Refund emails to signed-in customers need orderId so the outbox adds a "View your order"
-- button, rejected messages should name support@mylawatan.my, and bell notices need the order
-- display number so two refunds can be told apart.
CREATE OR REPLACE FUNCTION app_private.queue_refund_outcome_mail(p_refund uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE r public.refunds%ROWTYPE; o public.orders%ROWTYPE; recipient text; recipient_name text; mail_type text; mail_key text; message text;
BEGIN
  SELECT * INTO r FROM public.refunds WHERE id = p_refund AND status IN ('processed', 'rejected');
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO o FROM public.orders WHERE id = r.order_id;
  mail_type := CASE r.status WHEN 'processed' THEN 'order_refunded' ELSE 'order_refund_rejected' END;
  message := CASE r.status WHEN 'processed' THEN 'Refund completed using the original funding channels.'
    ELSE 'Your refund request was not approved. Contact support@mylawatan.my if you have questions.' END;
  IF o.user_id IS NULL THEN
    IF o.guest_subject_id IS NULL THEN RETURN; END IF;
    mail_key := CASE r.status WHEN 'processed' THEN 'guest-order-refund:' ELSE 'guest-order-refund-rejected:' END || r.id;
    PERFORM public.queue_guest_order_access(o.id, mail_key, message);
    UPDATE public.email_outbox SET event_type = mail_type, payload = payload || jsonb_build_object('amountRm', r.amount)
     WHERE event_key = mail_key AND status = 'pending';
    RETURN;
  END IF;
  SELECT coalesce(nullif(btrim(o.contact_email), ''), nullif(btrim(u.email), '')), coalesce(nullif(o.contact_name, ''), u.full_name)
    INTO recipient, recipient_name FROM public.users u WHERE u.id = o.user_id;
  IF recipient IS NULL THEN RETURN; END IF;
  INSERT INTO public.email_outbox(event_key, user_id, to_email, event_type, payload, status, next_attempt_at)
  VALUES (mail_type || ':' || r.id, o.user_id, recipient, mail_type,
    jsonb_build_object('locale', o.contact_locale, 'recipientName', recipient_name, 'amountRm', r.amount,
      'orderId', o.id, 'reference', coalesce(o.display_id, o.id::text), 'reason', message, 'occurredAt', now()), 'pending', now())
  ON CONFLICT (event_key) DO NOTHING;
END;
$function$;
REVOKE ALL ON FUNCTION app_private.queue_refund_outcome_mail(uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE
  src text;
  old_text text;
BEGIN
  src := pg_get_functiondef('public.process_wallet_refund(uuid,text,uuid)'::regprocedure);
  old_text := $t$INSERT INTO public.notifications(user_id,type,title,body,link)
  VALUES(v_order.user_id,'order_refund','Refund processed','Your refund was completed using the original payment and wallet funding sources.','/customer/orders/'||v_order.id);$t$;
  IF position(old_text IN src) = 0 THEN RAISE EXCEPTION 'process_wallet_refund_notice_drift'; END IF;
  EXECUTE replace(src, old_text, $t$INSERT INTO public.notifications(user_id,type,title,body,link,metadata)
  VALUES(v_order.user_id,'order_refund','Refund processed','Your refund for '||coalesce(v_order.display_id,v_order.id::text)||' was completed using the original payment and wallet funding sources.','/customer/orders/'||v_order.id,jsonb_build_object('orderReference',coalesce(v_order.display_id,v_order.id::text)));$t$);

  src := pg_get_functiondef('public.reject_order_refund_review(uuid,uuid,text)'::regprocedure);
  old_text := $t$INSERT INTO public.notifications(user_id,type,title,body,link)
 SELECT o.user_id,'order_refund_rejected','Refund request not approved','Your refund request was not approved. Contact support if you have questions.','/customer/orders/'||o.id
   FROM public.orders o WHERE o.id=r.order_id AND o.user_id IS NOT NULL;$t$;
  IF position(old_text IN src) = 0 THEN RAISE EXCEPTION 'reject_order_refund_notice_drift'; END IF;
  EXECUTE replace(src, old_text, $t$INSERT INTO public.notifications(user_id,type,title,body,link,metadata)
 SELECT o.user_id,'order_refund_rejected','Refund request not approved','Your refund request for '||coalesce(o.display_id,o.id::text)||' was not approved. Contact support@mylawatan.my if you have questions.','/customer/orders/'||o.id,jsonb_build_object('orderReference',coalesce(o.display_id,o.id::text))
   FROM public.orders o WHERE o.id=r.order_id AND o.user_id IS NOT NULL;$t$);
END;
$patch$;
