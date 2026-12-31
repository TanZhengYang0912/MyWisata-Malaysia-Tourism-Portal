-- Require an existing row when resolving a Connect payout recovery queue item
-- while keeping duplicate resolutions of an already-resolved item idempotent
-- without overwriting its original resolution metadata or timestamp.
CREATE OR REPLACE FUNCTION public.resolve_connect_payout_recovery_event(
  p_queue_id uuid,
  p_withdrawal_id uuid DEFAULT NULL,
  p_note text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  UPDATE app_private.connect_payout_recovery_queue
     SET resolved_at = now(),
         lease_until = NULL,
         withdrawal_id = COALESCE(p_withdrawal_id, withdrawal_id),
         resolution_note = LEFT(NULLIF(BTRIM(COALESCE(p_note, '')), ''), 500),
         updated_at = now()
   WHERE id = p_queue_id
     AND resolved_at IS NULL;

  IF NOT FOUND THEN
    IF NOT EXISTS (
      SELECT 1
      FROM app_private.connect_payout_recovery_queue
      WHERE id = p_queue_id
    ) THEN
      RAISE EXCEPTION 'recovery_event_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.resolve_connect_payout_recovery_event(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_connect_payout_recovery_event(uuid, uuid, text) FROM anon;
REVOKE ALL ON FUNCTION public.resolve_connect_payout_recovery_event(uuid, uuid, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_connect_payout_recovery_event(uuid, uuid, text) TO service_role;
