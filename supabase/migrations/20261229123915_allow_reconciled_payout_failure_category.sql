-- Allow 'reconciled' in withdrawal_requests.payout_failure_category so
-- public.reconcile_stuck_withdrawal_payout can complete unlock and failed
-- reconciliation transitions without rolling back.

ALTER TABLE public.withdrawal_requests
  DROP CONSTRAINT IF EXISTS withdrawal_requests_payout_failure_category_check;

ALTER TABLE public.withdrawal_requests
  ADD CONSTRAINT withdrawal_requests_payout_failure_category_check
  CHECK (
    payout_failure_category IS NULL
    OR (payout_failure_category)::text = ANY (
      ARRAY[
        'invalid_destination'::character varying,
        'account_disabled'::character varying,
        'provider_rejected'::character varying,
        'timeout'::character varying,
        'not_configured'::character varying,
        'unknown'::character varying,
        'reconciled'::character varying
      ]::text[]
    )
  );
