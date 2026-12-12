import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

interface Props {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, { params }: Props) {
  const { id: vendorId } = await params;
  const { response } = await requireStaffPermission('admin.vendor.manage');
  if (response) return response;

  if (!databaseUuidSchema.safeParse(vendorId).success) {
    return apiFail('VALIDATION_FAILED', 'vendorId must be a valid UUID', 400);
  }

  const url = new URL(request.url);
  const documentId = url.searchParams.get('documentId');
  if (documentId && !databaseUuidSchema.safeParse(documentId).success) {
    return apiFail('VALIDATION_FAILED', 'documentId must be a valid UUID', 400);
  }

  const service = createServiceClient();
  let query = service
    .from('vendor_documents')
    .select('id,document_type,original_name,mime_type,file_size,status,review_note,created_at,storage_path')
    .eq('vendor_id', vendorId)
    .order('created_at', { ascending: false });
  if (documentId) {
    query = query.eq('id', documentId);
  }
  const { data, error } = await query;

  if (error) {
    return apiFail('DB_ERROR', 'Unable to load vendor documents', 500);
  }

  if (documentId && (!data || data.length === 0)) {
    return apiFail('NOT_FOUND', 'Document not found', 404);
  }

  const SIGNED_URL_TTL_SECONDS = 300;
  const items = await Promise.all(
    (data ?? []).map(async (document) => {
      const normalizedPath = typeof document.storage_path === 'string'
        ? document.storage_path.replace(/^\/+/, '')
        : '';
      const validPath = normalizedPath.startsWith(`${vendorId}/`)
        && !normalizedPath.includes('..')
        && !normalizedPath.includes('\\');
      let signedUrl: string | null = null;
      if (validPath) {
        const signed = await service.storage
          .from('vendor-documents')
          .createSignedUrl(normalizedPath, SIGNED_URL_TTL_SECONDS);
        if (!signed.error) {
          signedUrl = signed.data?.signedUrl ?? null;
        }
      }
      return {
        id: document.id,
        document_type: document.document_type,
        original_name: document.original_name,
        mime_type: document.mime_type,
        file_size: document.file_size,
        status: document.status,
        review_note: document.review_note,
        created_at: document.created_at,
        url: signedUrl,
        expires_at: signedUrl ? new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000).toISOString() : null,
      };
    }),
  );

  const res = apiOk(documentId ? items[0] : items);
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}
