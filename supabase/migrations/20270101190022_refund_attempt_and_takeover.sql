-- The review claim says who works on a refund. The new column says whether money may have moved.
SET lock_timeout = '5s';

ALTER TABLE public.refunds ADD COLUMN provider_attempt_id uuid;
COMMENT ON COLUMN public.refunds.provider_attempt_id IS
  'Written before money can leave, right before the Stripe request or the manual refund record, and part of the Stripe idempotency key. Removed only on proof that no money moved. While it is set, the refund cannot be rejected or released.';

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
     OR r.provider_attempt_id IS NOT NULL
     OR r.refund_scope = 'event_payment_compensation' THEN
    RAISE EXCEPTION 'refund_review_in_flight';
  END IF;
  UPDATE public.refunds
     SET status = 'rejected',
         processed_by = p_actor,
         processed_at = now(),
         review_note = p_note,
         provider_failure_code = NULL,
         provider_failure_message = NULL,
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
  -- Another admin's claim moves only through take_over_refund_review, which leaves an audit row.
  UPDATE public.refunds
     SET review_claimed_at = NULL,
         review_claimed_by = NULL,
         updated_at = now()
   WHERE id = p_refund
     AND status = 'pending'
     AND review_claimed_by = p_actor
     AND provider_refund_id IS NULL
     AND provider_attempt_id IS NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.release_event_refund_review_claim(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_event_refund_review_claim(uuid, uuid) TO service_role;

-- Moves the claim and never clears it, so a taken over refund stays closed to Reject.
CREATE OR REPLACE FUNCTION public.take_over_refund_review(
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
  v_note text := btrim(coalesce(p_note, ''));
BEGIN
  -- Unlike the older refund functions, this asks for a real super admin, not admin.refunds.manage.
  IF coalesce(auth.role(), '') <> 'service_role'
     OR p_actor IS NULL
     OR NOT public.is_super_admin(p_actor) THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  IF char_length(v_note) NOT BETWEEN 10 AND 500 THEN
    RAISE EXCEPTION 'refund_reason_invalid';
  END IF;
  SELECT * INTO r FROM public.refunds WHERE id = p_refund FOR UPDATE;
  IF NOT FOUND OR r.status <> 'pending' THEN
    RAISE EXCEPTION 'refund_not_pending';
  END IF;
  -- A guest order has no user_id and passes.
  IF EXISTS (SELECT 1 FROM public.orders o WHERE o.id = r.order_id AND o.user_id = p_actor) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  IF r.review_claimed_by IS NULL OR r.review_claimed_by = p_actor THEN
    RAISE EXCEPTION 'refund_not_locked';
  END IF;
  UPDATE public.refunds
     SET review_claimed_by = p_actor,
         updated_at = now()
   WHERE id = r.id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (p_actor, 'refund.review_taken_over', 'refund', r.id,
          jsonb_build_object('claimedBy', r.review_claimed_by, 'claimedAt', r.review_claimed_at),
          jsonb_build_object('claimedBy', p_actor), v_note);
  RETURN jsonb_build_object('refundId', r.id);
END;
$function$;

REVOKE ALL ON FUNCTION public.take_over_refund_review(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_over_refund_review(uuid, uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';
