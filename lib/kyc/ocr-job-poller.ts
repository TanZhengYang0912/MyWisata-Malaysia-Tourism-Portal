import type { KycOcrJobView } from '@/lib/kyc/ocr-queue';

export async function pollKycOcrJob(
  jobId: string,
  options?: {
    intervalMs?: number;
    maxAttempts?: number;
    signal?: AbortSignal;
  },
): Promise<KycOcrJobView> {
  const intervalMs = options?.intervalMs ?? 2000;
  const maxAttempts = options?.maxAttempts ?? 20;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (options?.signal?.aborted) {
      throw new Error('ocr_poll_aborted');
    }

    const response = await fetch(`/api/kyc/ocr-jobs/${encodeURIComponent(jobId)}`, {
      cache: 'no-store',
      signal: options?.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body?.data?.job) {
      throw new Error(body?.error?.message ?? 'Failed to check OCR status');
    }

    const job = body.data.job as KycOcrJobView;
    if (job.status === 'completed' || job.status === 'failed') {
      return job;
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error('ocr_poll_timeout');
}
