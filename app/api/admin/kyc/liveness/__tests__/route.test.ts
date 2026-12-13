import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  requireKycReviewer: vi.fn(),
  issueTicket: vi.fn(),
  serviceRpc: vi.fn(),
  storageDownload: vi.fn(),
}));

vi.mock('@/lib/kyc/reviewer-auth', () => ({
  requireKycReviewer: mocks.requireKycReviewer,
}));

vi.mock('@/lib/kyc/service-operation-ticket', () => ({
  issueKycServiceOperationTicket: mocks.issueTicket,
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    rpc: mocks.serviceRpc,
    storage: {
      from: () => ({
        download: mocks.storageDownload,
      }),
    },
  }),
}));

import { GET } from '../[submissionId]/route';

const SUBMISSION_ID = '11111111-1111-4111-8111-111111111111';
const ACCESS_ID = '22222222-2222-4222-8222-222222222222';
const TICKET_ID = '33333333-3333-4333-8333-333333333333';

describe('GET /api/admin/kyc/liveness/[submissionId]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireKycReviewer.mockResolvedValue({ db: {}, user: { id: 'reviewer' }, response: null });
    mocks.issueTicket.mockResolvedValue({
      ticketId: TICKET_ID,
      reviewVersion: 4,
      evidenceRevision: 'rev-1',
    });
    mocks.serviceRpc.mockResolvedValue({
      data: {
        storage_path: 'u/challenges/c/v.webm',
        mime_type: 'video/webm',
        byte_size: 4,
        access_id: ACCESS_ID,
      },
      error: null,
    });
    mocks.storageDownload.mockResolvedValue({
      data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: 'video/webm' }),
      error: null,
    });
  });

  it('enforces reviewer MFA and RBAC before issuing a ticket', async () => {
    mocks.requireKycReviewer.mockResolvedValueOnce({
      db: {},
      user: null,
      response: new Response(JSON.stringify({ error: { code: 'KYC_MFA_REQUIRED' } }), { status: 403 }),
    });

    const response = await GET(new Request('http://localhost/api/admin/kyc/liveness/' + SUBMISSION_ID), {
      params: Promise.resolve({ submissionId: SUBMISSION_ID }),
    });

    expect(response.status).toBe(403);
    expect(mocks.issueTicket).not.toHaveBeenCalled();
  });

  it('streams the liveness video with no-store headers and X-KYC-Liveness-Access-Id', async () => {
    const response = await GET(new Request('http://localhost/api/admin/kyc/liveness/' + SUBMISSION_ID), {
      params: Promise.resolve({ submissionId: SUBMISSION_ID }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('video/webm');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store, max-age=0');
    expect(response.headers.get('X-KYC-Liveness-Access-Id')).toBe(ACCESS_ID);
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(mocks.issueTicket).toHaveBeenCalledWith({}, {
      submissionId: SUBMISSION_ID,
      action: 'liveness.view',
    });
  });

  it('returns 404 when the video is missing or already purged', async () => {
    mocks.serviceRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'liveness_video_not_found' },
    });

    const response = await GET(new Request('http://localhost/api/admin/kyc/liveness/' + SUBMISSION_ID), {
      params: Promise.resolve({ submissionId: SUBMISSION_ID }),
    });

    expect(response.status).toBe(404);
  });
});
