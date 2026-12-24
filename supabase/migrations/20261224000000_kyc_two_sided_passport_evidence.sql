-- Align passport evidence requirements with MyKad and driving licenses (two-sided front + back).
-- Deploy this migration before deploying the application change that sends back evidence for passports.

CREATE OR REPLACE FUNCTION app_private.save_kyc_draft_v2(
  p_owner_user_id uuid,p_draft_id uuid,p_expected_version bigint,p_document_type text,p_holder_name text,
  p_front_storage_path text,p_back_storage_path text,p_front_input_sha256 text,p_back_input_sha256 text,
  p_front_evidence_sha256 text,p_back_evidence_sha256 text,p_evidence_revision text,
  p_idle_ttl_seconds integer,p_absolute_ttl_seconds integer
) RETURNS TABLE(draft_id uuid,version bigint,expires_at timestamptz,changed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,app_private,pg_temp AS $$
DECLARE
  v_draft app_private.kyc_drafts%ROWTYPE;
  v_holder_name text:=nullif(btrim(p_holder_name),'');
  v_now timestamptz:=clock_timestamp();
  v_retired text[];
BEGIN
  IF auth.role()<>'service_role' OR p_owner_user_id IS NULL OR p_draft_id IS NULL
     OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_owner_user_id AND u.status='active')
     OR p_document_type IS NULL OR p_document_type NOT IN ('national_id','passport','driving_license')
     OR p_idle_ttl_seconds IS NULL OR p_idle_ttl_seconds<=0 OR p_absolute_ttl_seconds IS NULL OR p_absolute_ttl_seconds<p_idle_ttl_seconds
     OR p_evidence_revision IS NULL OR p_evidence_revision !~ '^[a-f0-9]{64}$'
     OR p_front_storage_path IS NULL OR p_front_storage_path NOT LIKE p_owner_user_id::text||'/drafts/'||p_draft_id::text||'/%'
     OR p_back_storage_path IS NULL OR p_back_storage_path NOT LIKE p_owner_user_id::text||'/drafts/'||p_draft_id::text||'/%'
     OR p_front_input_sha256 IS NOT NULL AND p_front_input_sha256 !~ '^[a-f0-9]{64}$'
     OR p_back_input_sha256 IS NOT NULL AND p_back_input_sha256 !~ '^[a-f0-9]{64}$'
     OR p_front_evidence_sha256 IS NULL OR p_front_evidence_sha256 !~ '^[a-f0-9]{64}$'
     OR p_back_evidence_sha256 IS NULL OR p_back_evidence_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'invalid_kyc_draft';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('kyc-draft:'||p_owner_user_id::text,0));
  SELECT * INTO v_draft FROM app_private.kyc_drafts d WHERE d.owner_user_id=p_owner_user_id AND d.state='editing' FOR UPDATE;
  IF FOUND THEN
    IF v_draft.id<>p_draft_id OR v_draft.version<>p_expected_version OR v_draft.expires_at<=v_now OR v_draft.absolute_expires_at<=v_now THEN RAISE EXCEPTION 'kyc_draft_conflict'; END IF;
    IF v_draft.document_type=p_document_type AND v_draft.holder_name IS NOT DISTINCT FROM v_holder_name
       AND v_draft.front_storage_path=p_front_storage_path AND v_draft.back_storage_path IS NOT DISTINCT FROM p_back_storage_path
       AND v_draft.front_input_sha256 IS NOT DISTINCT FROM p_front_input_sha256 AND v_draft.back_input_sha256 IS NOT DISTINCT FROM p_back_input_sha256
       AND v_draft.front_evidence_sha256 IS NOT DISTINCT FROM p_front_evidence_sha256 AND v_draft.back_evidence_sha256 IS NOT DISTINCT FROM p_back_evidence_sha256
       AND v_draft.evidence_revision=p_evidence_revision THEN
      RETURN QUERY SELECT v_draft.id,v_draft.version,v_draft.expires_at,false; RETURN;
    END IF;
    v_retired:=ARRAY(SELECT DISTINCT path FROM unnest(v_draft.retired_storage_paths||array_remove(ARRAY[
      CASE WHEN v_draft.front_storage_path IS DISTINCT FROM p_front_storage_path THEN v_draft.front_storage_path END,
      CASE WHEN v_draft.back_storage_path IS DISTINCT FROM p_back_storage_path THEN v_draft.back_storage_path END],NULL)) retired(path) WHERE path IS NOT NULL);
    UPDATE app_private.kyc_drafts d SET document_type=p_document_type,holder_name=v_holder_name,
      front_storage_path=p_front_storage_path,back_storage_path=p_back_storage_path,
      front_input_sha256=p_front_input_sha256,back_input_sha256=p_back_input_sha256,
      front_evidence_sha256=p_front_evidence_sha256,back_evidence_sha256=p_back_evidence_sha256,
      hash_version='sha256_v1',evidence_revision=p_evidence_revision,
      ocr_observation_id=CASE WHEN d.evidence_revision=p_evidence_revision THEN d.ocr_observation_id ELSE NULL END,
      retired_storage_paths=v_retired,version=d.version+1,updated_at=v_now,
      expires_at=least(v_now+make_interval(secs=>p_idle_ttl_seconds),d.absolute_expires_at)
      WHERE d.id=v_draft.id RETURNING d.* INTO v_draft;
  ELSE
    IF p_expected_version IS NOT NULL OR EXISTS(SELECT 1 FROM app_private.kyc_drafts d WHERE d.owner_user_id=p_owner_user_id AND d.state='editing') THEN RAISE EXCEPTION 'kyc_draft_conflict'; END IF;
    INSERT INTO app_private.kyc_drafts(id,owner_user_id,state,document_type,holder_name,front_storage_path,back_storage_path,
      front_input_sha256,back_input_sha256,front_evidence_sha256,back_evidence_sha256,hash_version,evidence_revision,expires_at,absolute_expires_at)
    VALUES(p_draft_id,p_owner_user_id,'editing',p_document_type,v_holder_name,p_front_storage_path,p_back_storage_path,
      p_front_input_sha256,p_back_input_sha256,p_front_evidence_sha256,p_back_evidence_sha256,'sha256_v1',p_evidence_revision,
      least(v_now+make_interval(secs=>p_idle_ttl_seconds),v_now+make_interval(secs=>p_absolute_ttl_seconds)),
      v_now+make_interval(secs=>p_absolute_ttl_seconds)) RETURNING * INTO v_draft;
  END IF;
  INSERT INTO app_private.kyc_draft_events(draft_id,owner_user_id,event_type,actor_id) VALUES(v_draft.id,v_draft.owner_user_id,'saved',p_owner_user_id);
  RETURN QUERY SELECT v_draft.id,v_draft.version,v_draft.expires_at,true;
