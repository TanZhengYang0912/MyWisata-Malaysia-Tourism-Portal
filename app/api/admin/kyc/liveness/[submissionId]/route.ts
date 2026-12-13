import { requireKycReviewer } from '@/lib/kyc/reviewer-auth';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail } from '@/lib/validation/schemas';
import { issueKycServiceOperationTicket } from '@/lib/kyc/service-operation-ticket';
import {
  extensionForLivenessMime,
  KYC_LIVENESS_BUCKET,
  normalizeKycLivenessMime,
} from '@/lib/kyc/liveness';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Props {
  params: Promise<{ submissionId: string }>;
}

export async function GET(_request: Request, { params }: Props) {
  const { db, response } = await requireKycReviewer();
  if (response) return response;

  const { submissionId } = await params;
  if (!UUID.test(submissionId)) {
    return apiFail('NOT_FOUND', 'Liveness video not found', 404);
  }

  const ticket = await issueKycServiceOperationTicket(db, {
    submissionId,
    action: 'liveness.view',
  });
  if (!ticket) {
    return apiFail('LIVENESS_UNAVAILABLE', 'Liveness video access could not be authorized', 503);
  }

  const service = createServiceClient();
  const { data: access, error } = await service.rpc('get_kyc_liveness_video_view_v1', {
    p_submission_id: submissionId,
    p_ticket_id: ticket.ticketId,
    p_review_version: ticket.reviewVersion,
    p_evidence_revision: ticket.evidenceRevision,
  });
  if (error) {
    if (error.message.includes('admin_required') || error.message.includes('kyc_operation_ticket_invalid')) {
      return apiFail('FORBIDDEN', 'KYC review authorization required', 403);
    }
    if (error.message.includes('liveness_video_not_found')) {
      return apiFail('NOT_FOUND', 'Liveness video not found', 404);
    }
    return apiFail('LIVENESS_UNAVAILABLE', 'Liveness video is temporarily unavailable', 500);
  }

  const record = access as {
    storage_path?: unknown;
    mime_type?: unknown;
    access_id?: unknown;
  } | null;
  if (!record || typeof record.storage_path !== 'string' || typeof record.access_id !== 'string') {
    return apiFail('NOT_FOUND', 'Liveness video not found', 404);
  }

  const { data: videoBlob, error: downloadError } = await service.storage
    .from(KYC_LIVENESS_BUCKET)
    .download(record.storage_path);
  if (downloadError || !videoBlob) {
    return apiFail('LIVENESS_UNAVAILABLE', 'Liveness video is temporarily unavailable', 500);
  }

  const mimeType = normalizeKycLivenessMime(
    typeof record.mime_type === 'string' ? record.mime_type : videoBlob.type,
  );
  if (!mimeType) {
    return apiFail('LIVENESS_UNAVAILABLE', 'Liveness video is temporarily unavailable', 500);
  }

  return new Response(videoBlob, {
    headers: {
      'Content-Type': mimeType,
      'Cache-Control': 'private, no-store, max-age=0',
      'Content-Disposition': `inline; filename="kyc-liveness.${extensionForLivenessMime(mimeType)}"`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-KYC-Liveness-Access-Id': record.access_id,
    },
  });
}
