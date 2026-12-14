-- Add vendor-scoped client_upload_id idempotency key for onboarding business proof uploads
-- so retries after lost responses reconcile cleanly without duplicating storage objects or rows.

ALTER TABLE public.vendor_documents
  ADD COLUMN IF NOT EXISTS client_upload_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_vendor_documents_vendor_client_upload_id
  ON public.vendor_documents (vendor_id, client_upload_id)
  WHERE client_upload_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
