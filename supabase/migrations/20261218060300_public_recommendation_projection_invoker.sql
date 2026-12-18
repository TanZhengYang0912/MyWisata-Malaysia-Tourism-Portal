-- Publish only the fields used by public recommendation cards, under caller RLS.
DROP VIEW public.public_vendor_recommendations;

CREATE VIEW public.public_vendor_recommendations
  WITH (security_barrier = true, security_invoker = true)
AS
SELECT
  vr.id,
  vr.recommender_id,
  vr.vendor_name,
  c.name AS category_name,
  vr.state,
  vr.status,
  vr.created_at
FROM public.vendor_recommendations AS vr
LEFT JOIN public.categories AS c ON c.id = vr.category_id
WHERE vr.status IN ('approved', 'converted');

ALTER TABLE public.vendor_recommendations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vendor_rec_public_approved_read ON public.vendor_recommendations;
CREATE POLICY vendor_rec_public_approved_read
  ON public.vendor_recommendations
  FOR SELECT TO anon
  USING (status IN ('approved', 'converted'));

REVOKE ALL ON TABLE public.vendor_recommendations FROM PUBLIC, anon;
GRANT SELECT (id, recommender_id, vendor_name, category_id, state, status, created_at)
  ON TABLE public.vendor_recommendations TO anon;

REVOKE ALL ON TABLE public.public_vendor_recommendations
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.public_vendor_recommendations
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
