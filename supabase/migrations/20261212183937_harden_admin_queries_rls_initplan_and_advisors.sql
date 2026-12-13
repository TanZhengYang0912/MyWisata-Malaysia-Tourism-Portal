-- 1. Pin search_path on match_kb_documents (recreated without SET search_path in 20261111142248).
ALTER FUNCTION public.match_kb_documents(extensions.vector, integer)
  SET search_path = public, extensions, pg_temp;

-- 2. Drop duplicate B-tree indexes (preserving constraint-backed promotion_campaign_locations_id_campaign_unique).
DROP INDEX IF EXISTS public.idx_chatbot_feedback_session_id;
DROP INDEX IF EXISTS public.idx_phone_verif_phone_time;
DROP INDEX IF EXISTS public.promotion_campaign_locations_id_campaign;

-- 3. Wrap auth.uid() and auth.jwt() cleanly in scalar subselects to resolve auth_rls_initplan lints.
DROP POLICY IF EXISTS kyc_select_own ON public.kyc_submissions;
CREATE POLICY kyc_select_own ON public.kyc_submissions FOR SELECT TO authenticated
USING (
  user_id = (SELECT auth.uid())
  OR (((SELECT auth.jwt()) ->> 'aal') = 'aal2' AND public.has_staff_permission((SELECT auth.uid()), 'admin.kyc.review'))
);

DROP POLICY IF EXISTS profile_personal_details_select_owner ON public.profile_personal_details;
CREATE POLICY profile_personal_details_select_owner ON public.profile_personal_details FOR SELECT TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND NOT coalesce(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.status = 'active')
);

DROP POLICY IF EXISTS profile_personal_details_insert_owner ON public.profile_personal_details;
CREATE POLICY profile_personal_details_insert_owner ON public.profile_personal_details FOR INSERT TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND NOT coalesce(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.status = 'active')
);

DROP POLICY IF EXISTS profile_personal_details_update_owner ON public.profile_personal_details;
CREATE POLICY profile_personal_details_update_owner ON public.profile_personal_details FOR UPDATE TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND NOT coalesce(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.status = 'active')
)
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND NOT coalesce(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.status = 'active')
);

DROP POLICY IF EXISTS profile_personal_details_delete_owner ON public.profile_personal_details;
CREATE POLICY profile_personal_details_delete_owner ON public.profile_personal_details FOR DELETE TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND NOT coalesce(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.status = 'active')
);

DROP POLICY IF EXISTS saved_travellers_select_owner ON public.saved_travellers;
CREATE POLICY saved_travellers_select_owner ON public.saved_travellers FOR SELECT TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND NOT coalesce(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.status = 'active')
);

DROP POLICY IF EXISTS saved_travellers_insert_owner ON public.saved_travellers;
CREATE POLICY saved_travellers_insert_owner ON public.saved_travellers FOR INSERT TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND NOT coalesce(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.status = 'active')
);

DROP POLICY IF EXISTS saved_travellers_update_owner ON public.saved_travellers;
CREATE POLICY saved_travellers_update_owner ON public.saved_travellers FOR UPDATE TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND NOT coalesce(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.status = 'active')
)
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND NOT coalesce(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.status = 'active')
);

DROP POLICY IF EXISTS saved_travellers_delete_owner ON public.saved_travellers;
CREATE POLICY saved_travellers_delete_owner ON public.saved_travellers FOR DELETE TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND NOT coalesce(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.status = 'active')
);

DROP POLICY IF EXISTS staff_role_jit_permissions_super_admin_read ON public.staff_role_jit_permissions;
CREATE POLICY staff_role_jit_permissions_super_admin_read
  ON public.staff_role_jit_permissions FOR SELECT TO authenticated
  USING (((SELECT auth.jwt()) ->> 'aal') = 'aal2' AND public.is_active_global_staff_super_admin((SELECT auth.uid())));

