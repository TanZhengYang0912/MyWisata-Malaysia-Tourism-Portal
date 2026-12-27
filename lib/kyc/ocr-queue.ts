import { createServiceClient } from '@/lib/supabase/service';
import type { KycDocumentType } from '@/lib/kyc/document-policy';

export type KycOcrJobStatus = 'pending' | 'processing' | 'completed' | 'failed';

export type KycOcrJobView = {
  id: string;
  draftId: string;
  documentType: KycDocumentType;
  status: KycOcrJobStatus;
  failureCode: string | null;
  result: {
    status: string | null;
    holderName: string | null;
    documentNumber: string | null;
    expiryDate: string | null;
    confidence: number | null;
    providerModel: string | null;
  } | null;
  updatedAt: string;
};

export function isKycOcrQueueEnabled(): boolean {
  return process.env.KYC_OCR_QUEUE_ENABLED === 'true';
}

export async function enqueueKycOcrJob(params: {
  userId: string;
  draftId: string;
  documentType: KycDocumentType;
  frontPath: string;
  backPath: string | null;
}): Promise<{ id: string; status: KycOcrJobStatus } | { error: string }> {
  const service = createServiceClient();
  const { data, error } = await service
    .from('kyc_ocr_jobs')
    .insert({
      user_id: params.userId,
      draft_id: params.draftId,
      document_type: params.documentType,
      front_path: params.frontPath,
      back_path: params.backPath,
      status: 'pending',
    })
    .select('id, status')
    .single();

  if (error || !data) {
    return { error: error?.message ?? 'enqueue_failed' };
  }
  return { id: String(data.id), status: data.status as KycOcrJobStatus };
}

export async function getOwnerKycOcrJob(params: {
  jobId: string;
  userId: string;
}): Promise<KycOcrJobView | null> {
  const service = createServiceClient();
  const { data, error } = await service
    .from('kyc_ocr_jobs')
    .select(
      'id, draft_id, document_type, status, failure_code, result_status, result_holder_name, result_document_number, result_expiry_date, result_confidence, result_provider_model, updated_at',
    )
    .eq('id', params.jobId)
    .eq('user_id', params.userId)
    .maybeSingle();

  if (error || !data) return null;

  return {
    id: String(data.id),
    draftId: String(data.draft_id),
    documentType: data.document_type as KycDocumentType,
    status: data.status as KycOcrJobStatus,
    failureCode: typeof data.failure_code === 'string' ? data.failure_code : null,
    result:
      data.status === 'completed'
        ? {
            status: typeof data.result_status === 'string' ? data.result_status : null,
            holderName: typeof data.result_holder_name === 'string' ? data.result_holder_name : null,
            documentNumber: typeof data.result_document_number === 'string' ? data.result_document_number : null,
            expiryDate: typeof data.result_expiry_date === 'string' ? data.result_expiry_date : null,
            confidence: typeof data.result_confidence === 'number' ? data.result_confidence : null,
            providerModel: typeof data.result_provider_model === 'string' ? data.result_provider_model : null,
          }
        : null,
    updatedAt: String(data.updated_at),
  };
}
