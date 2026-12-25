-- No identity application could be sent, so nobody could unlock withdrawals:
-- 1. The customer's confirmation writes the confirmed name onto the draft, but the snapshot guard refused every
--    change. The guard now starts when the application leaves the draft state; it protects what a reviewer sees.
-- 2. The clean-up after a failed attempt could never delete the draft (its operation and confirmation still pointed
--    at it), so the customer stayed locked out with "you already have an active submission".
-- 3. A draft left behind by an interrupted attempt is retired after five minutes when the customer sends again.
CREATE OR REPLACE FUNCTION public.protect_kyc_identity_snapshot()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
     NEW.legal_name_snapshot IS DISTINCT FROM OLD.legal_name_snapshot
     OR NEW.email_snapshot IS DISTINCT FROM OLD.email_snapshot
     OR NEW.phone_snapshot IS DISTINCT FROM OLD.phone_snapshot
     OR NEW.identity_snapshot_captured_at IS DISTINCT FROM OLD.identity_snapshot_captured_at) THEN
    RAISE EXCEPTION 'kyc_identity_snapshot_immutable';
  END IF;
  RETURN NEW;
END;
$$;

DO $patch$
DECLARE
  v_change text[];
  v_definition text;
  v_changes constant text[][] := ARRAY[
    ['app_private.abandon_kyc_submission(uuid)',
     '  DELETE FROM public.kyc_ocr_results
   WHERE submission_id = p_submission_id;',
     '  UPDATE app_private.kyc_operations
     SET submission_id = NULL, state = ''failed'', updated_at = clock_timestamp()
   WHERE submission_id = p_submission_id AND owner_user_id = auth.uid() AND kind = ''submit'';
  DELETE FROM app_private.kyc_user_confirmations
   WHERE submission_id = p_submission_id;
  DELETE FROM public.kyc_ocr_results
   WHERE submission_id = p_submission_id;'],
    ['app_private.begin_kyc_submission_v2(uuid,uuid,text,text,text,text,boolean)',
     'UPDATE app_private.kyc_operations SET submission_id=v_submission_id,updated_at=clock_timestamp() WHERE id=p_operation_id;',
     'UPDATE app_private.kyc_operations SET submission_id=v_submission_id,state=''processing'',updated_at=clock_timestamp() WHERE id=p_operation_id;'],
    ['public.begin_kyc_submission(uuid,text,text,text,boolean)',
     '     AND status = ''info_requested'';',
     '     AND (status = ''info_requested'' OR (status = ''draft'' AND created_at < now() - interval ''5 minutes''));']
  ];
BEGIN
  FOREACH v_change SLICE 1 IN ARRAY v_changes LOOP
    v_definition := pg_get_functiondef(v_change[1]::regprocedure);
    IF (length(v_definition) - length(replace(v_definition, v_change[2], ''))) / length(v_change[2]) <> 1 THEN
      RAISE EXCEPTION 'kyc_submission_drift: %', v_change[1];
    END IF;
    EXECUTE replace(v_definition, v_change[2], v_change[3]);
  END LOOP;
END;
$patch$;
