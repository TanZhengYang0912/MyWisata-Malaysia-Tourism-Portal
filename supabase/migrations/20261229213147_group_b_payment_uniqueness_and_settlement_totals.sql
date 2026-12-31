-- Group B hardening & performance migration:
-- 1. Enforce uniqueness on (provider, provider_payment_id) when present (verified 0 duplicates live).
-- 2. Add covering index + DB-side aggregate RPC for vendor settlements.
-- 3. Add service-role RPC to inspect unresolved Connect payout recovery queue items
--    (including items that exceeded automatic retry attempts).

CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_payment_id_unique_idx
  ON public.payments (provider, provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS order_settlements_vendor_created_idx
  ON public.order_settlements (vendor_id, created_at DESC, id);

CREATE OR REPLACE FUNCTION public.get_vendor_settlement_totals(p_vendor_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'pendingSen', COALESCE(SUM(
      CASE WHEN s.status = 'pending' AND NOT COALESCE(s.is_simulated, false)
        THEN s.vendor_net_sen - s.reversed_amount_sen
        ELSE 0 END
    ), 0)::bigint,
    'clearedSen', COALESCE(SUM(
      CASE WHEN s.status = 'confirmed' AND NOT COALESCE(s.is_simulated, false)
        THEN s.vendor_net_sen - s.reversed_amount_sen
        ELSE 0 END
    ), 0)::bigint,
    'lifetimePlatformFeesSen', COALESCE(SUM(
      CASE WHEN s.status <> 'reversed' AND NOT COALESCE(s.is_simulated, false)
        THEN s.platform_fee_sen
        ELSE 0 END
    ), 0)::bigint
  )
  FROM public.order_settlements s
  WHERE s.vendor_id = p_vendor_id;
$function$;

REVOKE ALL ON FUNCTION public.get_vendor_settlement_totals(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_vendor_settlement_totals(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.get_vendor_settlement_totals(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_vendor_settlement_totals(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.list_connect_payout_recovery_events(p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(row_json ORDER BY created_at ASC)
    FROM (
      SELECT
        q.created_at,
        jsonb_build_object(
          'id', q.id,
          'kind', q.kind,
          'providerEventId', q.provider_event_id,
          'providerPayoutId', q.provider_payout_id,
          'stripeTransferId', q.stripe_transfer_id,
          'stripeAccountId', q.stripe_account_id,
          'withdrawalId', q.withdrawal_id,
          'amountSen', q.amount_sen,
          'currency', q.currency,
          'attempts', q.attempts,
          'needsManualReview', (q.kind = 'paid_transfer_reversed' OR q.attempts >= 20),
          'details', q.details,
          'createdAt', q.created_at,
          'updatedAt', q.updated_at
        ) AS row_json
      FROM app_private.connect_payout_recovery_queue q
      WHERE q.resolved_at IS NULL
      ORDER BY q.created_at ASC
      LIMIT v_limit
    ) sub
  ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.list_connect_payout_recovery_events(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_connect_payout_recovery_events(integer) FROM anon;
REVOKE ALL ON FUNCTION public.list_connect_payout_recovery_events(integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.list_connect_payout_recovery_events(integer) TO service_role;
