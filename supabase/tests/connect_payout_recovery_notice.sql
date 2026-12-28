-- Local stack or branch only. One final notice per super admin once automatic matching gives up.
BEGIN;
SET LOCAL request.jwt.claim.role = 'service_role';
SET LOCAL request.jwt.claims = '{"role":"service_role"}';

DO $$
DECLARE
  v_admins integer;
  v_waiting uuid;
  v_stuck uuid;
  v_solved uuid;
  v_count integer;
BEGIN
  SELECT count(*) INTO v_admins FROM public.users WHERE status = 'active' AND public.is_super_admin(id);
  IF v_admins = 0 THEN RAISE EXCEPTION 'this proof needs a super admin in the seed'; END IF;

  INSERT INTO app_private.connect_payout_recovery_queue (kind, provider_event_id, provider_payout_id, attempts, lease_until)
  VALUES ('unmatched_payout_event', 'evt_proof_waiting', 'po_proof_waiting', 20, now() + interval '1 minute') RETURNING id INTO v_waiting;
  INSERT INTO app_private.connect_payout_recovery_queue (kind, provider_event_id, provider_payout_id, attempts, lease_until, details)
  VALUES ('unmatched_payout_event', 'evt_proof_stuck', 'po_proof_stuck', 20, now() - interval '1 minute', '{"metadataWithdrawalId":"not-a-uuid"}') RETURNING id INTO v_stuck;
  INSERT INTO app_private.connect_payout_recovery_queue (kind, provider_event_id, provider_payout_id, attempts, resolved_at)
  VALUES ('unmatched_payout_event', 'evt_proof_solved', 'po_proof_solved', 20, now()) RETURNING id INTO v_solved;

  PERFORM public.claim_connect_payout_reconciliation(1, 300);
  PERFORM public.claim_connect_payout_reconciliation(1, 300);

  SELECT count(*) INTO v_count FROM public.notifications WHERE event_key LIKE 'connect-recovery-exhausted:' || v_stuck || ':%';
  IF v_count <> v_admins THEN RAISE EXCEPTION 'expected % notices, got %', v_admins, v_count; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.notifications WHERE event_key LIKE 'connect-recovery-exhausted:' || v_stuck || ':%'
      AND body LIKE '%po_proof_stuck%' AND link = '/admin/withdrawals'
  ) THEN RAISE EXCEPTION 'notice does not name the payout'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.notifications
     WHERE event_key LIKE 'connect-recovery-exhausted:' || v_waiting || ':%'
        OR event_key LIKE 'connect-recovery-exhausted:' || v_solved || ':%'
  ) THEN RAISE EXCEPTION 'an entry still being tried, or solved, was reported as stuck'; END IF;

  IF has_function_privilege('authenticated', 'public.claim_connect_payout_reconciliation(integer, integer)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.claim_connect_payout_reconciliation(integer, integer)', 'EXECUTE')
  THEN RAISE EXCEPTION 'claim is open to members'; END IF;
END $$;
ROLLBACK;
