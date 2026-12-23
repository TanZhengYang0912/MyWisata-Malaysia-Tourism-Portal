SET lock_timeout = '2s';

-- The staff check ran once for every row the reader does not own, about 1 ms each.
-- Inside a scalar subquery it runs once per query. Who may read a row is unchanged:
-- supabase/tests/rls_staff_check_once.sql compares each rule with its earlier text.

ALTER POLICY payments_own ON public.payments USING ((EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = payments.order_id) AND ((o.user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.orders.read'::text)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.reconciliation.manage'::text)))))));

ALTER POLICY refunds_own ON public.refunds USING ((EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = refunds.order_id) AND ((o.user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.refunds.manage'::text)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.orders.read'::text)))))));

ALTER POLICY checkout_sessions_own_select ON public.checkout_sessions USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.orders.read'::text))));

ALTER POLICY voucher_redemptions_own ON public.voucher_redemptions USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.orders.read'::text))));

ALTER POLICY wallets_read_own_or_admin ON public.wallets USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.reconciliation.manage'::text)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.withdrawal.approve'::text))));

ALTER POLICY wallet_txn_read_own_or_admin ON public.wallet_transactions USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.reconciliation.manage'::text)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.withdrawal.approve'::text))));
