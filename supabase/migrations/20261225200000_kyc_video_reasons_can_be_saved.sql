-- The reviewer can choose a reason about the verification video, and
-- app_private.admin_review_kyc accepts it, but the table's own check still only knew
-- the document reasons. Every such decision failed and the case could not be closed.
ALTER TABLE public.kyc_submissions
  DROP CONSTRAINT kyc_submissions_review_reason_code_check;

ALTER TABLE public.kyc_submissions
  ADD CONSTRAINT kyc_submissions_review_reason_code_check CHECK (
    review_reason_code IS NULL OR review_reason_code = ANY (ARRAY[
      'document_unreadable',
      'document_incomplete',
      'document_mismatch',
      'document_expired',
      'document_suspected_tampering',
      'liveness_challenge_failed',
      'liveness_face_mismatch',
      'liveness_video_unusable',
      'other'
    ]::text[])
  );
