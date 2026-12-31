CREATE OR REPLACE FUNCTION public.claim_event_refund_review(
  p_refund uuid,
  p_actor uuid,
  p_version text,
  p_note text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.refunds%ROWTYPE;
  e jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role'
     OR p_actor IS NULL
     OR NOT public.has_staff_permission(p_actor, 'admin.refunds.manage') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  SELECT * INTO r FROM public.refunds WHERE id = p_refund FOR UPDATE;
  IF NOT FOUND OR r.status <> 'pending' THEN
    RAISE EXCEPTION 'refund_not_pending';
  END IF;
  -- Before the early return for ordinary orders. A guest order has no user_id and passes.
  IF EXISTS (SELECT 1 FROM public.orders o WHERE o.id = r.order_id AND o.user_id = p_actor) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  IF r.auto_process_lease_until IS NOT NULL AND r.auto_process_lease_until > now() THEN
    RAISE EXCEPTION 'refund_auto_process_in_flight';
  END IF;
  IF r.review_claimed_at IS NOT NULL AND r.review_claimed_by IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'refund_review_claimed';
  END IF;
  PERFORM id FROM public.orders WHERE id = r.order_id FOR UPDATE;
  e := app_private.event_refund_evidence(r.id);
  IF jsonb_array_length(e->'items') = 0 THEN
    -- Also claim ordinary orders so preserveReviewClaim blocks concurrent/subsequent Reject after Stripe calls.
    UPDATE public.refunds
       SET review_claimed_at = now(),
           review_claimed_by = p_actor,
           review_note = COALESCE(nullif(btrim(p_note), ''), review_note),
           updated_at = now()
     WHERE id = r.id;
    RETURN jsonb_build_object('event', false);
  END IF;
  IF p_version IS NULL OR p_version IS DISTINCT FROM e->>'version' THEN
    RAISE EXCEPTION 'refund_evidence_changed';
  END IF;
  IF EXISTS(SELECT 1 FROM public.order_items WHERE order_id = r.order_id AND fulfil_status = 'fulfilled')
     AND length(btrim(coalesce(p_note, ''))) < 5 THEN
    RAISE EXCEPTION 'collected_refund_note_required';
  END IF;
  UPDATE public.refunds
     SET review_evidence_version = p_version,
         review_claimed_at = now(),
         review_claimed_by = p_actor,
         review_note = nullif(btrim(p_note), ''),
         updated_at = now()
   WHERE id = r.id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data, note)
  VALUES (p_actor, 'event_refund.review_claimed', 'refund', r.id, jsonb_build_object('evidenceVersion', p_version), p_note);
  RETURN jsonb_build_object('event', true, 'version', p_version);
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_event_refund_review(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_event_refund_review(uuid, uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.reject_order_refund_review(
  p_refund uuid,
  p_actor uuid,
  p_note text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.refunds%ROWTYPE;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role'
     OR p_actor IS NULL
     OR NOT public.has_staff_permission(p_actor, 'admin.refunds.manage') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  SELECT * INTO r FROM public.refunds WHERE id = p_refund FOR UPDATE;
  IF NOT FOUND
     OR r.status <> 'pending'
     OR r.review_claimed_at IS NOT NULL
     OR (r.auto_process_lease_until IS NOT NULL AND r.auto_process_lease_until > now())
     OR r.provider_refund_id IS NOT NULL
     OR r.refund_scope = 'event_payment_compensation' THEN
    RAISE EXCEPTION 'refund_review_in_flight';
  END IF;
  UPDATE public.refunds
     SET status = 'rejected',
         processed_by = p_actor,
         processed_at = now(),
         review_note = p_note,
         updated_at = now()
   WHERE id = r.id;
  INSERT INTO public.notifications(user_id, type, title, body, link, metadata)
  SELECT o.user_id, 'order_refund_rejected', 'Refund request not approved',
         'Your refund request for ' || coalesce(o.display_id, o.id::text) || ' was not approved. Contact support@mylawatan.my if you have questions.',
         '/customer/orders/' || o.id,
         jsonb_build_object('orderReference', coalesce(o.display_id, o.id::text))
    FROM public.orders o
   WHERE o.id = r.order_id
     AND o.user_id IS NOT NULL;
  PERFORM app_private.queue_refund_outcome_mail(r.id);
  RETURN jsonb_build_object('refundId', r.id, 'status', 'rejected');
END;
$function$;

REVOKE ALL ON FUNCTION public.reject_order_refund_review(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_order_refund_review(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.release_event_refund_review_claim(
  p_refund uuid,
  p_actor uuid
)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role'
     OR p_actor IS NULL
     OR NOT public.has_staff_permission(p_actor, 'admin.refunds.manage') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  -- Allow Super Admin takeover so an offline/deactivated claiming admin cannot strand a refund forever.
  UPDATE public.refunds
     SET review_claimed_at = NULL,
         review_claimed_by = NULL,
         updated_at = now()
   WHERE id = p_refund
     AND status = 'pending'
     AND provider_refund_id IS NULL
     AND refund_scope IS DISTINCT FROM 'event_payment_compensation'
     AND (
       review_claimed_by IS NULL
       OR review_claimed_by = p_actor
       OR public.is_super_admin(p_actor)
     );
END;
$function$;

REVOKE ALL ON FUNCTION public.release_event_refund_review_claim(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_event_refund_review_claim(uuid, uuid) TO service_role;
