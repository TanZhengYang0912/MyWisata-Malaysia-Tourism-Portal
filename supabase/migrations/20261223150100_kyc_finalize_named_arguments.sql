-- PostgREST finds a function by its argument names. This wrapper was created
-- without names, so every KYC submission from the app failed with "not found".
DROP FUNCTION public.finalize_kyc_submission_with_ocr_v2(uuid, text, text, uuid, text, text, uuid);

CREATE FUNCTION public.finalize_kyc_submission_with_ocr_v2(
  p_submission_id uuid,
  p_front_path text,
  p_back_path text,
  p_draft_id uuid,
  p_draft_revision text,
  p_source_revision text,
  p_operation_id uuid
) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = public, app_private, pg_temp AS $$
  SELECT app_private.finalize_kyc_submission_with_ocr_v2(
    p_submission_id, p_front_path, p_back_path, p_draft_id, p_draft_revision, p_source_revision, p_operation_id
  );
$$;

REVOKE ALL ON FUNCTION public.finalize_kyc_submission_with_ocr_v2(uuid, text, text, uuid, text, text, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.finalize_kyc_submission_with_ocr_v2(uuid, text, text, uuid, text, text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
