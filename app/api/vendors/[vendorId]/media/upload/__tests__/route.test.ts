import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn(), reserve: vi.fn(), markStored: vi.fn() }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor }));
vi.mock('@/lib/vendor/media-objects', () => ({
  reserveVendorMediaObject: mocks.reserve,
  markVendorMediaObjectStored: mocks.markStored,
  MEDIA_RESERVE_FAILED: { code: 'UPLOAD_UNAVAILABLE', message: 'Uploads are temporarily unavailable. Please try again.', status: 503 },
}));

import { POST } from '../route';

const vendorId = '11111111-1111-4111-8111-111111111111';
const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const pdfBytes = new TextEncoder().encode('%PDF-1.7\n%test');

function request(file: File, kind?: string, productId?: string) {
  const form = new FormData();
  form.append('file', file);
  if (kind) form.append('kind', kind);
  if (productId) form.append('productId', productId);
  return new Request('http://localhost/api/vendors/v/media/upload', { method: 'POST', body: form });
}
const params = () => ({ params: Promise.resolve({ vendorId }) });

describe('POST /api/vendors/[vendorId]/media/upload', () => {
  let upload: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    upload = vi.fn().mockResolvedValue({ error: null });
    mocks.reserve.mockResolvedValue({ ok: true, objectId: 'media-object-1' });
    mocks.markStored.mockResolvedValue(undefined);
    const bucket = { upload, getPublicUrl: vi.fn((path: string) => ({ data: { publicUrl: `https://storage.example/vendor-products/${path}` } })) };
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'user-1', vendorId, outletIds: [], serviceDb: { storage: { from: vi.fn(() => bucket) } } },
    });
  });

  it('registers a public image before writing it and marks it stored after', async () => {
    const response = await POST(request(new File([pngBytes], 'cover.png', { type: 'image/png' })), params());
    expect(response.status).toBe(200);
    const path = upload.mock.calls[0][0];
    expect(path).toMatch(new RegExp(`^${vendorId}/draft-user-1/`));
    expect(mocks.reserve).toHaveBeenCalledWith(expect.anything(), { bucket: 'vendor-products', path, vendorId, userId: 'user-1', purpose: 'product_media' });
    expect(mocks.reserve.mock.invocationCallOrder[0]).toBeLessThan(upload.mock.invocationCallOrder[0]);
    expect(mocks.markStored).toHaveBeenCalledWith(expect.anything(), 'media-object-1');
  });

  it('uploads nothing when the image cannot be registered', async () => {
    mocks.reserve.mockResolvedValue({ ok: false });
    const response = await POST(request(new File([pngBytes], 'cover.png', { type: 'image/png' })), params());
    expect(response.status).toBe(503);
    expect(upload).not.toHaveBeenCalled();
  });

  it('does not mark a failed upload as stored', async () => {
    upload.mockResolvedValue({ error: { message: 'storage unavailable' } });
    const response = await POST(request(new File([pngBytes], 'cover.png', { type: 'image/png' })), params());
    expect(response.status).toBe(500);
    expect(mocks.markStored).not.toHaveBeenCalled();
  });

  it('leaves private digital downloads out of the public media registry', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    await POST(request(new File([pdfBytes], 'guide.pdf', { type: 'application/pdf' }), 'digital'), params());
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(upload).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });

  describe('for a saved listing', () => {
    const productId = '22222222-2222-4222-8222-222222222222';
    let filters: Record<string, unknown>;

    function signInAs(isOwner: boolean, product: { outlet_id: string | null; outlet_offers: { outlet_id: string; status: string }[] } | null) {
      filters = {};
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn((key: string, value: unknown) => { filters[key] = value; return query; }),
        // The old check: a shared listing has no outlet_id, so the database finds nothing.
        in: vi.fn(() => ({ maybeSingle: async () => ({ data: product?.outlet_id === 'outlet-1' ? product : null, error: null }) })),
        or: vi.fn(() => query),
        maybeSingle: vi.fn(async () => ({ data: product && { id: productId, ...product }, error: null })),
      };
      const bucket = { upload, getPublicUrl: () => ({ data: { publicUrl: 'https://storage.example/photo.png' } }) };
      mocks.authorizeVendor.mockResolvedValue({
        ok: true,
        access: { userId: 'user-1', vendorId, isOwner, outletIds: ['outlet-1'], serviceDb: { from: () => query, storage: { from: () => bucket } } },
      });
    }
    const shared = (outletId: string) => ({ outlet_id: null, outlet_offers: [{ outlet_id: outletId, status: 'active' }] });
    const png = () => new File([pngBytes], 'cover.png', { type: 'image/png' });

    it.each([['owner', true], ['manager', false]])('lets the %s add a photo to a listing shared by several outlets', async (_label, isOwner) => {
      signInAs(isOwner, shared('outlet-1'));
      expect((await POST(request(png(), 'image', productId), params())).status).toBe(200);
      expect(upload).toHaveBeenCalledTimes(1);
      expect(filters).toEqual({ id: productId, vendor_id: vendorId });
    });

    it.each([
      ['another vendor', true, null],
      ['another vendor', false, null],
      ["none of the owner's outlets", true, shared('outlet-9')],
      ["none of the manager's outlets", false, shared('outlet-9')],
    ])('refuses a listing of %s (owner: %s) and stores nothing', async (_label, isOwner, product) => {
      signInAs(isOwner, product);
      expect((await POST(request(png(), 'image', productId), params())).status).toBe(403);
      expect(mocks.reserve).not.toHaveBeenCalled();
      expect(upload).not.toHaveBeenCalled();
    });

    it('refuses a digital file from the owner but not from the manager', async () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
      const pdf = () => new File([pdfBytes], 'guide.pdf', { type: 'application/pdf' });
      signInAs(true, shared('outlet-1'));
      const refused = await POST(request(pdf(), 'digital', productId), params());
      expect(refused.status).toBe(403);
      expect((await refused.json()).error.code).toBe('OWNER_CONTENT_ONLY');
      expect(upload).not.toHaveBeenCalled();

      signInAs(false, shared('outlet-1'));
      expect((await POST(request(pdf(), 'digital', productId), params())).status).toBe(200);
      vi.unstubAllEnvs();
    });
  });
});
