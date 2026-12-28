-- Reviewers see listings of the same shop and outlet whose names look like the submitted one.
-- It is a hint only: no decision depends on it.
SET lock_timeout = '5s';

-- Lower case, without punctuation and repeated spaces.
CREATE FUNCTION app_private.normalized_listing_name(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT btrim(regexp_replace(regexp_replace(lower(coalesce(p_name, '')), '[^[:alnum:][:space:]]+', '', 'g'), '[[:space:]]+', ' ', 'g'));
$$;
REVOKE ALL ON FUNCTION app_private.normalized_listing_name(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.normalized_listing_name(text) TO service_role;

-- p_name is the proposed name when a change to a published listing is reviewed.
-- The caller passes the threshold, so it is set in one place only.
CREATE FUNCTION public.find_similar_listings(p_product_id uuid, p_threshold real, p_name text DEFAULT NULL)
RETURNS TABLE(id uuid, display_id text, name text, status text, review_status text, score real)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH submitted AS (
    SELECT p.id, p.vendor_id, app_private.normalized_listing_name(coalesce(p_name, p.name)) AS normalized
    FROM public.products p WHERE p.id = p_product_id
  ), submitted_outlets AS (
    -- A listing shared by several outlets has no outlet of its own; its offers name them.
    SELECT p.outlet_id FROM public.products p WHERE p.id = p_product_id AND p.outlet_id IS NOT NULL
    UNION
    SELECT offer.outlet_id FROM public.outlet_offers offer
    JOIN public.products p ON p.id = offer.product_id
    WHERE offer.product_id = p_product_id AND p.outlet_id IS NULL AND offer.status <> 'inactive'
  ), scored AS (
    SELECT candidate.id, candidate.display_id, candidate.name, candidate.status, candidate.review_status,
      extensions.similarity(submitted.normalized, app_private.normalized_listing_name(candidate.name)) AS score
    FROM submitted
    JOIN public.products candidate ON candidate.vendor_id = submitted.vendor_id
    WHERE candidate.id <> submitted.id AND candidate.status <> 'archived'
      AND (
        candidate.outlet_id IN (SELECT o.outlet_id FROM submitted_outlets o)
        OR (candidate.outlet_id IS NULL AND EXISTS (
          SELECT 1 FROM public.outlet_offers offer
          WHERE offer.product_id = candidate.id AND offer.status <> 'inactive'
            AND offer.outlet_id IN (SELECT o.outlet_id FROM submitted_outlets o)
        ))
      )
  )
  SELECT s.id, s.display_id::text, s.name::text, s.status::text, s.review_status::text, s.score
  FROM scored s
  WHERE s.score >= p_threshold
  ORDER BY s.score DESC, s.name, s.id
  LIMIT 5;
$$;
REVOKE ALL ON FUNCTION public.find_similar_listings(uuid, real, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_similar_listings(uuid, real, text) TO service_role;

NOTIFY pgrst, 'reload schema';
