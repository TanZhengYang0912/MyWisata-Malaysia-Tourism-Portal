import { describe, expect, it } from 'vitest';
import {
  buildKycLivenessStoragePath,
  generateKycLivenessChallengeSteps,
  isValidKycLivenessPromptSteps,
  normalizeKycLivenessMime,
  pickSupportedRecorderMimeType,
  validateKycLivenessVideoFile,
} from '../liveness';

function makeVideoFile(bytes: number[], type: string, sizeOverride?: number) {
  const buf = new Uint8Array(bytes).buffer;
  return {
    type,
    size: sizeOverride ?? buf.byteLength,
    arrayBuffer: async () => buf,
  };
}

describe('lib/kyc/liveness', () => {
  it('generates randomized two-step visual challenges with valid shapes', () => {
    const steps = generateKycLivenessChallengeSteps();
    expect(steps).toHaveLength(2);
    expect(isValidKycLivenessPromptSteps(steps)).toBe(true);
    expect(steps.some((step) => step.type === 'turn_head')).toBe(true);
    expect(steps.some((step) => step.type === 'show_fingers')).toBe(true);
  });

  it('normalizes codec-qualified video MIME types and rejects unsupported types', () => {
    expect(normalizeKycLivenessMime('video/webm;codecs=vp8')).toBe('video/webm');
    expect(normalizeKycLivenessMime('video/mp4;codecs=avc1.42E01E')).toBe('video/mp4');
    expect(normalizeKycLivenessMime('video/quicktime')).toBeNull();
    expect(normalizeKycLivenessMime('image/jpeg')).toBeNull();
  });

  it('validates real WebM EBML and MP4 ftyp video headers', async () => {
    const webm = makeVideoFile([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81], 'video/webm;codecs=vp8');
    const webmResult = await validateKycLivenessVideoFile(webm, 5500);
    expect(webmResult.ok).toBe(true);
    if (webmResult.ok) {
      expect(webmResult.mimeType).toBe('video/webm');
      expect(webmResult.sha256).toMatch(/^[a-f0-9]{64}$/);
    }

    const mp4 = makeVideoFile([
      0x00, 0x00, 0x00, 0x18,
      0x66, 0x74, 0x79, 0x70, // ftyp
      0x6d, 0x70, 0x34, 0x32, // mp42
      0x00, 0x00, 0x00, 0x00,
    ], 'video/mp4');
    const mp4Result = await validateKycLivenessVideoFile(mp4, 6000);
    expect(mp4Result.ok).toBe(true);
    if (mp4Result.ok) {
      expect(mp4Result.mimeType).toBe('video/mp4');
    }
  });

  it('rejects spoofed content, oversized files, and out-of-range durations', async () => {
    const fakeWebm = makeVideoFile([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 'video/webm');
    expect(await validateKycLivenessVideoFile(fakeWebm, 5000)).toEqual({
      ok: false,
      code: 'INVALID_VIDEO_CONTENT',
    });

    const oversized = makeVideoFile([0x1a, 0x45, 0xdf, 0xa3], 'video/webm', 5 * 1024 * 1024);
    expect(await validateKycLivenessVideoFile(oversized, 5000, 4 * 1024 * 1024)).toEqual({
      ok: false,
      code: 'VIDEO_TOO_LARGE',
    });

    const tooShort = makeVideoFile([0x1a, 0x45, 0xdf, 0xa3], 'video/webm');
    expect(await validateKycLivenessVideoFile(tooShort, 1200)).toEqual({
      ok: false,
      code: 'INVALID_VIDEO_DURATION',
    });
  });

  it('builds deterministic scoped storage paths and selects supported recorder MIME', () => {
    expect(buildKycLivenessStoragePath('u-1', 'c-1', 'tok-1', 'video/mp4')).toBe('u-1/challenges/c-1/tok-1.mp4');
    expect(pickSupportedRecorderMimeType((mime) => mime === 'video/mp4')).toBe('video/mp4');
    expect(pickSupportedRecorderMimeType(() => false)).toBeNull();
  });
});
