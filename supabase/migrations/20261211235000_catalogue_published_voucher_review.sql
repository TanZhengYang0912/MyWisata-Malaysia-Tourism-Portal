-- Permit staff to take published vouchers offline through the existing versioned review flow.
CREATE OR REPLACE FUNCTION app_private.review_catalogue_item(
  p_entity_type text,
  p_entity_id uuid,
  p_expected_updated_at timestamptz,
  p_action text,
  p_note text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_table text;
  v_before jsonb;
  v_vendor_id uuid;
  v_review_status text;
  v_entity_status text;
  v_review_id uuid;
  v_reviewed_at timestamptz := clock_timestamp();
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF public.has_staff_permission(v_actor_id, 'admin.catalogue.review') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'catalogue_review_permission_required';
  END IF;
  IF p_entity_type IS NULL OR p_entity_type NOT IN ('outlet', 'product', 'voucher', 'hotel_profile') THEN
    RAISE EXCEPTION 'invalid_entity_type';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('approve', 'change_requested', 'reject') THEN
    RAISE EXCEPTION 'invalid_action';
  END IF;
  IF p_action <> 'approve' AND char_length(btrim(coalesce(p_note, ''))) < 10 THEN
    RAISE EXCEPTION 'review_reason_required';
  END IF;
  IF char_length(coalesce(p_note, '')) > 500 THEN RAISE EXCEPTION 'review_reason_too_long'; END IF;
  IF p_expected_updated_at IS NULL THEN RAISE EXCEPTION 'expected_version_required'; END IF;

  v_table := CASE p_entity_type
    WHEN 'outlet' THEN 'outlets'
    WHEN 'product' THEN 'products'
    WHEN 'voucher' THEN 'vouchers'
    ELSE 'hotel_profile_submissions'
  END;

  EXECUTE format('SELECT to_jsonb(item) FROM public.%I item WHERE item.id = $1 FOR UPDATE', v_table)
    INTO v_before USING p_entity_id;
  IF v_before IS NULL THEN RAISE EXCEPTION 'catalogue_item_not_found'; END IF;
  IF (v_before->>'updated_at')::timestamptz IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'catalogue_item_changed';
  END IF;

  IF p_entity_type = 'hotel_profile' THEN
    IF v_before->>'status' <> 'pending_review' THEN RAISE EXCEPTION 'catalogue_item_not_pending'; END IF;
    v_vendor_id := (v_before->>'vendor_id')::uuid;
    v_review_status := CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'change_requested' END;
    v_entity_status := CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END;
    IF p_action = 'approve' THEN
      PERFORM app_private.apply_hotel_profile_submission(p_entity_id, v_actor_id, p_expected_updated_at);
    ELSE
      UPDATE public.hotel_profile_submissions
         SET status = v_entity_status, review_note = nullif(btrim(p_note), ''), reviewed_by = v_actor_id,
             reviewed_at = v_reviewed_at, updated_at = v_reviewed_at
       WHERE id = p_entity_id;
    END IF;
  ELSE
    IF v_before->>'review_status' <> 'pending_review'
      AND NOT (p_entity_type = 'voucher' AND v_before->>'review_status' = 'approved' AND p_action IN ('reject', 'change_requested'))
    THEN
      RAISE EXCEPTION 'catalogue_item_not_pending';
    END IF;
    IF p_entity_type = 'voucher' AND v_before->>'review_status' = 'pending_review'
      AND v_before->>'vendor_review_status' <> 'approved'
    THEN
      RAISE EXCEPTION 'voucher_vendor_owner_approval_required';
    END IF;
    v_vendor_id := (v_before->>'vendor_id')::uuid;
    v_review_status := CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'change_requested' END;

    IF p_entity_type = 'voucher' THEN
      UPDATE public.vouchers
         SET review_status = v_review_status, review_note = nullif(btrim(p_note), ''), reviewed_by = v_actor_id,
             reviewed_at = v_reviewed_at, is_active = (p_action = 'approve')
       WHERE id = p_entity_id;
    ELSIF p_entity_type = 'product' THEN
      UPDATE public.products
         SET review_status = v_review_status, review_note = nullif(btrim(p_note), ''), reviewed_by = v_actor_id,
             reviewed_at = v_reviewed_at, status = CASE WHEN p_action = 'approve' THEN 'active' ELSE 'inactive' END
       WHERE id = p_entity_id;
    ELSE
      UPDATE public.outlets
         SET review_status = v_review_status, review_note = nullif(btrim(p_note), ''), reviewed_by = v_actor_id,
             reviewed_at = v_reviewed_at, status = CASE WHEN p_action = 'approve' THEN 'active' ELSE 'inactive' END
       WHERE id = p_entity_id;
    END IF;
  END IF;

  INSERT INTO public.content_reviews(entity_type, entity_id, vendor_id, reviewer_id, action, note)
  VALUES (p_entity_type, p_entity_id, v_vendor_id, v_actor_id, v_review_status, nullif(btrim(p_note), ''))
  RETURNING id INTO v_review_id;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    v_actor_id,
    'content.' || p_action,
    p_entity_type,
    p_entity_id,
    jsonb_build_object('review_status', coalesce(v_before->>'review_status', v_before->>'status')),
    jsonb_build_object('review_status', v_review_status, 'reviewed_at', v_reviewed_at),
    nullif(btrim(p_note), '')
  );

  RETURN jsonb_build_object(
    'reviewId', v_review_id,
    'entityId', p_entity_id,
    'entityType', p_entity_type,
    'status', v_review_status,
    'reviewedBy', v_actor_id,
    'reviewedAt', v_reviewed_at,
    'vendorId', v_vendor_id
  );
END;
$$;

REVOKE ALL ON FUNCTION app_private.review_catalogue_item(text,uuid,timestamptz,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION app_private.review_catalogue_item(text,uuid,timestamptz,text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