-- 4. Push admin vendor filtering, owner KYC filtering, state EXISTS filtering, counts, and pagination into Postgres.
CREATE OR REPLACE FUNCTION public.list_admin_vendors(
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 10,
  p_filter text DEFAULT 'all',
  p_state text DEFAULT 'all',
  p_kyc text DEFAULT 'all',
  p_search text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_page_size integer := least(100, greatest(1, coalesce(p_page_size, 10)));
  v_offset integer := (greatest(1, coalesce(p_page, 1)) - 1) * least(100, greatest(1, coalesce(p_page_size, 10)));
  v_filter text := coalesce(nullif(btrim(p_filter), ''), 'all');
  v_state text := coalesce(nullif(btrim(p_state), ''), 'all');
  v_kyc text := coalesce(nullif(btrim(p_kyc), ''), 'all');
  v_search text := coalesce(btrim(p_search), '');
  v_like text := '%' || replace(replace(replace(coalesce(btrim(p_search), ''), E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
  v_vendors jsonb;
  v_total bigint;
  v_counts jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  WITH filtered AS (
    SELECT v.id, v.name, v.slug, v.status, v.kind, v.created_at, v.description,
      v.business_type, v.business_types, v.logo_url, v.cover_url, v.approved_at,
      v.approval_email_sent_at, v.rejection_reason, v.owner_id,
      u.full_name AS owner_full_name, u.email AS owner_email, u.kyc_status AS owner_kyc_status
    FROM public.vendors v
    LEFT JOIN public.users u ON u.id = v.owner_id
    WHERE (
      v_filter = 'all'
      OR (v_filter = 'approved' AND v.status = 'approved' AND v.approval_email_sent_at IS NULL)
      OR (v_filter = 'welcomed' AND v.status = 'approved' AND v.approval_email_sent_at IS NOT NULL)
      OR (v_filter NOT IN ('all', 'approved', 'welcomed') AND v.status = v_filter)
    )
    AND (v_kyc = 'all' OR u.kyc_status = v_kyc)
    AND (v_state = 'all' OR EXISTS (SELECT 1 FROM public.outlets o WHERE o.vendor_id = v.id AND o.state = v_state))
    AND (
      v_search = ''
      OR v.name ILIKE v_like ESCAPE E'\\'
      OR v.slug ILIKE v_like ESCAPE E'\\'
      OR (v_search ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND v.id = v_search::uuid)
      OR u.full_name ILIKE v_like ESCAPE E'\\'
      OR u.email ILIKE v_like ESCAPE E'\\'
    )
  ),
  paged AS (
    SELECT * FROM filtered
    ORDER BY created_at DESC, id DESC
    LIMIT v_page_size OFFSET v_offset
  )
  SELECT
    (SELECT count(*) FROM filtered),
    coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'slug', p.slug,
          'status', p.status,
          'kind', p.kind,
          'created_at', p.created_at,
          'description', p.description,
          'business_type', p.business_type,
          'business_types', p.business_types,
          'logo_url', p.logo_url,
          'cover_url', p.cover_url,
          'approved_at', p.approved_at,
          'approval_email_sent_at', p.approval_email_sent_at,
          'rejection_reason', p.rejection_reason,
          'users', CASE WHEN p.owner_id IS NULL THEN NULL ELSE jsonb_build_object('full_name', p.owner_full_name, 'email', p.owner_email, 'kyc_status', p.owner_kyc_status) END,
          'outlets', jsonb_build_array(jsonb_build_object('count', (SELECT count(*) FROM public.outlets o WHERE o.vendor_id = p.id))),
          'products', jsonb_build_array(jsonb_build_object('count', (SELECT count(*) FROM public.products pr WHERE pr.vendor_id = p.id))),
          'vendor_documents', jsonb_build_array(jsonb_build_object('count', (SELECT count(*) FROM public.vendor_documents vd WHERE vd.vendor_id = p.id))),
          'vendor_onboarding_profiles', (
            SELECT coalesce(jsonb_agg(jsonb_build_object(
              'legal_business_name', vop.legal_business_name,
              'registration_number', vop.registration_number,
              'contact_name', vop.contact_name,
              'contact_email', vop.contact_email,
              'contact_phone', vop.contact_phone,
              'business_address', vop.business_address,
              'status', vop.status,
              'review_note', vop.review_note
            )), '[]'::jsonb)
            FROM public.vendor_onboarding_profiles vop WHERE vop.vendor_id = p.id
          )
        )
        ORDER BY p.created_at DESC, p.id DESC
      )
      FROM paged p
    ), '[]'::jsonb)
  INTO v_total, v_vendors;

  SELECT jsonb_build_object(
    'all', count(*),
    'pending', count(*) FILTER (WHERE status = 'pending'),
    'approved', count(*) FILTER (WHERE status = 'approved' AND approval_email_sent_at IS NULL),
    'welcomed', count(*) FILTER (WHERE status = 'approved' AND approval_email_sent_at IS NOT NULL),
    'rejected', count(*) FILTER (WHERE status = 'rejected'),
    'suspended', count(*) FILTER (WHERE status = 'suspended')
  ) INTO v_counts
  FROM public.vendors;

  RETURN jsonb_build_object(
    'vendors', v_vendors,
    'total', v_total,
    'page', v_page,
    'pageSize', v_page_size,
    'counts', v_counts
  );
