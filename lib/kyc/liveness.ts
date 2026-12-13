import 'server-only';

import { createHash, randomInt } from 'node:crypto';
import { validateMagicBytes } from './magic-bytes';
import type { KycLivenessPromptStep } from './types';
import {
  KYC_LIVENESS_DEFAULT_MAX_BYTES,
  KYC_LIVENESS_MAX_DURATION_MS,
  KYC_LIVENESS_MIN_DURATION_MS,
  normalizeKycLivenessMime,
  type KycLivenessVideoMime,
} from './liveness-policy';

export * from './liveness-policy';

const MIN_CONFIGURED_MAX_BYTES = 512 * 1024;
const MAX_CONFIGURED_MAX_BYTES = 8 * 1024 * 1024;
const DIRECTIONS = ['left', 'right'] as const;
const FINGER_COUNTS = [2, 3, 4, 5] as const;

export function isKycLivenessRequired(): boolean {
  return process.env.KYC_LIVENESS_REQUIRED !== 'false';
}

export function kycLivenessMaxBytes(): number {
  const configured = Number(process.env.KYC_LIVENESS_MAX_BYTES);
  if (Number.isSafeInteger(configured) && configured >= MIN_CONFIGURED_MAX_BYTES && configured <= MAX_CONFIGURED_MAX_BYTES) {
    return configured;
  }
  return KYC_LIVENESS_DEFAULT_MAX_BYTES;
}

export function generateKycLivenessChallengeSteps(): KycLivenessPromptStep[] {
  const direction = DIRECTIONS[randomInt(0, DIRECTIONS.length)];
  const count = FINGER_COUNTS[randomInt(0, FINGER_COUNTS.length)];
  const turnStep: KycLivenessPromptStep = { type: 'turn_head', direction };
  const fingerStep: KycLivenessPromptStep = { type: 'show_fingers', count };
  return randomInt(0, 2) === 0 ? [turnStep, fingerStep] : [fingerStep, turnStep];
}

export function extensionForLivenessMime(mimeType: KycLivenessVideoMime): 'webm' | 'mp4' {
  return mimeType === 'video/mp4' ? 'mp4' : 'webm';
}

export function buildKycLivenessStoragePath(
  userId: string,
  challengeId: string,
  token: string,
  mimeType: KycLivenessVideoMime,
): string {
  return `${userId}/challenges/${challengeId}/${token}.${extensionForLivenessMime(mimeType)}`;
}

type UploadVideoFile = Pick<File, 'type' | 'size' | 'arrayBuffer'>;

export type KycLivenessUploadValidation =
  | {
      ok: true;
      buffer: Buffer;
      mimeType: KycLivenessVideoMime;
      byteSize: number;
      durationMs: number;
      sha256: string;
    }
  | {
      ok: false;
      code: 'INVALID_VIDEO_TYPE' | 'VIDEO_TOO_LARGE' | 'INVALID_VIDEO_DURATION' | 'INVALID_VIDEO_CONTENT';
    };

export async function validateKycLivenessVideoFile(
  file: UploadVideoFile,
  durationMs: number,
  maxBytes = kycLivenessMaxBytes(),
): Promise<KycLivenessUploadValidation> {
  const mimeType = normalizeKycLivenessMime(file.type);
  if (!mimeType) return { ok: false, code: 'INVALID_VIDEO_TYPE' };
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > maxBytes) {
    return { ok: false, code: 'VIDEO_TOO_LARGE' };
  }
  if (!Number.isSafeInteger(durationMs) || durationMs < KYC_LIVENESS_MIN_DURATION_MS || durationMs > KYC_LIVENESS_MAX_DURATION_MS) {
    return { ok: false, code: 'INVALID_VIDEO_DURATION' };
  }

  const rawBuffer = await file.arrayBuffer();
  if (rawBuffer.byteLength <= 0 || rawBuffer.byteLength > maxBytes) {
    return { ok: false, code: 'VIDEO_TOO_LARGE' };
  }
  if (!await validateMagicBytes(rawBuffer, mimeType)) {
    return { ok: false, code: 'INVALID_VIDEO_CONTENT' };
  }
  const buffer = Buffer.from(rawBuffer);
  const sha256 = createHash('sha256').update(buffer).digest('hex');
  return { ok: true, buffer, mimeType, byteSize: buffer.byteLength, durationMs, sha256 };
}
