import type { KycLivenessPromptStep, KycLivenessSummary } from './types';

export const KYC_LIVENESS_BUCKET = 'kyc-liveness-videos';
export const KYC_LIVENESS_ALLOWED_MIMES = ['video/webm', 'video/mp4'] as const;
export type KycLivenessVideoMime = (typeof KYC_LIVENESS_ALLOWED_MIMES)[number];

export const KYC_LIVENESS_DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
export const KYC_LIVENESS_MIN_DURATION_MS = 2000;
export const KYC_LIVENESS_MAX_DURATION_MS = 15000;
export const KYC_LIVENESS_RECORDING_DURATION_MS = 7000;
export const KYC_LIVENESS_CHALLENGE_TTL_SECONDS = 180;
export const KYC_LIVENESS_VIDEO_BITRATE_BPS = 600_000;

export const KYC_LIVENESS_RECORDER_MIME_CANDIDATES = [
  'video/webm;codecs=vp8',
  'video/webm;codecs=vp9',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
] as const;

export function normalizeKycLivenessMime(raw: string | null | undefined): KycLivenessVideoMime | null {
  if (!raw) return null;
  const base = raw.split(';', 1)[0]?.trim().toLowerCase();
  if (base === 'video/webm' || base === 'video/mp4') return base;
  return null;
}

export function isValidKycLivenessPromptSteps(value: unknown): value is KycLivenessPromptStep[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 4) return false;
  return value.every((step) => {
    if (!step || typeof step !== 'object') return false;
    const record = step as Record<string, unknown>;
    if (record.type === 'turn_head') {
      return record.direction === 'left' || record.direction === 'right';
    }
    if (record.type === 'show_fingers') {
      return record.count === 2 || record.count === 3 || record.count === 4 || record.count === 5;
    }
    return false;
  });
}

export function parseAdminKycLivenessSummary(value: unknown): KycLivenessSummary | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const status = raw.status;
  if (
    status !== 'not_required' && status !== 'missing' && status !== 'issued'
    && status !== 'uploaded' && status !== 'bound' && status !== 'expired'
    && status !== 'abandoned' && status !== 'purged'
  ) {
    return null;
  }
  const promptSteps = isValidKycLivenessPromptSteps(raw.promptSteps) ? raw.promptSteps : [];
  const mimeType = normalizeKycLivenessMime(typeof raw.mimeType === 'string' ? raw.mimeType : null);
  return {
    required: raw.required === true,
    status,
    challengeVersion: typeof raw.challengeVersion === 'string' ? raw.challengeVersion : null,
    promptSteps,
    recordedAt: typeof raw.recordedAt === 'string' ? raw.recordedAt : null,
    mimeType,
    byteSize: typeof raw.byteSize === 'number' && Number.isSafeInteger(raw.byteSize) ? raw.byteSize : null,
    durationMs: typeof raw.durationMs === 'number' && Number.isSafeInteger(raw.durationMs) ? raw.durationMs : null,
    videoAvailable: raw.videoAvailable === true,
    purgedAt: typeof raw.purgedAt === 'string' ? raw.purgedAt : null,
  };
}

export function pickSupportedRecorderMimeType(
  isTypeSupported: ((mimeType: string) => boolean) | undefined,
): string | null {
  if (typeof isTypeSupported !== 'function') return null;
  for (const candidate of KYC_LIVENESS_RECORDER_MIME_CANDIDATES) {
    if (isTypeSupported(candidate)) return candidate;
  }
  return null;
}
