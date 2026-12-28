import type { SupabaseClient } from '@supabase/supabase-js';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { validateVendorDocument, safeDocumentName } from '@/lib/vendor/onboarding-documents';
import { AuditPersistenceError, requireAuditAndNotify } from '@/lib/audit';

interface Props { params: Promise<{ vendorId: string }> }

const UPLOAD_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{7,63}$/i;

function normalizeUploadId(rawValue: FormDataEntryValue | null, headerValue: string | null): string | null | 'invalid' {
  const candidate = typeof rawValue === 'string' && rawValue.trim()
    ? rawValue.trim()
    : headerValue?.trim() || '';
  if (!candidate) return null;
  if (!UPLOAD_ID_PATTERN.test(candidate)) return 'invalid';
  return candidate;
}

class ResubmissionError extends Error {}

/** The document is saved but the application was not sent for review; the same uploadId can be retried. */
function resubmissionFailed(error: unknown) {
  if (!(error instanceof ResubmissionError)) throw error;
  console.error('[onboarding/documents] resubmission failed:', error.message);
  return apiFail('RESUBMISSION_FAILED', 'Your document was saved but not sent for review. Please upload it again.', 500);
}

async function applyOnboardingResubmissionTransition(
  serviceDb: SupabaseClient,
  vendorId: string,
  documentId: string,
) {
  const nowIso = new Date().toISOString();
  // An approved business that adds a document later stays approved.
  const { error: profileError } = await serviceDb
    .from('vendor_onboarding_profiles')
    .update({ status: 'submitted', updated_at: nowIso })
    .eq('vendor_id', vendorId)
    .neq('status', 'approved');
  if (profileError) throw new ResubmissionError(profileError.message);

  const { data: resubmittedVendor, error: vendorError } = await serviceDb
    .from('vendors')
    .update({ status: 'pending', updated_at: nowIso })
    .eq('id', vendorId)
    .eq('status', 'rejected')
    .select('id,status')
    .maybeSingle();
  if (vendorError) throw new ResubmissionError(vendorError.message);

  // Staff wait for these when they asked for them, or when the shop is suspended; the database knows which.
  const { error: noticeError } = await serviceDb.rpc('notify_vendor_documents_received', { p_vendor_id: vendorId });
  if (noticeError) console.error('[onboarding/documents] staff notice failed:', noticeError.message);

  if (resubmittedVendor) {
    try {
      await requireAuditAndNotify({
        action: 'vendor.resubmitted',
        entityType: 'vendor',
        entityId: vendorId,
        beforeData: { status: 'rejected' },
        afterData: { status: 'pending', document_id: documentId },
      });
    } catch (auditError) {
      if (!(auditError instanceof AuditPersistenceError)) throw auditError;
      console.error('[onboarding-documents] resubmission audit failed', { vendorId, documentId });
    }
  }

  return Boolean(resubmittedVendor);
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  // A shop can be suspended because of missing documents, so it must be able to send them.
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { allowEventVendor: true, allowSuspended: true });
  if (!access.ok) return access.response;

  let form: FormData;
  try { form = await request.formData(); } catch { return apiFail('INVALID_FORM', 'Could not parse form data', 400); }
  const documentType = form.get('documentType');
  const file = form.get('file');
  const uploadId = normalizeUploadId(form.get('uploadId'), request.headers.get('idempotency-key'));
  if (uploadId === 'invalid') {
    return apiFail('INVALID_UPLOAD_ID', 'uploadId must be 8-64 alphanumeric characters, hyphens, or underscores', 422);
  }
  if (typeof documentType !== 'string' || !/^[a-z][a-z0-9_-]{2,59}$/i.test(documentType) || !(file instanceof File)) {
    return apiFail('MISSING_FIELDS', 'documentType and file are required', 422);
  }
  const checked = await validateVendorDocument(file);
  if (!checked.ok) return apiFail(checked.code, 'Document must be a valid PDF or image under 10 MB', 422);

  const { authDb, serviceDb } = access.access;

  // Reconcile retries before writing storage or inserting another row.
  if (uploadId) {
    const { data: existing, error: lookupError } = await authDb
      .from('vendor_documents')
      .select('id,document_type,original_name,status,created_at,client_upload_id')
      .eq('vendor_id', vendorId)
      .eq('client_upload_id', uploadId)
      .maybeSingle();
    if (lookupError && lookupError.code !== '42703') {
      console.error('[onboarding/documents] lookup failed:', lookupError.message);
      return apiFail('DB_ERROR', 'Unable to check existing document upload.', 500);
    }
    if (existing) {
      let resubmitted: boolean;
      try {
        resubmitted = await applyOnboardingResubmissionTransition(serviceDb, vendorId, existing.id);
      } catch (transitionError) {
        return resubmissionFailed(transitionError);
      }
      return apiOk({ ...existing, deduplicated: true, vendorStatus: resubmitted ? 'pending' : undefined }, { status: 200 });
    }
  }

  const safeName = safeDocumentName(file.name);
  const path = uploadId
    ? `${vendorId}/${uploadId}-${safeName}`
    : `${vendorId}/${crypto.randomUUID()}-${safeName}`;
  const storage = serviceDb.storage.from('vendor-documents');
  const uploaded = await storage.upload(path, checked.buffer, {
    contentType: file.type,
    upsert: Boolean(uploadId),
  });
  if (uploaded.error) return apiFail('UPLOAD_FAILED', 'Unable to upload document', 502);

  const insertPayload: Record<string, unknown> = {
    vendor_id: vendorId,
    document_type: documentType,
    storage_path: path,
    original_name: file.name.slice(0, 255),
    mime_type: file.type,
    file_size: file.size,
    uploaded_by: access.access.userId,
    ...(uploadId ? { client_upload_id: uploadId } : {}),
  };

  let { data, error } = await serviceDb
    .from('vendor_documents')
    .insert(insertPayload)
    .select('id,document_type,original_name,status,created_at')
    .single();

  if (error?.code === '23505' && uploadId) {
    const { data: existing } = await authDb
      .from('vendor_documents')
      .select('id,document_type,original_name,status,created_at,storage_path')
      .eq('vendor_id', vendorId)
      .eq('client_upload_id', uploadId)
      .maybeSingle();
    if (existing) {
      if (existing.storage_path && existing.storage_path !== path) {
        await storage.remove([path]).catch(() => {});
      }
      let resubmitted: boolean;
      try {
        resubmitted = await applyOnboardingResubmissionTransition(serviceDb, vendorId, existing.id);
      } catch (transitionError) {
        return resubmissionFailed(transitionError);
      }
      const { storage_path: _ignoredPath, ...publicExisting } = existing;
      void _ignoredPath;
      return apiOk({ ...publicExisting, deduplicated: true, vendorStatus: resubmitted ? 'pending' : undefined }, { status: 200 });
    }
  }

  if (error?.code === '42703' && uploadId) {
    // Graceful fallback if local DB has not yet applied the client_upload_id migration.
    delete insertPayload.client_upload_id;
    const retryInsert = await serviceDb
      .from('vendor_documents')
      .insert(insertPayload)
      .select('id,document_type,original_name,status,created_at')
      .single();
    data = retryInsert.data;
    error = retryInsert.error;
  }

  if (error || !data) {
    await storage.remove([path]).catch(() => {});
    if (error) console.error('[onboarding/documents] insert failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to save document metadata.', 500);
  }

  let resubmitted: boolean;
  try {
    resubmitted = await applyOnboardingResubmissionTransition(serviceDb, vendorId, data.id);
  } catch (transitionError) {
    return resubmissionFailed(transitionError);
  }
  return apiOk({ ...data, ...(resubmitted ? { vendorStatus: 'pending' } : {}) }, { status: 201 });
}

export async function GET(_request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { allowEventVendor: true, allowSuspended: true });
  if (!access.ok) return access.response;
  const [{ data, error }, { data: profile, error: profileError }] = await Promise.all([
    access.access.authDb.from('vendor_documents')
      .select('id,document_type,original_name,mime_type,file_size,status,review_note,created_at,storage_path')
      .eq('vendor_id', vendorId).order('created_at', { ascending: false }),
    access.access.authDb.from('vendor_onboarding_profiles')
      .select('status,review_note,information_due_at').eq('vendor_id', vendorId).maybeSingle(),
  ]);
  if (error || profileError) {
    console.error('[onboarding/documents] list failed:', (error ?? profileError)?.message);
    return apiFail('DB_ERROR', 'Unable to load uploaded documents.', 500);
  }
  const items = await Promise.all((data ?? []).map(async (document) => {
    const signed = await access.access.serviceDb.storage.from('vendor-documents').createSignedUrl(document.storage_path, 300);
    return { ...document, storage_path: undefined, url: signed.data?.signedUrl ?? null };
  }));
  const request = profile?.information_due_at
    ? { note: profile.review_note, dueAt: profile.information_due_at, sent: profile.status !== 'needs_information' }
    : null;
  return apiOk({ items, request });
}
