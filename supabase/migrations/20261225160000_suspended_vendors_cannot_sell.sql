-- Suspending a vendor locked the owner out but left the shop open: its outlets, listings and
-- vouchers stayed public and checkout still took payment. A public row now also needs an approved vendor.
ALTER POLICY products_public_read ON public.products USING (
  status = 'active' AND review_status = 'approved'
  AND vendor_id IN (SELECT v.id FROM public.vendors v WHERE v.status = 'approved')
);

ALTER POLICY products_authenticated_read ON public.products USING (
  (
    status = 'active' AND review_status = 'approved'
    AND vendor_id IN (SELECT v.id FROM public.vendors v WHERE v.status = 'approved')
  )
  OR EXISTS (
    SELECT 1 FROM public.vendors v
     WHERE v.id = products.vendor_id
       AND (
         v.owner_id = (SELECT auth.uid())
         OR (SELECT public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'))
         OR (SELECT public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage'))
       )
  )
);

ALTER POLICY outlets_public_read ON public.outlets USING (
  status = 'active' AND review_status = 'approved'
  AND vendor_id IN (SELECT v.id FROM public.vendors v WHERE v.status = 'approved')
);

ALTER POLICY outlets_authenticated_read ON public.outlets USING (
  (
    status = 'active' AND review_status = 'approved'
    AND vendor_id IN (SELECT v.id FROM public.vendors v WHERE v.status = 'approved')
  )
  OR EXISTS (
    SELECT 1 FROM public.vendors v
     WHERE v.id = outlets.vendor_id
       AND (
         v.owner_id = (SELECT auth.uid())
         OR (SELECT public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage'))
         OR (SELECT public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'))
       )
  )
  OR EXISTS (
    SELECT 1 FROM public.outlet_managers om
     WHERE om.outlet_id = outlets.id AND om.user_id = (SELECT auth.uid())
  )
);

-- Platform vouchers have no vendor. A voucher the customer already claimed stays visible to them.
ALTER POLICY vouchers_public_read ON public.vouchers USING (
  is_active AND review_status = 'approved'
  AND (vendor_id IS NULL OR vendor_id IN (SELECT v.id FROM public.vendors v WHERE v.status = 'approved'))
);

ALTER POLICY vouchers_claim_owner_read ON public.vouchers USING (
  (
    review_status = 'approved'
    AND EXISTS (
      SELECT 1 FROM public.customer_voucher_claims claims
       WHERE claims.voucher_id = vouchers.id AND claims.user_id = (SELECT auth.uid())
    )
  )
  OR (
    is_active AND review_status = 'approved'
    AND (vendor_id IS NULL OR vendor_id IN (SELECT v.id FROM public.vendors v WHERE v.status = 'approved'))
  )
);

-- Checkout is the last check: a cart filled before the suspension must not be payable either.
DO $patch$
DECLARE
  v_oid oid := 'public.checkout_transaction_core'::regproc;
  v_definition text;
  v_old constant text := 'SELECT 1 FROM public.outlets WHERE id = v_line.outlet_id AND vendor_id = v_line.vendor_id AND status = ''active''';
  v_new constant text := 'SELECT 1 FROM public.outlets o JOIN public.vendors v ON v.id = o.vendor_id
       WHERE o.id = v_line.outlet_id AND o.vendor_id = v_line.vendor_id AND o.status = ''active'' AND v.status = ''approved''';
BEGIN
  SELECT pg_get_functiondef(v_oid) INTO v_definition;
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'checkout_transaction_core_drift';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END
$patch$;

-- Claiming by a direct request must follow the same rule as the voucher pages.
DO $patch$
DECLARE
  v_oid oid := 'app_private.claim_voucher(uuid)'::regprocedure;
  v_definition text;
  v_old constant text := 'OR NOT v_voucher.is_claimable OR';
  v_new constant text := 'OR NOT v_voucher.is_claimable OR v_voucher.vendor_review_status <> ''approved''
     OR (v_voucher.vendor_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.vendors v WHERE v.id = v_voucher.vendor_id AND v.status = ''approved''))
     OR';
BEGIN
  SELECT pg_get_functiondef(v_oid) INTO v_definition;
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'claim_voucher_drift';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END
$patch$;
