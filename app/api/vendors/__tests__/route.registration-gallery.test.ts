import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));

import { POST } from '../route';

const pngBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

function galleryForm(count: number, vendorKind?: string, includeRequiredShopFields = true) {
  const form = new FormData();
  form.set('name', 'Gallery Test Vendor');
  if (vendorKind) form.set('vendorKind', vendorKind);
  if (vendorKind !== 'event' && includeRequiredShopFields) {
    form.append('businessTypes', 'restaurant');
    form.append('businessTypes', 'adventure');
    form.set('legalBusinessName', 'Gallery Test Vendor Sdn Bhd');
    form.set('registrationNumber', '202401012345');
    form.set('contactName', 'Amina Rahman');
    form.set('contactEmail', 'owner@example.com');
    form.set('contactPhone', '+60177143951');
    form.set('businessAddress', '12 Jalan Tun Razak, 50400 Kuala Lumpur');
  }
  for (let index = 0; index < count; index += 1) {
    form.append('galleryFiles', new Blob([pngBytes], { type: 'image/png' }), `gallery-${index + 1}.png`);
  }
  return new Request('http://localhost/api/vendors', { method: 'POST', body: form });
}

describe('POST /api/vendors registration gallery', () => {
  let rpc: ReturnType<typeof vi.fn>;
  let upload: ReturnType<typeof vi.fn>;
  let remove: ReturnType<typeof vi.fn>;
  let rpcArgs: Record<string, unknown> | undefined;
  let phoneVerifiedAt: string | null;
  let ownedVendors: Array<{ id: string }>;

  beforeEach(() => {
    vi.clearAllMocks();
    rpcArgs = undefined;
    ownedVendors = [];
    phoneVerifiedAt = '2026-11-01T00:00:00.000Z';
    rpc = vi.fn().mockImplementation((_name: string, args: Record<string, unknown>) => {
      rpcArgs = args;
      return Promise.resolve({ data: { vendor_id: 'vendor-1', slug: 'gallery-test-vendor' }, error: null });
    });
    upload = vi.fn().mockResolvedValue({ error: null });
    remove = vi.fn().mockResolvedValue({ error: null });
    const bucket = {
      upload,
      remove,
      getPublicUrl: vi.fn((path: string) => ({ data: { publicUrl: `https://storage.example/vendor-products/${path}` } })),
    };
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1', email: 'owner@example.com' } } }) },
      rpc,
      from: vi.fn((table: string) => {
        const result = table === 'users'
          ? { data: { phone_verified_at: phoneVerifiedAt }, error: null }
          : { data: { id: 'vendor-1', name: 'Gallery Test Vendor', business_type: 'restaurant', business_types: ['restaurant', 'adventure'] }, error: null };
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: ownedVendors, error: null }),
          single: vi.fn().mockResolvedValue(result),
          maybeSingle: vi.fn().mockResolvedValue(result),
        };
      }),
    });
    mocks.createServiceClient.mockReturnValue({ storage: { from: vi.fn(() => bucket) } });
  });

  it('uses the event-only registration RPC for an event vendor application', async () => {
    const response = await POST(galleryForm(3, 'event'));

    expect(response.status).toBe(201);
    expect(rpc).toHaveBeenCalledWith('register_event_vendor_application', expect.objectContaining({
      p_name: 'Gallery Test Vendor',
      p_gallery: expect.any(Array),
    }));
    expect(rpc).not.toHaveBeenCalledWith('register_vendor_with_outlet', expect.any(Object));
  });

  it('requires a verified account phone before uploading event application images', async () => {
    phoneVerifiedAt = null;

    const response = await POST(galleryForm(3, 'event'));
    const payload = await response.json();

    expect(response.status).toBe(403);
    expect(payload.error.code).toBe('PHONE_VERIFICATION_REQUIRED');
    expect(upload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects incomplete shop vendor registrations before uploading any files', async () => {
    const response = await POST(galleryForm(3, undefined, false));
    const payload = await response.json();

    expect(response.status).toBe(422);
    expect(payload.error.code).toBe('VALIDATION_FAILED');
    expect(upload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('uploads exactly three photos and passes multi-select business types into the atomic registration RPC', async () => {
    const response = await POST(galleryForm(3));
    const payload = await response.json();

    expect(response.status).toBe(201);
    expect(upload).toHaveBeenCalledTimes(3);
    expect(rpc).toHaveBeenCalledWith('register_vendor_with_outlet', expect.objectContaining({
      p_business_type: 'restaurant',
      p_business_types: ['restaurant', 'adventure'],
    }));
    expect(rpcArgs?.p_gallery).toHaveLength(3);
    expect(rpcArgs?.p_gallery).toEqual(expect.arrayContaining([
      expect.stringMatching(/^https:\/\/storage\.example\/vendor-products\/user-1\/registrations\//),
    ]));
    expect(payload.data.id).toBe('vendor-1');
  });

  it('rejects a partial gallery before uploading any files', async () => {
    const response = await POST(galleryForm(2));
    const payload = await response.json();

    expect(response.status).toBe(422);
    expect(payload.error.code).toBe('INVALID_GALLERY_COUNT');
    expect(upload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses a second application from an account that owns a vendor, before any photo is uploaded', async () => {
    ownedVendors = [{ id: 'rejected-vendor' }];

    const response = await POST(galleryForm(3));

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('DUPLICATE');
    expect(upload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('cleans the uploaded gallery objects when atomic registration fails', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '23505', status: 409, message: 'vendor_exists' } });

    const response = await POST(galleryForm(3));
    expect(response.status).toBe(409);
    expect(remove).toHaveBeenCalledWith(expect.arrayContaining([
      expect.stringMatching(/^user-1\/registrations\//),
    ]));
  });

  it('preserves uploaded files when the registration RPC response is lost', async () => {
    rpc.mockRejectedValueOnce(new Error('connection lost after commit'));

    const response = await POST(galleryForm(3));
    const payload = await response.json();

    expect(response.status).toBe(503);
    expect(payload.error.code).toBe('REGISTRATION_STATUS_UNCONFIRMED');
    expect(remove).not.toHaveBeenCalled();
  });

  it('returns the committed RPC vendor ID even when the follow-up vendor read returns null', async () => {
    mocks.createClient.mockResolvedValueOnce({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1', email: 'owner@example.com' } } }) },
      rpc,
      from: vi.fn((table: string) => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: ownedVendors, error: null }),
        single: vi.fn().mockResolvedValue(table === 'users'
          ? { data: { phone_verified_at: phoneVerifiedAt }, error: null }
          : { data: null, error: { message: 'transient read failure' } }),
        maybeSingle: vi.fn().mockResolvedValue(table === 'users'
          ? { data: { phone_verified_at: phoneVerifiedAt }, error: null }
          : { data: null, error: { message: 'transient read failure' } }),
      })),
    });

    const response = await POST(galleryForm(3));
    const payload = await response.json();

    expect(response.status).toBe(201);
    expect(payload.data).toMatchObject({
      id: 'vendor-1',
      slug: 'gallery-test-vendor',
      name: 'Gallery Test Vendor',
      business_type: 'restaurant',
      business_types: ['restaurant', 'adventure'],
    });
  });
});
