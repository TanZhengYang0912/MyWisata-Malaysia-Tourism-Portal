SET lock_timeout = '5s';

-- Guests lost outlets and products on 2026-12-19: the shared read policies
-- called has_staff_permission, which anon may not execute. Same fix as
-- vendors in 20260906030400: guests get a public-data-only policy, and the
-- owner, manager and staff branches move to a signed-in-only policy.
-- Guest policies must not read staff functions or private tables
-- (docs/adr/032-guest-access-boundary.md).

DROP POLICY IF EXISTS outlets_public_read ON public.outlets;
DROP POLICY IF EXISTS outlets_authenticated_read ON public.outlets;

CREATE POLICY outlets_public_read ON public.outlets
  FOR SELECT TO anon
  USING (status::text = 'active' AND review_status::text = 'approved');

CREATE POLICY outlets_authenticated_read ON public.outlets
  FOR SELECT TO authenticated
  USING (
    (status::text = 'active' AND review_status::text = 'approved')
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = outlets.vendor_id
        AND (
          v.owner_id = (SELECT auth.uid())
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
        )
    )
    OR EXISTS (
      SELECT 1 FROM public.outlet_managers om
      WHERE om.outlet_id = outlets.id AND om.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS products_public_read ON public.products;
DROP POLICY IF EXISTS products_authenticated_read ON public.products;

CREATE POLICY products_public_read ON public.products
  FOR SELECT TO anon
  USING (status::text = 'active' AND review_status::text = 'approved');

CREATE POLICY products_authenticated_read ON public.products
  FOR SELECT TO authenticated
  USING (
    (status::text = 'active' AND review_status::text = 'approved')
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = products.vendor_id
        AND (
          v.owner_id = (SELECT auth.uid())
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
        )
    )
  );

DROP POLICY IF EXISTS outlet_offers_public_read ON public.outlet_offers;
DROP POLICY IF EXISTS outlet_offers_authenticated_read ON public.outlet_offers;

CREATE POLICY outlet_offers_public_read ON public.outlet_offers
  FOR SELECT TO anon
  USING (
    status::text = 'active'
    AND EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = outlet_offers.product_id
        AND p.status::text = 'active'
        AND p.review_status::text = 'approved'
    )
    AND EXISTS (
      SELECT 1 FROM public.outlets o
      WHERE o.id = outlet_offers.outlet_id AND o.status::text = 'active'
    )
  );

CREATE POLICY outlet_offers_authenticated_read ON public.outlet_offers
  FOR SELECT TO authenticated
  USING (
    (
      status::text = 'active'
      AND EXISTS (
        SELECT 1 FROM public.products p
        WHERE p.id = outlet_offers.product_id
          AND p.status::text = 'active'
          AND p.review_status::text = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM public.outlets o
        WHERE o.id = outlet_offers.outlet_id AND o.status::text = 'active'
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.outlet_managers m
      WHERE m.outlet_id = outlet_offers.outlet_id AND m.user_id = (SELECT auth.uid())
    )
    OR EXISTS (
      SELECT 1 FROM public.outlets o
      JOIN public.vendors v ON v.id = o.vendor_id
      WHERE o.id = outlet_offers.outlet_id AND v.owner_id = (SELECT auth.uid())
    )
  );
