import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn(), createSignedUrl: vi.fn() }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor }));
vi.mock('@/lib/audit', () => ({ AuditPersistenceError: class extends Error {}, requireAuditAndNotify: vi.fn() }));

import { GET } from '../route';

let eq: ReturnType<typeof vi.fn>;
function list(result: { data: unknown; error: { message: string } | null }) {
  eq = vi.fn(() => ({ order: async () => result }));
  mocks.authorizeVendor.mockResolvedValue({ ok: true, access: {
    authDb: { from: () => ({ select: () => ({ eq }) }) },
    serviceDb: { storage: { from: () => ({ createSignedUrl: mocks.createSignedUrl }) } },
  } });
  return GET(new Request('http://localhost'), { params: Promise.resolve({ vendorId: 'vendor-1' }) });
}

describe('GET vendor onboarding documents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://files.example/signed' } });
  });

  it('lists the vendor\'s documents with the user\'s own client and signs them on the server', async () => {
    const response = await list({ data: [{ id: 'document-1', storage_path: 'vendor-1/ssm.pdf' }], error: null });
    expect((await response.json()).data).toEqual([{ id: 'document-1', url: 'https://files.example/signed' }]);
    expect(eq).toHaveBeenCalledWith('vendor_id', 'vendor-1');
    expect(mocks.createSignedUrl).toHaveBeenCalledWith('vendor-1/ssm.pdf', 300);
  });

  it('returns an empty list when nothing was uploaded, and an error when the read fails', async () => {
    expect((await (await list({ data: [], error: null })).json()).data).toEqual([]);
    expect((await list({ data: null, error: { message: 'unavailable' } })).status).toBe(500);
  });
});
