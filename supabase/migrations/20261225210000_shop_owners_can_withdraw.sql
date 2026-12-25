-- Shop earnings are paid into the owner's own wallet, but the withdrawal guard reused the
-- "customer who is not a vendor" rule that keeps shop owners out of the affiliate programme.
-- With that rule no shop owner could ever set up a payout account or withdraw.
-- A withdrawal only ever moves the caller's own earnings. Shop owners may now ask for one; who else
-- may, and the email, phone, profile, KYC and affiliate rules, all stay exactly as they were.
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('public.capability_hard_guard(uuid,text)'::regprocedure);
  v_change text[];
  v_changes constant text[][] := ARRAY[
    ['v_roles jsonb; v_customer boolean;',
     'v_roles jsonb; v_customer boolean; v_wallet_holder boolean;'],
    ['AND NOT (v_roles ? ''outlet_manager'');',
     'AND NOT (v_roles ? ''outlet_manager'');
  v_wallet_holder := v_customer OR v_roles ? ''vendor_owner'';'],
    ['''wallet.request_withdrawal'') THEN
    IF NOT v_customer THEN',
     '''wallet.request_withdrawal'') THEN
    IF NOT (CASE WHEN p_capability_key=''wallet.request_withdrawal'' THEN v_wallet_holder ELSE v_customer END) THEN']
  ];
BEGIN
  IF md5(v_definition) <> 'e2ec6870e76ad0beedafce713c75238e' THEN
    RAISE EXCEPTION 'capability_hard_guard_drift: %', md5(v_definition);
  END IF;
  FOREACH v_change SLICE 1 IN ARRAY v_changes LOOP
    IF (length(v_definition) - length(replace(v_definition, v_change[1], ''))) / length(v_change[1]) <> 1 THEN
      RAISE EXCEPTION 'capability_hard_guard_drift: %', v_change[1];
    END IF;
    v_definition := replace(v_definition, v_change[1], v_change[2]);
  END LOOP;
  EXECUTE v_definition;
END;
$patch$;