END;
$$;

REVOKE ALL ON FUNCTION public.list_admin_vendors(integer, integer, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_admin_vendors(integer, integer, text, text, text, text) TO service_role;

-- 5. Batch refund evidence RPC eliminating per-row N+1 calls in GET /api/admin/refunds.
CREATE OR REPLACE FUNCTION public.get_event_refund_evidence_batch(p_refunds uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  RETURN coalesce(
    (
      SELECT jsonb_object_agg(r_id::text, app_private.event_refund_evidence(r_id))
      FROM unnest(coalesce(p_refunds, ARRAY[]::uuid[])) AS r_id
      WHERE r_id IS NOT NULL
    ),
    '{}'::jsonb
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_event_refund_evidence_batch(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_event_refund_evidence_batch(uuid[]) TO service_role;

-- 6. Atomic optimistic-concurrency RPC for vendor fee-tier pinning + audit log.
CREATE OR REPLACE FUNCTION public.set_vendor_fee_tier_pin(
  p_vendor_id uuid,
  p_actor_id uuid,
  p_pinned_rank integer,
  p_has_expected_pinned_rank boolean DEFAULT false,
  p_expected_pinned_rank integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_before public.vendors%ROWTYPE;
  v_after public.vendors%ROWTYPE;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'actor_required';
  END IF;
  IF p_pinned_rank IS NOT NULL AND p_pinned_rank NOT IN (1, 2, 3) THEN
    RAISE EXCEPTION 'invalid_fee_tier_rank';
  END IF;

  SELECT * INTO v_before FROM public.vendors WHERE id = p_vendor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'vendor_not_found';
  END IF;
  IF p_has_expected_pinned_rank AND v_before.fee_tier_pinned IS DISTINCT FROM p_expected_pinned_rank THEN
    RAISE EXCEPTION 'fee_tier_changed';
  END IF;

  UPDATE public.vendors
  SET fee_tier_pinned = p_pinned_rank, updated_at = now()
  WHERE id = p_vendor_id
  RETURNING * INTO v_after;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data)
  VALUES (
    p_actor_id,
    'vendor.fee_tier_pinned',
    'vendor',
    p_vendor_id,
    jsonb_build_object('pinnedRank', v_before.fee_tier_pinned),
    jsonb_build_object('pinnedRank', p_pinned_rank)
  );

  RETURN jsonb_build_object(
    'rank', v_after.fee_tier_rank,
    'pinnedRank', v_after.fee_tier_pinned,
    'salesSen', v_after.fee_tier_sales_sen::numeric,
    'evaluatedAt', v_after.fee_tier_evaluated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_vendor_fee_tier_pin(uuid, uuid, integer, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_vendor_fee_tier_pin(uuid, uuid, integer, boolean, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
