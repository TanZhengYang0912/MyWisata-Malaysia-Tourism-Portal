-- Local stack or branch only; rolled back. The commission rules of 20261228193000.
BEGIN;
SET LOCAL app.allow_verification_write = 'on';
SET LOCAL request.jwt.claim.role = 'service_role';
SET LOCAL request.jwt.claims = '{"role":"service_role"}';

DO $$
DECLARE
  v_owner uuid;
  v_buyer uuid;
  v_link uuid;
  v_click uuid;
  v_case record;
  v_order uuid;
  v_result jsonb;
  v_first uuid;
BEGIN
  SELECT u.id INTO v_owner FROM public.users u
   WHERE u.status = 'active' AND u.email_verified_at IS NOT NULL AND u.phone_verified_at IS NOT NULL AND u.profile_completed_at IS NOT NULL
     AND public.profile_completion_eligible(u.id)
     AND public.customer_affiliate_mode(u.id) <> 'none'
     AND NOT EXISTS (SELECT 1 FROM public.vendors v WHERE v.owner_id = u.id) AND NOT EXISTS (SELECT 1 FROM public.outlet_managers m WHERE m.user_id = u.id)
   ORDER BY u.id LIMIT 1;
  SELECT id INTO v_buyer FROM public.users WHERE id <> v_owner AND status = 'active' ORDER BY id LIMIT 1;
  IF v_owner IS NULL OR v_buyer IS NULL THEN RAISE EXCEPTION 'this proof needs two eligible customers in the seed'; END IF;
  UPDATE public.users SET kyc_status = 'approved' WHERE id = v_owner;
  DELETE FROM public.affiliate_links WHERE user_id = v_owner AND NOT EXISTS (SELECT 1 FROM public.affiliate_clicks c WHERE c.link_id = affiliate_links.id);
  SELECT id INTO v_link FROM public.affiliate_links WHERE user_id = v_owner LIMIT 1;
  IF v_link IS NULL THEN INSERT INTO public.affiliate_links (user_id, affiliate_code) VALUES (v_owner, 'PROOF50') RETURNING id INTO v_link; END IF;
  UPDATE public.affiliate_links SET is_active = true, disabled_reason = NULL WHERE id = v_link;
  INSERT INTO public.affiliate_clicks (link_id, created_at) VALUES (v_link, now() - interval '1 hour') RETURNING id INTO v_click;

  -- One order pays at most RM50.
  FOR v_case IN SELECT * FROM (VALUES (2000.00, 0.03, 50.00), (1000.00, 0.05, 50.00), (1000.20, 0.05, 50.00), (100.00, 0.05, 5.00)) AS c(total, rate, expected) LOOP
    INSERT INTO public.orders (user_id, status, subtotal, total_amount, paid_at) VALUES (v_buyer, 'paid', v_case.total, v_case.total, now()) RETURNING id INTO v_order;
    v_result := public.create_affiliate_attribution(v_order, v_click, v_case.rate);
    IF v_result->>'outcome' <> 'created' OR (v_result->>'amount_rm')::numeric <> v_case.expected THEN RAISE EXCEPTION 'RM% at %: %', v_case.total, v_case.rate, v_result; END IF;
    v_first := coalesce(v_first, (v_result->>'attribution_id')::uuid);
  END LOOP;

  -- Without KYC the RM100 month counts what is paid, after the cap.
  UPDATE public.affiliate_attributions SET created_at = now() - interval '40 days';
  UPDATE public.users SET kyc_status = 'unverified' WHERE id = v_owner;
  INSERT INTO public.orders (user_id, status, subtotal, total_amount, paid_at) VALUES (v_buyer, 'paid', 800, 800, now()) RETURNING id INTO v_order;
  v_result := public.create_affiliate_attribution(v_order, v_click, 0.05); -- RM40
  INSERT INTO public.orders (user_id, status, subtotal, total_amount, paid_at) VALUES (v_buyer, 'paid', 2000, 2000, now()) RETURNING id INTO v_order;
  v_result := public.create_affiliate_attribution(v_order, v_click, 0.05); -- RM100, capped to RM50
  IF v_result->>'outcome' <> 'created' THEN RAISE EXCEPTION 'the cap must come before the monthly limit: %', v_result; END IF;
  INSERT INTO public.orders (user_id, status, subtotal, total_amount, paid_at) VALUES (v_buyer, 'paid', 2000, 2000, now()) RETURNING id INTO v_order;
  v_result := public.create_affiliate_attribution(v_order, v_click, 0.05);
  IF v_result->>'outcome' <> 'monthly_cap_reached' THEN RAISE EXCEPTION 'the monthly limit must still hold: %', v_result; END IF;

  -- Earned before the owner applied to be a shop: still paid. Afterwards: nothing.
  UPDATE public.users SET kyc_status = 'approved' WHERE id = v_owner;
  INSERT INTO public.vendors (owner_id, name, slug, status, kind) VALUES (v_owner, 'Commission proof', 'commission-proof-shop', 'pending', 'shop');
  v_result := public.clear_affiliate_commission(v_first, now() - interval '7 days');
  IF v_result->>'outcome' <> 'confirmed' THEN RAISE EXCEPTION 'earned commission must clear: %', v_result; END IF;
  INSERT INTO public.orders (user_id, status, subtotal, total_amount, paid_at) VALUES (v_buyer, 'paid', 100, 100, now()) RETURNING id INTO v_order;
  v_result := public.create_affiliate_attribution(v_order, v_click, 0.05);
  IF v_result->>'outcome' <> 'skipped' THEN RAISE EXCEPTION 'a shop owner earns nothing new: %', v_result; END IF;

  -- A link comes back only from the reason it was switched off for.
  PERFORM public.set_affiliate_link_active_state(v_link, false, NULL, 'proof', 'vendor_ineligible');
  v_result := public.set_affiliate_link_active_state(v_link, true, NULL, 'proof', 'vendor_ineligible');
  IF NOT (v_result->>'changed')::boolean OR (SELECT NOT is_active OR disabled_reason IS NOT NULL FROM public.affiliate_links WHERE id = v_link) THEN RAISE EXCEPTION 'eligible link stays off'; END IF;
  PERFORM public.set_affiliate_link_active_state(v_link, false, NULL, 'proof', 'vendor_ineligible');
  PERFORM public.set_affiliate_link_active_state(v_link, false, NULL, 'proof', 'fraud');
  v_result := public.set_affiliate_link_active_state(v_link, true, NULL, 'proof', 'vendor_ineligible');
  IF (v_result->>'changed')::boolean THEN RAISE EXCEPTION 'a fraud decision was undone'; END IF;
  -- The code that is live before the deploy sends four arguments.
  PERFORM public.set_affiliate_link_active_state(p_link_id => v_link, p_active => true, p_actor_id => NULL, p_note => 'proof');
  IF NOT (SELECT is_active FROM public.affiliate_links WHERE id = v_link) THEN RAISE EXCEPTION 'an admin can always switch a link on'; END IF;
END $$;
ROLLBACK;
