CREATE OR REPLACE FUNCTION app_private.get_customer_trip_hub_page(
  p_query text,
  p_status text,
  p_from date,
  p_to date,
  p_sort text,
  p_page integer,
  p_today date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, app_private, auth
AS $$
DECLARE
  v_owner_id uuid := auth.uid();
  v_query text := lower(btrim(COALESCE(p_query, '')));
  v_status text := COALESCE(p_status, 'all');
  v_sort text := COALESCE(p_sort, 'newest');
  v_page_input integer := GREATEST(1, LEAST(COALESCE(p_page, 1), 1000000));
  v_total bigint;
  v_total_pages bigint;
  v_page integer;
  v_items jsonb;
  v_name_sequence bigint;
BEGIN
  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '42501';
  END IF;
  IF v_status NOT IN ('all', 'upcoming', 'past', 'unscheduled') THEN
    RAISE EXCEPTION 'trip_hub_status_invalid' USING ERRCODE = '22023';
  END IF;
  IF v_sort NOT IN ('newest', 'oldest', 'tripDate') THEN
    RAISE EXCEPTION 'trip_hub_sort_invalid' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_query) > 200 THEN
    RAISE EXCEPTION 'trip_hub_query_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_today IS NULL THEN
    RAISE EXCEPTION 'trip_hub_today_required' USING ERRCODE = '22023';
  END IF;

  WITH filtered AS MATERIALIZED (
    SELECT t.id, t.user_id, t.name, t.start_date, t.end_date, t.created_at, t.updated_at
    FROM public.trips AS t
    WHERE t.user_id = v_owner_id
      AND (v_query = '' OR position(v_query IN lower(t.name)) > 0)
      AND (p_from IS NULL OR COALESCE(t.end_date, t.start_date) >= p_from)
      AND (p_to IS NULL OR COALESCE(t.start_date, t.end_date) <= p_to)
      AND (
        v_status = 'all'
        OR (v_status = 'unscheduled' AND t.start_date IS NULL AND t.end_date IS NULL)
        OR (v_status = 'upcoming' AND COALESCE(t.end_date, t.start_date) >= p_today)
        OR (v_status = 'past' AND COALESCE(t.end_date, t.start_date) < p_today)
      )
      AND (p_from IS NULL OR p_to IS NULL OR p_from <= p_to)
  ),
  totals AS (
    SELECT count(*)::bigint AS total FROM filtered
  )
  SELECT
    totals.total,
    CASE WHEN totals.total = 0 THEN 0 ELSE (totals.total + 9) / 10 END,
    CASE WHEN totals.total = 0 THEN 1 ELSE LEAST(v_page_input::bigint, (totals.total + 9) / 10) END
    INTO v_total, v_total_pages, v_page
  FROM totals;

  WITH filtered AS MATERIALIZED (
    SELECT t.id, t.user_id, t.name, t.start_date, t.end_date, t.created_at, t.updated_at
    FROM public.trips AS t
    WHERE t.user_id = v_owner_id
      AND (v_query = '' OR position(v_query IN lower(t.name)) > 0)
      AND (p_from IS NULL OR COALESCE(t.end_date, t.start_date) >= p_from)
      AND (p_to IS NULL OR COALESCE(t.start_date, t.end_date) <= p_to)
      AND (
        v_status = 'all'
        OR (v_status = 'unscheduled' AND t.start_date IS NULL AND t.end_date IS NULL)
        OR (v_status = 'upcoming' AND COALESCE(t.end_date, t.start_date) >= p_today)
        OR (v_status = 'past' AND COALESCE(t.end_date, t.start_date) < p_today)
      )
      AND (p_from IS NULL OR p_to IS NULL OR p_from <= p_to)
  ),
  page_rows AS (
    SELECT filtered.*
    FROM filtered
    ORDER BY
      CASE WHEN v_sort = 'newest' THEN filtered.updated_at END DESC NULLS LAST,
      CASE WHEN v_sort = 'newest' THEN filtered.created_at END DESC NULLS LAST,
      CASE WHEN v_sort = 'oldest' THEN filtered.created_at END ASC NULLS LAST,
      CASE WHEN v_sort = 'oldest' THEN filtered.updated_at END ASC NULLS LAST,
      CASE WHEN v_sort = 'tripDate' THEN COALESCE(filtered.start_date, filtered.end_date) END ASC NULLS LAST,
      CASE WHEN v_sort = 'tripDate' THEN filtered.name END ASC NULLS LAST,
      filtered.id ASC
    OFFSET ((v_page - 1) * 10)
    LIMIT 10
  ),
  page_items AS (
    SELECT COALESCE(jsonb_agg(
      to_jsonb(page_rows)
      ORDER BY
        CASE WHEN v_sort = 'newest' THEN page_rows.updated_at END DESC NULLS LAST,
        CASE WHEN v_sort = 'newest' THEN page_rows.created_at END DESC NULLS LAST,
        CASE WHEN v_sort = 'oldest' THEN page_rows.created_at END ASC NULLS LAST,
        CASE WHEN v_sort = 'oldest' THEN page_rows.updated_at END ASC NULLS LAST,
        CASE WHEN v_sort = 'tripDate' THEN COALESCE(page_rows.start_date, page_rows.end_date) END ASC NULLS LAST,
        CASE WHEN v_sort = 'tripDate' THEN page_rows.name END ASC NULLS LAST,
        page_rows.id ASC
    ), '[]'::jsonb) AS items
    FROM page_rows
  ),
  name_sequence AS (
    SELECT COALESCE(max((regexp_match(btrim(t.name), '(?i)^Trip ([1-9][0-9]*)$'))[1]::numeric), 0)::bigint AS value
    FROM public.trips AS t
    WHERE t.user_id = v_owner_id
      AND btrim(t.name) ~* '^Trip ([1-9][0-9]*)$'
      AND (regexp_match(btrim(t.name), '(?i)^Trip ([1-9][0-9]*)$'))[1]::numeric < 9007199254740991
  )
  SELECT page_items.items, name_sequence.value
    INTO v_items, v_name_sequence
  FROM page_items
  CROSS JOIN name_sequence;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'page', v_page,
    'pageSize', 10,
    'totalPages', v_total_pages,
    'defaultTripNameSequence', v_name_sequence
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_customer_trip_hub_page(
  p_query text DEFAULT '',
  p_status text DEFAULT 'all',
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL,
  p_sort text DEFAULT 'newest',
  p_page integer DEFAULT 1,
  p_today date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, app_private, auth
AS $$
  SELECT app_private.get_customer_trip_hub_page(
    p_query, p_status, p_from, p_to, p_sort, p_page, p_today
  );
$$;

REVOKE ALL ON FUNCTION app_private.get_customer_trip_hub_page(text, text, date, date, text, integer, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_customer_trip_hub_page(text, text, date, date, text, integer, date) FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA app_private TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.get_customer_trip_hub_page(text, text, date, date, text, integer, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_customer_trip_hub_page(text, text, date, date, text, integer, date) TO authenticated;

NOTIFY pgrst, 'reload schema';
