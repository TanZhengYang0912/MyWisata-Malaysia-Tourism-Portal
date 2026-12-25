-- 1. A rejected withdrawal returns the money to the earnings balance, but the receipt still showed it
--    as reserved because only 'failed' was mapped to 'earnings'.
-- 2. The payout report summed the old wallet columns (pending_balance, available_balance), which the
--    ledger no longer writes, so pending and available earnings were wrong.
DO $patch$
DECLARE
  v_change text[];
  v_definition text;
  v_changes constant text[][] := ARRAY[
    ['app_private.get_withdrawal_settlement_proof(uuid)',
     'WHEN v_request.status = ''failed'' THEN ''earnings''',
     'WHEN v_request.status IN (''failed'', ''rejected'') THEN ''earnings'''],
    ['app_private.generate_monthly_payout_report(date,text)',
     'COALESCE(SUM(w.pending_balance), 0)',
     'COALESCE(SUM(w.pending_earnings_sen), 0)::numeric / 100'],
    ['app_private.generate_monthly_payout_report(date,text)',
     'COALESCE(SUM(w.available_balance), 0)',
     'COALESCE(SUM(w.earnings_sen), 0)::numeric / 100']
  ];
BEGIN
  FOREACH v_change SLICE 1 IN ARRAY v_changes LOOP
    v_definition := pg_get_functiondef(v_change[1]::regprocedure);
    IF (length(v_definition) - length(replace(v_definition, v_change[2], ''))) / length(v_change[2]) <> 1 THEN
      RAISE EXCEPTION 'withdrawal_totals_drift: %', v_change[1];
    END IF;
    EXECUTE replace(v_definition, v_change[2], v_change[3]);
  END LOOP;
END;
$patch$;
