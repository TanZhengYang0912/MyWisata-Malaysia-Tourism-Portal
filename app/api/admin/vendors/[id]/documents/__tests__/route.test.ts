import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireStaffPermission: vi.fn(),
  createServiceClient: vi.fn(),
}));

vi.mock('@/lib/staff-permissions/server', () => ({
  requireStaffPermission: mocks.requireStaffPermission,
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}));

import { GET } from '../route';

const VENDOR_ID = '11111111-1111-4111-8111-111111111111';

describe('GET /api/admin/vendors/:id/documents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStaffPermission.mockResolvedValue({
      db: {},
      user: { id: 'admin-1' },
      response: null,
    });
  });

  it('blocks callers lacking admin.vendor.manage permission', async () => {
    mocks.requireStaffPermission.mockResolvedValue({
      db: {},
      user: null,
      response: Response.json({ data: null, error: { code: 'FORBIDDEN' } }, { status: 403 }),
    });

    const response = await GET(new Request('http://localhost/api/admin/vendors/x/documents'), {
      params: Promise.resolve({ id: VENDOR_ID }),
    });

    expect(response.status).toBe(403);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it('rejects malformed vendor IDs before querying storage', async () => {
    const response = await GET(new Request('http://localhost/api/admin/vendors/not-a-uuid/documents'), {
      params: Promise.resolve({ id: 'not-a-uuid' }),
    });

    expect(response.status).toBe(400);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it('returns vendor documents with short-lived signed URLs', async () => {
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.example/signed/ssm.pdf?token=abc' },
      error: null,
    });
    mocks.createServiceClient.mockReturnValue({
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({
          data: [
            {
              id: 'doc-1',
              document_type: 'ssm_certificate',
              original_name: 'ssm.pdf',
              mime_type: 'application/pdf',
              file_size: 4096,
              status: 'pending',
              review_note: null,
              created_at: '2026-12-11T08:00:00.000Z',
              storage_path: `${VENDOR_ID}/ssm.pdf`,
            },
          ],
          error: null,
        }),
      })),
      storage: {
        from: vi.fn(() => ({ createSignedUrl })),
      },
    });

    const response = await GET(new Request(`http://localhost/api/admin/vendors/${VENDOR_ID}/documents`), {
      params: Promise.resolve({ id: VENDOR_ID }),
    });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store, private');
    expect(createSignedUrl).toHaveBeenCalledWith(`${VENDOR_ID}/ssm.pdf`, 300);
    expect(payload.data).toEqual([
      expect.objectContaining({
        id: 'doc-1',
        document_type: 'ssm_certificate',
        original_name: 'ssm.pdf',
        url: 'https://storage.example/signed/ssm.pdf?token=abc',
      }),
    ]);
  });

  it('refuses to sign storage paths outside the target vendor prefix or containing traversal segments', async () => {
    const createSignedUrl = vi.fn();
    mocks.createServiceClient.mockReturnValue({
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({
          data: [
            {
              id: 'doc-bad-1',
              document_type: 'ssm_certificate',
              original_name: 'other.pdf',
              mime_type: 'application/pdf',
              file_size: 1024,
              status: 'pending',
              review_note: null,
              created_at: '2026-12-11T08:00:00.000Z',
              storage_path: '22222222-2222-4222-8222-222222222222/other.pdf',
            },
            {
              id: 'doc-bad-2',
              document_type: 'ssm_certificate',
              original_name: 'escape.pdf',
              mime_type: 'application/pdf',
              file_size: 1024,
              status: 'pending',
              review_note: null,
              created_at: '2026-12-11T08:00:00.000Z',
              storage_path: `${VENDOR_ID}/../secret.pdf`,
            },
          ],
          error: null,
        }),
      })),
      storage: {
        from: vi.fn(() => ({ createSignedUrl })),
      },
    });

    const response = await GET(new Request(`http://localhost/api/admin/vendors/${VENDOR_ID}/documents`), {
      params: Promise.resolve({ id: VENDOR_ID }),
    });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(payload.data.every((item: { url: string | null }) => item.url === null)).toBe(true);
  });
});
