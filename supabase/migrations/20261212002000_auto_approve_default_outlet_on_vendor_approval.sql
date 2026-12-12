-- Phase 3A (Task 3.3): Atomically enforce shop proof-of-business verification inside the
-- vendor approval transaction (requiring a reason for any authorized override) and auto-approve
-- ONLY the persisted default_outlet_id created during vendor registration/claim.

DROP FUNCTION IF EXISTS public.admin_approve_claimed_vendor(UUID);

CREATE OR REPLACE FUNCTION public.admin_approve_claimed_vendor(
  p_vendor_id UUID,
  p_override_missing_documents BOOLEAN DEFAULT FALSE,
  p_override_reason TEXT DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_vendor public.vendors%ROWTYPE;
  v_claim_recommendation_id UUID;
  v_document_count INTEGER := 0;
  v_override_reason TEXT := NULLIF(BTRIM(COALESCE(p_override_reason, '')), '');
  v_document_exception_recorded BOOLEAN := FALSE;
  v_role_name TEXT;
  v_owner_role_id INTEGER;
  v_conversion_id UUID;
  v_default_outlet_id UUID;
BEGIN
  IF v_actor_id IS NULL OR NOT public.has_staff_permission(v_actor_id, 'admin.vendor.manage') THEN
    RAISE EXCEPTION 'vendor_permission_required';
  END IF;

  SELECT *
    INTO v_vendor
    FROM public.vendors
   WHERE id = p_vendor_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'vendor_not_found';
  END IF;
  IF v_vendor.status NOT IN ('pending', 'rejected') THEN
    RAISE EXCEPTION 'vendor_not_approvable';
  END IF;

  -- Event vendors take pre-payments: the owner's identity must be verified first.
  IF v_vendor.kind = 'event' AND NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = v_vendor.owner_id AND u.kyc_status = 'approved'
  ) THEN
    RAISE EXCEPTION 'owner_kyc_required';
  END IF;

  SELECT recommendation_id
    INTO v_claim_recommendation_id
    FROM public.vendor_recommendation_claims
   WHERE vendor_id = p_vendor_id
   FOR UPDATE;

  -- Shop vendors must have supporting business proof or a claimed recommendation, unless an
  -- authorized reviewer explicitly overrides with an auditable reason (>= 5 characters).
  IF v_vendor.kind <> 'event' AND v_claim_recommendation_id IS NULL THEN
    SELECT COUNT(*)::INTEGER
      INTO v_document_count
      FROM public.vendor_documents d
     WHERE d.vendor_id = p_vendor_id;

    IF v_document_count = 0 THEN
      IF NOT COALESCE(p_override_missing_documents, FALSE) THEN
        RAISE EXCEPTION 'business_document_required';
      END IF;
      IF v_override_reason IS NULL OR char_length(v_override_reason) < 5 THEN
        RAISE EXCEPTION 'override_reason_required' USING ERRCODE = '22023';
      END IF;
      v_document_exception_recorded := TRUE;
    END IF;
  END IF;

  UPDATE public.vendors
     SET status = 'approved',
         approved_by = v_actor_id,
         approved_at = NOW(),
         rejection_reason = NULL
   WHERE id = p_vendor_id;

  INSERT INTO public.vendor_onboarding_profiles (
    vendor_id, status, review_note, reviewed_by, reviewed_at, updated_at
  ) VALUES (
    p_vendor_id,
    'approved',
    CASE
      WHEN v_document_exception_recorded
        THEN LEFT('Missing-document exception: ' || v_override_reason, 500)
      ELSE NULL
    END,
    v_actor_id,
    NOW(),
    NOW()
  )
  ON CONFLICT (vendor_id) DO UPDATE SET
    status = EXCLUDED.status,
    review_note = EXCLUDED.review_note,
    reviewed_by = EXCLUDED.reviewed_by,
    reviewed_at = EXCLUDED.reviewed_at,
    updated_at = EXCLUDED.updated_at;

  -- Sync approval ONLY to the persisted default outlet generated at registration/claim time.
  -- Separately created branches and previously reviewed or closed outlets remain untouched.
  IF v_vendor.kind <> 'event' AND v_vendor.default_outlet_id IS NOT NULL THEN
    SELECT o.id
      INTO v_default_outlet_id
      FROM public.outlets o
     WHERE o.id = v_vendor.default_outlet_id
       AND o.vendor_id = p_vendor_id
       AND o.review_status = 'pending_review'
       AND o.status = 'inactive'
       AND o.reviewed_at IS NULL
     FOR UPDATE;

    IF v_default_outlet_id IS NOT NULL THEN
      UPDATE public.outlets
         SET review_status = 'approved',
             review_note = NULL,
             status = 'active',
             reviewed_by = v_actor_id,
             reviewed_at = NOW()
       WHERE id = v_default_outlet_id;
    END IF;
  END IF;

  v_role_name := CASE WHEN v_vendor.kind = 'event' THEN 'event_vendor' ELSE 'vendor_owner' END;
  SELECT id
    INTO v_owner_role_id
    FROM public.roles
   WHERE name = v_role_name;
  IF v_owner_role_id IS NULL THEN
    RAISE EXCEPTION 'vendor_owner_role_missing';
  END IF;

  INSERT INTO public.user_roles (user_id, role_id, vendor_id, outlet_id)
  SELECT v_vendor.owner_id, v_owner_role_id, p_vendor_id, NULL
  WHERE NOT EXISTS (
    SELECT 1
      FROM public.user_roles
     WHERE user_id = v_vendor.owner_id
       AND role_id = v_owner_role_id
       AND vendor_id = p_vendor_id
       AND outlet_id IS NULL
  );

  IF v_claim_recommendation_id IS NOT NULL THEN
    v_conversion_id := public.convert_claimed_vendor_recommendation(
      p_vendor_id,
      v_claim_recommendation_id
    );
  END IF;

  RETURN jsonb_build_object(
    'vendor_id', p_vendor_id,
    'status', 'approved',
    'converted', v_claim_recommendation_id IS NOT NULL,
    'recommendation_id', v_claim_recommendation_id,
    'conversion_id', v_conversion_id,
    'approved_outlet_id', v_default_outlet_id,
    'document_exception_recorded', v_document_exception_recorded
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_approve_claimed_vendor(UUID, BOOLEAN, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_approve_claimed_vendor(UUID, BOOLEAN, TEXT) FROM authenticated, service_role;

-- Extend staff_review_vendor with optional p_override_missing_documents (default FALSE)
-- while removing the 3-arg overload so PostgREST resolves both 3-arg and 4-arg calls cleanly.
DROP FUNCTION IF EXISTS public.staff_review_vendor(UUID, TEXT, TEXT);
DROP FUNCTION IF EXISTS app_private.staff_review_vendor(UUID, TEXT, TEXT);

CREATE OR REPLACE FUNCTION app_private.staff_review_vendor(
  p_vendor_id UUID,
  p_action TEXT,
  p_reason TEXT,
  p_override_missing_documents BOOLEAN DEFAULT FALSE
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_vendor public.vendors%ROWTYPE;
  v_approval JSONB;
BEGIN
  IF v_actor_id IS NULL OR NOT public.has_staff_permission(v_actor_id, 'admin.vendor.manage') THEN
    RAISE EXCEPTION 'vendor_permission_required';
  END IF;
  IF p_action NOT IN ('approve', 'reject', 'request_information') THEN
    RAISE EXCEPTION 'vendor_review_action_invalid';
  END IF;

  SELECT *
    INTO v_vendor
    FROM public.vendors
   WHERE id = p_vendor_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'vendor_not_found';
  END IF;
  IF v_vendor.status NOT IN ('pending', 'rejected') AND p_action <> 'request_information' THEN
    RAISE EXCEPTION 'vendor_invalid_state';
  END IF;

  IF p_action = 'approve' THEN
    v_approval := public.admin_approve_claimed_vendor(
      p_vendor_id,
      COALESCE(p_override_missing_documents, FALSE),
      p_reason
    );
    INSERT INTO public.audit_logs (
      actor_id, action, entity_type, entity_id, before_data, after_data, note
    ) VALUES (
      v_actor_id,
      'vendor.approved',
      'vendor',
      p_vendor_id,
      jsonb_build_object('status', v_vendor.status),
      jsonb_build_object(
        'status', 'approved',
        'converted', COALESCE((v_approval->>'converted')::BOOLEAN, FALSE),
        'recommendation_id', v_approval->>'recommendation_id',
        'conversion_id', v_approval->>'conversion_id',
        'approved_outlet_id', v_approval->>'approved_outlet_id',
        'document_exception_recorded', COALESCE((v_approval->>'document_exception_recorded')::BOOLEAN, FALSE),
        'override_missing_documents', COALESCE(p_override_missing_documents, FALSE)
      ),
      NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), '')
    );
    RETURN v_approval;
  END IF;

  IF p_action = 'request_information' THEN
    INSERT INTO public.vendor_onboarding_profiles (
      vendor_id, status, review_note, reviewed_by, reviewed_at, updated_at
    ) VALUES (
      p_vendor_id, 'needs_information', NULLIF(BTRIM(p_reason), ''), v_actor_id, NOW(), NOW()
    )
    ON CONFLICT (vendor_id) DO UPDATE SET
      status = EXCLUDED.status,
      review_note = EXCLUDED.review_note,
      reviewed_by = EXCLUDED.reviewed_by,
      reviewed_at = EXCLUDED.reviewed_at,
      updated_at = EXCLUDED.updated_at;

    INSERT INTO public.audit_logs (
      actor_id, action, entity_type, entity_id, before_data, after_data, note
    ) VALUES (
      v_actor_id,
      'vendor.information_requested',
      'vendor',
      p_vendor_id,
      jsonb_build_object('vendor_status', v_vendor.status),
      jsonb_build_object('onboarding_status', 'needs_information'),
      NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), '')
    );

    RETURN jsonb_build_object(
      'vendor_id', p_vendor_id,
      'status', v_vendor.status,
      'onboarding_status', 'needs_information'
    );
  END IF;

  UPDATE public.vendors
     SET status = 'rejected',
         rejection_reason = NULLIF(BTRIM(p_reason), '')
   WHERE id = p_vendor_id;

  INSERT INTO public.vendor_onboarding_profiles (
    vendor_id, status, review_note, reviewed_by, reviewed_at, updated_at
  ) VALUES (
    p_vendor_id, 'rejected', NULLIF(BTRIM(p_reason), ''), v_actor_id, NOW(), NOW()
  )
  ON CONFLICT (vendor_id) DO UPDATE SET
    status = EXCLUDED.status,
    review_note = EXCLUDED.review_note,
    reviewed_by = EXCLUDED.reviewed_by,
    reviewed_at = EXCLUDED.reviewed_at,
    updated_at = EXCLUDED.updated_at;

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data, note
  ) VALUES (
    v_actor_id,
    'vendor.rejected',
    'vendor',
    p_vendor_id,
    jsonb_build_object('status', v_vendor.status),
    jsonb_build_object('status', 'rejected'),
    NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), '')
  );

  RETURN jsonb_build_object(
    'vendor_id', p_vendor_id,
    'status', 'rejected',
    'converted', FALSE,
    'recommendation_id', NULL,
    'conversion_id', NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION app_private.staff_review_vendor(UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION app_private.staff_review_vendor(UUID, TEXT, TEXT, BOOLEAN) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.staff_review_vendor(
  p_vendor_id UUID,
  p_action TEXT,
  p_reason TEXT,
  p_override_missing_documents BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT app_private.staff_review_vendor(
    p_vendor_id,
    p_action,
    p_reason,
    p_override_missing_documents
  );
$function$;

REVOKE ALL ON FUNCTION public.staff_review_vendor(UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.staff_review_vendor(UUID, TEXT, TEXT, BOOLEAN) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