END; $$;

CREATE OR REPLACE FUNCTION app_private.kyc_evidence_revision(p_submission uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT CASE WHEN bool_and(d.purge_claimed_at IS NULL) AND count(*)=2 AND count(DISTINCT d.side)=2
    THEN md5(string_agg(d.id::text||':'||d.side,',' ORDER BY d.side,d.id)) END
  FROM public.kyc_submissions s LEFT JOIN public.kyc_submission_documents d ON d.submission_id=s.id
  WHERE s.id=p_submission GROUP BY s.document_type;
$$;

CREATE OR REPLACE FUNCTION app_private.finalize_kyc_submission(p_submission_id uuid,p_front_path text,p_back_path text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,app_private,pg_temp AS $$
DECLARE v_case public.kyc_submissions%ROWTYPE; v_pos integer; v_prefix text; v_front_mime text; v_back_mime text;
  v_front_token text; v_back_token text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'unauthorized'; END IF;
  SELECT * INTO v_case FROM public.kyc_submissions WHERE id=p_submission_id AND user_id=auth.uid() AND status='draft' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'draft_not_found'; END IF;
  IF p_back_path IS NULL THEN RAISE EXCEPTION 'documents_missing'; END IF;
  v_prefix:=auth.uid()::text||'/'||p_submission_id::text||'/';
  SELECT (regexp_match(p_front_path,'^'||v_prefix||'([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/front\.(jpg|jpeg|png|webp)$'))[1] INTO v_front_token;
  SELECT (regexp_match(p_back_path,'^'||v_prefix||'([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/back\.(jpg|jpeg|png|webp)$'))[1] INTO v_back_token;
  IF v_front_token IS NULL OR p_front_path=p_back_path OR v_back_token IS NULL OR v_front_token<>v_back_token THEN
    RAISE EXCEPTION 'invalid_document_path';
  END IF;
  SELECT coalesce(metadata->>'mimetype',CASE WHEN name ~* '\.webp$' THEN 'image/webp' WHEN name ~* '\.png$' THEN 'image/png' ELSE 'image/jpeg' END)
    INTO v_front_mime FROM storage.objects WHERE bucket_id='kyc-documents' AND name=p_front_path;
  SELECT coalesce(metadata->>'mimetype',CASE WHEN name ~* '\.webp$' THEN 'image/webp' WHEN name ~* '\.png$' THEN 'image/png' ELSE 'image/jpeg' END)
    INTO v_back_mime FROM storage.objects WHERE bucket_id='kyc-documents' AND name=p_back_path;
  IF v_front_mime IS NULL OR v_back_mime IS NULL THEN RAISE EXCEPTION 'documents_missing'; END IF;
  IF v_front_mime NOT IN ('image/jpeg','image/png','image/webp') OR v_back_mime NOT IN ('image/jpeg','image/png','image/webp') THEN
    RAISE EXCEPTION 'invalid_document_mime';
  END IF;
  INSERT INTO public.kyc_submission_documents(submission_id,side,storage_path,mime_type)
    VALUES(p_submission_id,'front',p_front_path,v_front_mime),
          (p_submission_id,'back',p_back_path,v_back_mime);
  SELECT coalesce(max(queue_position),0)+1 INTO v_pos FROM public.kyc_submissions WHERE status='pending';
  UPDATE public.kyc_submissions SET status='pending',queue_position=v_pos WHERE id=p_submission_id;
  PERFORM set_config('app.allow_verification_write','on',true);
  UPDATE public.users SET kyc_status='pending',updated_at=now() WHERE id=auth.uid();
  PERFORM public.recompute_compatibility_tier(auth.uid());
  RETURN p_submission_id;
END; $$;

CREATE OR REPLACE FUNCTION app_private.record_kyc_draft_ocr_observation_v2(
  p_owner_user_id uuid,p_draft_id uuid,p_artifact_revision text,p_source_revision text,
  p_front_input_sha256 text,p_front_clean_sha256 text,p_back_input_sha256 text,p_back_clean_sha256 text,
  p_clean_transform_version text,p_parser_version text,p_policy_version text,p_engine text,
  p_holder_name text,p_document_number_hmac text,p_document_number_last4 text,p_status text,
  p_confidence numeric,p_issuer_country text,p_nationality text,p_mrz_status text,
  p_visual_comparison_status text,p_expiry_date date,p_failure_code text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','app_private','extensions','pg_temp' AS $$
DECLARE d app_private.kyc_drafts%ROWTYPE; v_source text; v_attempt integer; v_id uuid;
BEGIN
  IF auth.role()<>'service_role' OR p_owner_user_id IS NULL OR p_draft_id IS NULL
    OR p_artifact_revision !~ '^[a-f0-9]{64}$' OR p_source_revision !~ '^[a-f0-9]{64}$'
    OR p_front_input_sha256 !~ '^[a-f0-9]{64}$' OR p_front_clean_sha256 !~ '^[a-f0-9]{64}$'
    OR p_back_input_sha256 IS NULL OR p_back_input_sha256 !~ '^[a-f0-9]{64}$'
    OR p_back_clean_sha256 IS NULL OR p_back_clean_sha256 !~ '^[a-f0-9]{64}$'
    OR p_clean_transform_version !~ '^[A-Za-z0-9._-]{1,64}$' OR p_parser_version !~ '^[A-Za-z0-9._-]{1,64}$'
    OR p_policy_version !~ '^[A-Za-z0-9._-]{1,64}$' OR p_status NOT IN ('extracted','unreadable','unavailable')
    OR (p_document_number_hmac IS NOT NULL AND p_document_number_hmac !~ '^[a-f0-9]{64}$')
    OR (p_document_number_last4 IS NOT NULL AND p_document_number_last4 !~ '^[A-Z0-9]{4}$')
    OR (p_confidence IS NOT NULL AND p_confidence NOT BETWEEN 0 AND 1) THEN
    RAISE EXCEPTION 'invalid_ocr_observation';
  END IF;
  SELECT * INTO d FROM app_private.kyc_drafts WHERE id=p_draft_id AND owner_user_id=p_owner_user_id
    AND state='editing' AND evidence_revision=p_artifact_revision AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'kyc_draft_revision_conflict'; END IF;
  IF d.front_input_sha256 IS DISTINCT FROM p_front_input_sha256
    OR d.back_input_sha256 IS DISTINCT FROM p_back_input_sha256 THEN
    RAISE EXCEPTION 'kyc_ocr_source_conflict';
  END IF;
  v_source := encode(extensions.digest(convert_to(concat_ws('|','kyc-source-v1',d.document_type,p_clean_transform_version,'front',
    p_front_input_sha256,p_front_clean_sha256,'back',
    coalesce(p_back_input_sha256,''),coalesce(p_back_clean_sha256,'')),'UTF8'),'sha256'),'hex');
  IF v_source IS DISTINCT FROM p_source_revision THEN RAISE EXCEPTION 'kyc_ocr_source_revision_invalid'; END IF;
  SELECT coalesce(max(attempt),0)+1 INTO v_attempt FROM app_private.kyc_ocr_observations
    WHERE context_kind='draft' AND context_id=p_draft_id AND evidence_revision=p_artifact_revision;
  INSERT INTO app_private.kyc_ocr_observations(context_kind,context_id,evidence_revision,artifact_revision,source_revision,actual_document_type,
    issuer_country,nationality,mrz_status,visual_comparison_status,expiry_date,front_clean_sha256,back_clean_sha256,clean_transform_version,parser_version,policy_version,attempt,engine,holder_name,
    document_number_hmac,hash_version,document_number_last4,status,confidence,failure_code)
  VALUES('draft',p_draft_id,p_artifact_revision,p_artifact_revision,v_source,d.document_type,upper(p_issuer_country),upper(p_nationality),p_mrz_status,p_visual_comparison_status,p_expiry_date,p_front_clean_sha256,p_back_clean_sha256,
    p_clean_transform_version,p_parser_version,p_policy_version,v_attempt,left(coalesce(p_engine,'unknown'),100),nullif(btrim(p_holder_name),''),
    p_document_number_hmac,CASE WHEN p_document_number_hmac IS NULL THEN NULL ELSE 'hmac_sha256_v1' END,
    p_document_number_last4,p_status,p_confidence,left(p_failure_code,80)) RETURNING id INTO v_id;
  UPDATE app_private.kyc_drafts SET ocr_observation_id=v_id,ocr_source_revision=v_source,updated_at=clock_timestamp() WHERE id=p_draft_id;
  INSERT INTO app_private.kyc_draft_events(draft_id,owner_user_id,event_type,actor_id) VALUES(p_draft_id,p_owner_user_id,'ocr_preview',p_owner_user_id);
  RETURN v_id;
END; $$;
