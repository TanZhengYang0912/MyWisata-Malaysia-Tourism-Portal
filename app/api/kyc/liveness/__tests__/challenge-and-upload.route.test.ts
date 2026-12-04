import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  reserveGuestRateLimit: vi.fn(),
  serviceFrom: vi.fn(),
  serviceRpc: vi.fn(),
  storageUpload: vi.fn(),
  storageRemove: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser },
  }),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: mocks.serviceFrom,
    rpc: mocks.serviceRpc,
    storage: {
      from: () => ({
        upload: mocks.storageUpload,
        remove: mocks.storageRemove,
      }),
    },
  }),
}));

vi.mock('@/lib/checkout/guest-session', () => ({
  reserveGuestRateLimit: mocks.reserveGuestRateLimit,
}));

import { POST as issueChallenge } from '../challenge/route';
import { POST as uploadLiveness } from '../upload/route';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const CHALLENGE_ID = '22222222-2222-4222-8222-222222222222';

describe('KYC liveness challenge & upload routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mocks.reserveGuestRateLimit.mockResolvedValue(true);
    mocks.serviceFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          in: () => ({
            limit: async () => ({ data: [], error: null }),
          }),
        }),
      }),
    });
    mocks.storageUpload.mockResolvedValue({ error: null });
    mocks.storageRemove.mockResolvedValue({ error: null });
  });

  it('rejects unauthenticated challenge requests', async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null } });
    const response = await issueChallenge(new Request('http://localhost/api/kyc/liveness/challenge', { method: 'POST' }));
    expect(response.status).toBe(401);
  });

  it('issues a randomized challenge with no-store headers', async () => {
    mocks.serviceRpc.mockResolvedValueOnce({
      data: {
        challengeId: CHALLENGE_ID,
        challengeVersion: 'v1',
        promptSteps: [{ type: 'turn_head', direction: 'left' }, { type: 'show_fingers', count: 3 }],
        expiresAt: '2026-12-04T22:00:00Z',
        reused: false,
      },
      error: null,
    });

    const response = await issueChallenge(new Request('http://localhost/api/kyc/liveness/challenge', { method: 'POST' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    const body = await response.json();
    expect(body.data.challengeId).toBe(CHALLENGE_ID);
    expect(body.data.promptSteps).toHaveLength(2);
  });

  it('validates WebM magic bytes, uploads to kyc-liveness-videos, and never leaks storage_path', async () => {
    mocks.serviceRpc.mockResolvedValueOnce({
      data: {
        challengeId: CHALLENGE_ID,
        status: 'uploaded',
        mimeType: 'video/webm',
        byteSize: 8,
        durationMs: 6000,
        replayed: false,
      },
      error: null,
    });

    const form = new FormData();
    form.set('challengeId', CHALLENGE_ID);
    form.set('durationMs', '6000');
    form.set('videoFile', new File([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81])], 'live.webm', { type: 'video/webm' }));

    const response = await uploadLiveness(new Request('http://localhost/api/kyc/liveness/upload', {
      method: 'POST',
      body: form,
    }));

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.data.challengeId).toBe(CHALLENGE_ID);
    expect(JSON.stringify(body)).not.toContain('challenges/');
    expect(mocks.storageUpload).toHaveBeenCalledTimes(1);
  });

  it('rejects spoofed non-video payloads before touching storage', async () => {
    const form = new FormData();
    form.set('challengeId', CHALLENGE_ID);
    form.set('durationMs', '6000');
    form.set('videoFile', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'fake.webm', { type: 'video/webm' }));

    const response = await uploadLiveness(new Request('http://localhost/api/kyc/liveness/upload', {
      method: 'POST',
      body: form,
    }));

    expect(response.status).toBe(422);
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it('removes uploaded object if challenge attachment fails with expiry', async () => {
    mocks.serviceRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'kyc_liveness_challenge_expired' },
    });

    const form = new FormData();
    form.set('challengeId', CHALLENGE_ID);
    form.set('durationMs', '6000');
    form.set('videoFile', new File([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02])], 'live.webm', { type: 'video/webm' }));

    const response = await uploadLiveness(new Request('http://localhost/api/kyc/liveness/upload', {
      method: 'POST',
      body: form,
    }));

    expect(response.status).toBe(409);
    expect(mocks.storageRemove).toHaveBeenCalledTimes(1);
  });
});
