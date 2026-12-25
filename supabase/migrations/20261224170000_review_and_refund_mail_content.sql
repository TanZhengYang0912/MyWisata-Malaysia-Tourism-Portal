-- Mail and notices that were missing or unreadable:
-- 1. A listing decision did not say which listing it was about and its mail had no link.
-- 2. Signed-in customers got no mail when a refund completed; nobody was told about a rejected refund.
-- 3. The guest refund mail replaced the order id with the display number, but the sender looks the
--    order up by id, so that mail could never be delivered.
-- 4. The withdrawal approval mail for staff and the payout setup reminder were not in the list of
--    allowed mail types, so storing them always failed.
ALTER TABLE public.email_outbox DROP CONSTRAINT IF EXISTS email_outbox_event_type_check;
ALTER TABLE public.email_outbox ADD CONSTRAINT email_outbox_event_type_check CHECK (event_type = ANY (ARRAY[
  'checkout_succeeded','topup_succeeded','topup_failed','topup_refunded','withdrawal_submitted','withdrawal_approved',
  'staff_withdrawal_approval','withdrawal_hold','withdrawal_resumed','withdrawal_paid','withdrawal_failed','withdrawal_rejected','wallet_adjustment',
  'payout_account_connected','payout_account_disconnected','payout_account_action_required','recommendation_reward_pending','recommendation_reward_available',
  'recommendation_reward_reversed','recommendation_approved','account_suspended','account_unsuspended','account_deleted',
  'account_restored','vendor_order_update','vendor_booking_update','vendor_listing_review','vendor_wallet_update',
  'vendor_account_update','vendor_permission_update','vendor_event_update','order_refunded','order_refund_rejected',
  'kyc_security_alert','trip_weather_risk']));

-- One mail per refund and outcome. The internal review note is never included.
CREATE OR REPLACE FUNCTION app_private.queue_refund_outcome_mail(p_refund uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE r public.refunds%ROWTYPE; o public.orders%ROWTYPE; recipient text; recipient_name text; mail_type text; mail_key text; message text;
BEGIN
  SELECT * INTO r FROM public.refunds WHERE id = p_refund AND status IN ('processed', 'rejected');
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO o FROM public.orders WHERE id = r.order_id;
  mail_type := CASE r.status WHEN 'processed' THEN 'order_refunded' ELSE 'order_refund_rejected' END;
  message := CASE r.status WHEN 'processed' THEN 'Refund completed using the original funding channels.'
    ELSE 'Your refund request was not approved. Contact support if you have questions.' END;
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
      'reference', coalesce(o.display_id, o.id::text), 'reason', message, 'occurredAt', now()), 'pending', now())
  ON CONFLICT (event_key) DO NOTHING;
END;
$function$;
REVOKE ALL ON FUNCTION app_private.queue_refund_outcome_mail(uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE
  src text;
  old_text text;
BEGIN
  -- Refund completed.
  src := pg_get_functiondef('public.process_wallet_refund(uuid,text,uuid)'::regprocedure);
  old_text := $t$'Your refund was completed using the original payment and wallet funding sources.','/customer/wallet');
 ELSE PERFORM app_private.queue_guest_refund_confirmation(v_refund.id); END IF;$t$;
  IF position(old_text IN src) = 0 THEN RAISE EXCEPTION 'process_wallet_refund_patch_drift'; END IF;
  EXECUTE replace(src, old_text, $t$'Your refund was completed using the original payment and wallet funding sources.','/customer/orders/'||v_order.id);
  END IF;
  PERFORM app_private.queue_refund_outcome_mail(v_refund.id);$t$);

  -- Refund rejected.
  src := pg_get_functiondef('public.reject_order_refund_review(uuid,uuid,text)'::regprocedure);
  old_text := $t$review_note=p_note,updated_at=now() WHERE id=r.id;$t$;
  IF position(old_text IN src) = 0 THEN RAISE EXCEPTION 'reject_order_refund_review_patch_drift'; END IF;
  EXECUTE replace(src, old_text, old_text || $t$
 INSERT INTO public.notifications(user_id,type,title,body,link)
 SELECT o.user_id,'order_refund_rejected','Refund request not approved','Your refund request was not approved. Contact support if you have questions.','/customer/orders/'||o.id
   FROM public.orders o WHERE o.id=r.order_id AND o.user_id IS NOT NULL;
 PERFORM app_private.queue_refund_outcome_mail(r.id);$t$);

  -- Listing decisions.
  src := pg_get_functiondef('app_private.queue_catalogue_review_notices()'::regprocedure);
  IF position('  notice_key text;' IN src) = 0
     OR position($t$notice_body := 'Your ' || NEW.entity_type || ' review was ' ||$t$ IN src) = 0
     OR position($t$THEN '/vendor/outlets' ELSE '/vendor/products' END;$t$ IN src) = 0
     OR position($t$'status', NEW.action, 'reviewId', NEW.id)$t$ IN src) = 0
     OR position($t$'reference', NEW.entity_id, 'occurredAt'$t$ IN src) = 0 THEN
    RAISE EXCEPTION 'queue_catalogue_review_notices_patch_drift';
  END IF;
  src := replace(src, '  notice_key text;', E'  notice_key text;\n  item_name text;');
  src := replace(src, $t$notice_body := 'Your ' || NEW.entity_type || ' review was ' ||$t$, $t$item_name := CASE NEW.entity_type
    WHEN 'product' THEN (SELECT p.name FROM public.products p WHERE p.id = NEW.entity_id)
    WHEN 'outlet' THEN (SELECT o.name FROM public.outlets o WHERE o.id = NEW.entity_id)
    WHEN 'voucher' THEN (SELECT v.code FROM public.vouchers v WHERE v.id = NEW.entity_id)
    WHEN 'hotel_profile' THEN (SELECT o.name FROM public.hotel_profile_submissions h JOIN public.outlets o ON o.id = h.outlet_id WHERE h.id = NEW.entity_id)
  END;
  notice_body := 'Your ' || replace(NEW.entity_type, '_', ' ') || ' review' || coalesce(' for "' || item_name || '"', '') || ' was ' ||$t$);
  src := replace(src, $t$THEN '/vendor/outlets' ELSE '/vendor/products' END;$t$,
    $t$THEN '/vendor/outlets' WHEN NEW.entity_type = 'voucher' THEN '/vendor/vouchers' ELSE '/vendor/products' END;$t$);
  src := replace(src, $t$'status', NEW.action, 'reviewId', NEW.id)$t$, $t$'status', NEW.action, 'reviewId', NEW.id, 'entityName', item_name, 'note', nullif(btrim(NEW.note), ''))$t$);
  src := replace(src, $t$'reference', NEW.entity_id, 'occurredAt'$t$, $t$'reference', NEW.entity_id, 'actionPath', notice_link, 'accountStatus', 'review_' || NEW.action, 'occurredAt'$t$);
  EXECUTE src;
END;
$patch$;

DROP FUNCTION app_private.queue_guest_refund_confirmation(uuid);
