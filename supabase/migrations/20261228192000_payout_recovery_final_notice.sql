-- Automatic matching of a Stripe payout stops after 20 tries. Until now it stopped silently, so
-- the entry waited forever. Super admins now get one more notice that names the withdrawal.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.claim_connect_payout_reconciliation(p_limit integer DEFAULT 10, p_lease_seconds integer DEFAULT 300)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 10), 1), 25);
  v_lease integer := LEAST(GREATEST(COALESCE(p_lease_seconds, 300), 30), 1800);
  v_now timestamptz := now();
  v_withdrawals jsonb;
  v_recovery_events jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  -- The lease of the last try must be over: that try may still solve the entry.
  INSERT INTO public.notifications(user_id, type, title, body, link, category, event_key, metadata)
  SELECT admin.id,
         'connect_payout_recovery',
         'A Stripe payout needs a manual check',
         CASE WHEN stuck.withdrawal_id IS NOT NULL
           THEN 'Withdrawal ' || stuck.withdrawal_id::text
           ELSE 'Stripe payout ' || COALESCE(stuck.provider_payout_id, stuck.provider_event_id) END
           || ': Automatic matching stopped after 20 tries. Look it up in Stripe.',
         '/admin/withdrawals' || COALESCE('/' || stuck.withdrawal_id::text, ''),
         'wallet',
         'connect-recovery-exhausted:' || stuck.id::text || ':' || admin.id::text,
         jsonb_build_object('queue_id', stuck.id, 'withdrawal_id', stuck.withdrawal_id, 'kind', 'recovery_exhausted')
    FROM (
      SELECT q.id, q.provider_payout_id, q.provider_event_id,
             -- The webhook's metadata is a hint from Stripe, so only an existing withdrawal is named.
             COALESCE(q.withdrawal_id, hinted.id) AS withdrawal_id
        FROM app_private.connect_payout_recovery_queue q
        LEFT JOIN public.withdrawal_requests hinted ON hinted.id::text = lower(q.details->>'metadataWithdrawalId')
       WHERE q.kind = 'unmatched_payout_event'
         AND q.resolved_at IS NULL
         AND q.attempts >= 20
         AND (q.lease_until IS NULL OR q.lease_until <= v_now)
    ) stuck
    CROSS JOIN (SELECT id FROM public.users WHERE status = 'active' AND public.is_super_admin(id)) admin
  ON CONFLICT (event_key) DO NOTHING;

  WITH candidates AS (
    SELECT wr.id
      FROM public.withdrawal_requests wr
     WHERE wr.status = 'processing'
       AND COALESCE(wr.payout_provider, 'stripe_connect') = 'stripe_connect'
       AND wr.stripe_payout_id IS NOT NULL
       AND wr.updated_at <= v_now - interval '5 minutes'
       AND (wr.payout_execution_claimed_at IS NULL OR wr.payout_execution_claimed_at <= v_now - make_interval(secs => v_lease))
     ORDER BY wr.updated_at ASC
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.withdrawal_requests wr
       SET payout_execution_claimed_at = v_now
      FROM candidates
     WHERE wr.id = candidates.id
    RETURNING wr.id, wr.user_id, wr.amount, wr.stripe_transfer_id, wr.stripe_payout_id, wr.destination_provider_reference
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'userId', user_id,
    'amountSen', ROUND(amount * 100)::bigint,
    'stripeTransferId', stripe_transfer_id,
    'stripePayoutId', stripe_payout_id,
    'stripeAccountId', destination_provider_reference
  )), '[]'::jsonb)
    INTO v_withdrawals
    FROM claimed;

  WITH queue_candidates AS (
    SELECT q.id
      FROM app_private.connect_payout_recovery_queue q
     WHERE q.kind = 'unmatched_payout_event'
       AND q.resolved_at IS NULL
       AND q.attempts < 20
       AND q.next_retry_at <= v_now
       AND (q.lease_until IS NULL OR q.lease_until <= v_now)
     ORDER BY q.next_retry_at ASC, q.created_at ASC
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  ), queue_claimed AS (
    UPDATE app_private.connect_payout_recovery_queue q
       SET lease_until = v_now + make_interval(secs => v_lease),
           attempts = q.attempts + 1,
           next_retry_at = v_now + interval '10 minutes',
           updated_at = v_now
      FROM queue_candidates
     WHERE q.id = queue_candidates.id
    RETURNING q.id, q.provider_event_id, q.provider_payout_id, q.stripe_transfer_id, q.stripe_account_id, q.withdrawal_id, q.amount_sen, q.currency, q.details
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'providerEventId', provider_event_id,
    'providerPayoutId', provider_payout_id,
    'stripeTransferId', stripe_transfer_id,
    'stripeAccountId', stripe_account_id,
    'withdrawalId', withdrawal_id,
    'amountSen', amount_sen,
    'currency', currency,
    'details', details
  )), '[]'::jsonb)
    INTO v_recovery_events
    FROM queue_claimed;

  RETURN jsonb_build_object(
    'withdrawals', v_withdrawals,
    'recoveryEvents', v_recovery_events
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_connect_payout_reconciliation(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_connect_payout_reconciliation(integer, integer) TO service_role;
