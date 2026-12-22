-- Enforce per_customer_limit consistently across online redemptions, active
-- checkout holds, and in-store voucher redemptions, and expose an authenticated
-- usage counter RPC for /api/vouchers/validate.

DO $patch$
DECLARE
  src TEXT;
  target TEXT := 'SELECT count(*) INTO v_existing_redemptions FROM public.voucher_redemptions WHERE voucher_id = v_voucher.id AND user_id = v_user;';
  replacement TEXT := 'SELECT (SELECT count(*) FROM public.voucher_redemptions WHERE voucher_id = v_voucher.id AND user_id = v_user) + (SELECT count(*) FROM public.voucher_store_redemptions WHERE voucher_id = v_voucher.id AND user_id = v_user) INTO v_existing_redemptions;';
  changed TEXT;
BEGIN
  src := pg_get_functiondef('public.checkout_transaction_core(uuid,uuid[],text,text,text,numeric,numeric,numeric,text,jsonb,uuid,uuid,jsonb)'::regprocedure);
  IF position(target IN src) = 0 THEN
    RAISE EXCEPTION 'checkout_transaction_core_voucher_limit_patch_drift';
  END IF;
  changed := replace(src, target, replacement);
  EXECUTE changed;
END;
$patch$;

DO $patch$
DECLARE
  src TEXT;
  target TEXT := 'IF v_claim.expires_at IS NOT NULL AND v_claim.expires_at < NOW() THEN
    RAISE EXCEPTION ''store_redemption_claim_expired'';
  END IF;';
  replacement TEXT := 'IF v_claim.expires_at IS NOT NULL AND v_claim.expires_at < NOW() THEN
    RAISE EXCEPTION ''store_redemption_claim_expired'';
  END IF;
  IF v_voucher.per_customer_limit IS NOT NULL AND (
    (SELECT count(*) FROM public.voucher_redemptions WHERE voucher_id = v_voucher.id AND user_id = v_claim.user_id)
    + (SELECT count(*) FROM public.voucher_holds WHERE voucher_id = v_voucher.id AND user_id = v_claim.user_id AND status = ''held'')
    + (SELECT count(*) FROM public.voucher_store_redemptions WHERE voucher_id = v_voucher.id AND user_id = v_claim.user_id)
  ) >= v_voucher.per_customer_limit THEN
    RAISE EXCEPTION ''store_redemption_customer_limit_reached'';
  END IF;';
  changed TEXT;
BEGIN
  src := pg_get_functiondef('public.redeem_store_voucher(uuid,uuid,uuid,uuid,uuid,text)'::regprocedure);
  IF position(target IN src) = 0 THEN
    RAISE EXCEPTION 'redeem_store_voucher_customer_limit_patch_drift';
  END IF;
  changed := replace(src, target, replacement);
  EXECUTE changed;
END;
$patch$;

CREATE OR REPLACE FUNCTION public.get_customer_voucher_usage_count(p_voucher_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user UUID := auth.uid();
  v_online INTEGER := 0;
  v_holds INTEGER := 0;
  v_store INTEGER := 0;
BEGIN
  IF v_user IS NULL OR p_voucher_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT count(*)::INTEGER INTO v_online
    FROM public.voucher_redemptions
   WHERE voucher_id = p_voucher_id AND user_id = v_user;

  SELECT count(*)::INTEGER INTO v_holds
    FROM public.voucher_holds
   WHERE voucher_id = p_voucher_id AND user_id = v_user AND status = 'held';

  SELECT count(*)::INTEGER INTO v_store
    FROM public.voucher_store_redemptions
   WHERE voucher_id = p_voucher_id AND user_id = v_user;

  RETURN COALESCE(v_online, 0) + COALESCE(v_holds, 0) + COALESCE(v_store, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.get_customer_voucher_usage_count(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_customer_voucher_usage_count(UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
