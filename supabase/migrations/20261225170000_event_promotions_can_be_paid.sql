-- 1. Paying a promotion from wallet earnings always failed: the payment writes the wallet line type
--    'event_promotion_payment', which the two checks on wallet_transactions never allowed.
-- 2. A promotion whose first day has passed could still be approved and paid for. The shop must pick new
--    dates (editing an approved promotion sends it back for review), so nobody pays for days that are over.
ALTER TABLE public.wallet_transactions
  DROP CONSTRAINT wallet_transactions_type_check,
  ADD CONSTRAINT wallet_transactions_type_check CHECK (type = ANY (ARRAY[
    'topup', 'spend', 'earnings', 'withdrawal_reserve', 'withdrawal_complete', 'withdrawal_cancel',
    'earnings_pending', 'earnings_confirm', 'earnings_reverse', 'refund', 'adjustment_credit', 'adjustment_debit',
    'event_promotion_payment'
  ]::text[])),
  DROP CONSTRAINT wt_bucket_type_consistent,
  ADD CONSTRAINT wt_bucket_type_consistent CHECK (
    (type = 'topup' AND bucket = 'topup')
    OR (type IN ('spend', 'refund', 'adjustment_credit', 'adjustment_debit') AND bucket IN ('topup', 'earnings'))
    OR (type IN ('earnings', 'withdrawal_reserve', 'withdrawal_complete', 'withdrawal_cancel', 'event_promotion_payment') AND bucket = 'earnings')
    OR (type IN ('earnings_pending', 'earnings_reverse') AND bucket = 'pending_earnings')
    OR (type = 'earnings_confirm' AND bucket IN ('earnings', 'pending_earnings'))
  );

DO $patch$
DECLARE
  v_change text[];
  v_definition text;
  v_changes constant text[][] := ARRAY[
    ['app_private.review_vendor_event_promotion',
     'IF p_action = ''approve'' THEN
    PERFORM pg_advisory_xact_lock',
     'IF p_action = ''approve'' THEN
    IF v_starts_on < (now() AT TIME ZONE ''Asia/Kuala_Lumpur'')::date THEN RAISE EXCEPTION ''dates_passed''; END IF;
    PERFORM pg_advisory_xact_lock'],
    ['app_private.pay_vendor_event_promotion_from_wallet',
     'IF v_status != ''approved'' THEN RAISE EXCEPTION ''not_payable''; END IF;',
     'IF v_status != ''approved'' THEN RAISE EXCEPTION ''not_payable''; END IF;
  IF v_starts_on < (now() AT TIME ZONE ''Asia/Kuala_Lumpur'')::date THEN RAISE EXCEPTION ''dates_passed''; END IF;'],
    ['app_private.resubmit_vendor_event_promotion',
     'IF NOT v_is_owner THEN RAISE EXCEPTION ''forbidden''; END IF;',
     'IF NOT v_is_owner THEN RAISE EXCEPTION ''forbidden''; END IF;
  IF p_starts_on < (now() AT TIME ZONE ''Asia/Kuala_Lumpur'')::date THEN RAISE EXCEPTION ''dates_passed''; END IF;']
  ];
BEGIN
  FOREACH v_change SLICE 1 IN ARRAY v_changes LOOP
    v_definition := pg_get_functiondef(v_change[1]::regproc);
    IF (length(v_definition) - length(replace(v_definition, v_change[2], ''))) / length(v_change[2]) <> 1 THEN
      RAISE EXCEPTION 'event_promotion_drift: %', v_change[1];
    END IF;
    EXECUTE replace(v_definition, v_change[2], v_change[3]);
  END LOOP;
END
$patch$;
