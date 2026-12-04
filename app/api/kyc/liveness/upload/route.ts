import { randomUUID } from 'node:crypto';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { reserveGuestRateLimit } from '@/lib/checkout/guest-session';
import { readBoundedFormData, RequestBodyError } from '@/lib/validation/request-body';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import {
  buildKycLivenessStoragePath,
  KYC_LIVENESS_BUCKET,
  kycLivenessMaxBytes,
  validateKycLivenessVideoFile,
} from '@/lib/kyc/liveness';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function withPrivateHeaders(response: Response) {
  response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

export async function POST(request: Request) {
  const authenticated = await createClient();
  const { data: { user } } = await authenticated.auth.getUser();
  if (!user) return withPrivateHeaders(apiFail('UNAUTHORIZED', 'Sign in required', 401));

  if (!await reserveGuestRateLimit(`kyc-liveness-upload:${user.id}`, 6, 600)) {
    return withPrivateHeaders(apiFail('RATE_LIMITED', 'Too many video upload attempts; please try again shortly', 429));
  }

  const maxBytes = kycLivenessMaxBytes();
  let formData: FormData;
  try {
    formData = await readBoundedFormData(request, maxBytes + 64 * 1024, request.signal);
  } catch (error) {
    const status = error instanceof RequestBodyError && error.code === 'too_large'
      ? 413
      : error instanceof RequestBodyError && error.code === 'timeout'
        ? 408
        : 400;
    return withPrivateHeaders(apiFail('INVALID_FORM', 'Verification video exceeded upload limits', status));
  }

  const challengeId = formData.get('challengeId');
  const durationRaw = formData.get('durationMs');
  const videoFile = formData.get('videoFile');
  const durationMs = typeof durationRaw === 'string' && /^\d+$/.test(durationRaw.trim()) ? Number(durationRaw.trim()) : NaN;

  if (typeof challengeId !== 'string' || !UUID.test(challengeId) || !(videoFile instanceof File) || !Number.isSafeInteger(durationMs)) {
    return withPrivateHeaders(apiFail('MISSING_FIELDS', 'challengeId, durationMs, and videoFile are required', 422));
  }

  const validated = await validateKycLivenessVideoFile(videoFile, durationMs, maxBytes);
  if (!validated.ok) {
    const message = validated.code === 'VIDEO_TOO_LARGE'
      ? `Verification video must be under ${Math.round(maxBytes / (1024 * 1024))} MB`
      : validated.code === 'INVALID_VIDEO_DURATION'
        ? 'Verification video must be between 2 and 15 seconds long'
        : 'Verification video must be a valid WebM or MP4 recording';
    return withPrivateHeaders(apiFail(validated.code, message, 422));
  }

  const service = createServiceClient();
  const storagePath = buildKycLivenessStoragePath(user.id, challengeId, randomUUID(), validated.mimeType);
  const uploadResult = await service.storage.from(KYC_LIVENESS_BUCKET).upload(storagePath, validated.buffer, {
    contentType: validated.mimeType,
    upsert: false,
  });
  if (uploadResult.error) {
    return withPrivateHeaders(apiFail('UPLOAD_FAILED', 'Unable to store live verification video', 502));
  }

  const { data, error } = await service.rpc('attach_kyc_liveness_upload', {
    p_user_id: user.id,
    p_challenge_id: challengeId,
    p_storage_path: storagePath,
    p_mime_type: validated.mimeType,
    p_byte_size: validated.byteSize,
    p_duration_ms: validated.durationMs,
    p_sha256: validated.sha256,
  });

  if (error || !data || typeof data !== 'object') {
    await service.storage.from(KYC_LIVENESS_BUCKET).remove([storagePath]).catch(() => undefined);
    const message = error?.message ?? '';
    if (message.includes('kyc_liveness_challenge_expired')) {
      return withPrivateHeaders(apiFail('LIVENESS_CHALLENGE_EXPIRED', 'Challenge expired; request a new challenge and record again', 409));
    }
    if (message.includes('kyc_liveness_challenge_not_found')) {
      return withPrivateHeaders(apiFail('LIVENESS_CHALLENGE_NOT_FOUND', 'Challenge not found; request a new challenge', 404));
    }
    if (message.includes('kyc_liveness_challenge_already_used')) {
      return withPrivateHeaders(apiFail('LIVENESS_CHALLENGE_USED', 'Challenge already used; request a new challenge to re-record', 409));
    }
    return withPrivateHeaders(apiFail('LIVENESS_UPLOAD_FAILED', 'Unable to record live verification video', 500));
  }

  const result = data as {
    challengeId: string;
    status: string;
    mimeType: string;
    byteSize: number;
    durationMs: number;
    replayed?: boolean;
    storagePathToDiscard?: string | null;
  };
  if (typeof result.storagePathToDiscard === 'string') {
    await service.storage.from(KYC_LIVENESS_BUCKET).remove([result.storagePathToDiscard]).catch(() => undefined);
  }

  return withPrivateHeaders(apiOk({
    challengeId: result.challengeId,
    status: result.status,
    mimeType: result.mimeType,
    byteSize: result.byteSize,
    durationMs: result.durationMs,
    replayed: result.replayed === true,
  }, { status: 201 }));
}
