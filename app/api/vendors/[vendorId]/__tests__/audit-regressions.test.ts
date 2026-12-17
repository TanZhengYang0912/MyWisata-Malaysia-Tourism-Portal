import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorizeVendor: vi.fn(),
  authorizeVendorProductWrite: vi.fn(),
  getScopedProduct: vi.fn(),
  scopeVariantInventory: vi.fn((v: unknown) => v),
  auditAndNotify: vi.fn(),
  requireAuditAndNotify: vi.fn(),
  requireStaffPermission: vi.fn(),
  createServiceClient: vi.fn(),
}));

vi.mock('@/lib/vendor-authorization', () => ({
  authorizeVendor: mocks.authorizeVendor,
  authorizeVendorProductWrite: mocks.authorizeVendorProductWrite,
}));
vi.mock('@/lib/vendor/product-scope', () => ({
  getScopedProduct: mocks.getScopedProduct,
  scopeVariantInventory: mocks.scopeVariantInventory,
}));
vi.mock('@/lib/audit', () => ({
  AuditPersistenceError: class AuditPersistenceError extends Error {},
  auditAndNotify: mocks.auditAndNotify,
  requireAuditAndNotify: mocks.requireAuditAndNotify,
}));
vi.mock('@/lib/staff-permissions/server', () => ({
  requireStaffPermission: mocks.requireStaffPermission,
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}));

import { PATCH as patchVendorProfile } from '../route';
import { POST as postOnboardingDocument } from '../onboarding/documents/route';
import { PATCH as patchVariant } from '../products/[productId]/variants/[variantId]/route';
import { GET as getAdminDocuments } from '@/app/api/admin/vendors/[id]/documents/route';

const VENDOR_ID = '11111111-1111-4111-8111-111111111111';
const OUTLET_ID = '22222222-2222-4222-8222-222222222222';
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333';
const VARIANT_ID = '44444444-4444-4444-8444-444444444444';
const DOC_ID = '55555555-5555-4555-8555-555555555555';

const pngBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);

describe('Audit P1/P2 API regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auditAndNotify.mockResolvedValue(undefined);
    mocks.requireAuditAndNotify.mockResolvedValue({ audit_id: 'audit-1', notification_ids: [], notification_count: 0 });
  });

  it('returns 409 INVENTORY_CONFLICT when checkout reserves units before quick restock writes', async () => {
    const invUpdate = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    });
    const invSelect = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { quantity: 5, reserved: 3, updated_at: '2026-12-12T00:05:00.000Z' },
        error: null,
      }),
    });

    const serviceDb = {
      from: vi.fn((table: string) => {
        if (table === 'product_variants') {
          return {
            select: () => ({
              eq: vi.fn().mockReturnThis(),
              maybeSingle: vi.fn().mockResolvedValue({ data: { id: VARIANT_ID }, error: null }),
            }),
          };
        }
        if (table === 'inventory') {
          return { update: invUpdate, select: invSelect };
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    };

    mocks.authorizeVendorProductWrite.mockResolvedValue({
      ok: true,
      access: { serviceDb, outletIds: [OUTLET_ID] },
    });
    mocks.getScopedProduct.mockResolvedValue({
      data: { id: PRODUCT_ID, outlet_id: OUTLET_ID, requires_booking: false, review_status: 'approved' },
      outlet: { id: OUTLET_ID },
    });

    const response = await patchVariant(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/products/${PRODUCT_ID}/variants/${VARIANT_ID}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          quantity: 1,
          expectedReserved: 0,
          expectedUpdatedAt: '2026-12-12T00:00:00.000Z',
        }),
      }),
      { params: Promise.resolve({ vendorId: VENDOR_ID, productId: PRODUCT_ID, variantId: VARIANT_ID }) },
    );
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.error.code).toBe('INVENTORY_CONFLICT');
    expect(payload.error.details).toMatchObject({ currentQuantity: 5, currentReserved: 3 });
  });

  it('writes business_type and business_types together on secondary category edit and rejects stale saves with 409', async () => {
    let capturedUpdate: Record<string, unknown> | undefined;
    const beforeRow = {
      id: VENDOR_ID,
      name: 'Demo Cafe',
      slug: 'demo-cafe',
      kind: 'shop',
      description: 'Desc',
      business_type: 'restaurant',
      business_types: ['restaurant', 'adventure'],
      logo_url: null,
      cover_url: null,
      updated_at: '2026-12-12T00:00:00.000Z',
    };

    const serviceDb = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            single: vi.fn().mockResolvedValue({ data: beforeRow, error: null }),
          }),
        }),
        update: vi.fn((patch: Record<string, unknown>) => {
          capturedUpdate = patch;
          return {
            eq: vi.fn().mockReturnThis(),
            select: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { ...beforeRow, ...patch },
                error: null,
              }),
            }),
          };
        }),
      })),
    };
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { serviceDb, userId: 'owner-1' } });

    const okResponse = await patchVendorProfile(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          businessTypes: ['restaurant', 'wellness'],
          expectedUpdatedAt: '2026-12-12T00:00:00.000Z',
        }),
      }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(okResponse.status).toBe(200);
    expect(capturedUpdate).toMatchObject({
      business_type: 'restaurant',
      business_types: ['restaurant', 'wellness'],
    });

    const staleResponse = await patchVendorProfile(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          businessTypes: ['restaurant', 'retail'],
          expectedUpdatedAt: '2026-12-11T23:59:00.000Z',
        }),
      }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    const stalePayload = await staleResponse.json();
    expect(staleResponse.status).toBe(409);
    expect(stalePayload.error.code).toBe('PROFILE_CONFLICT');
  });

  it('deduplicates retried onboarding document uploads by uploadId and transitions rejected shop vendors back to pending', async () => {
    const storageUpload = vi.fn().mockResolvedValue({ error: null });
    const vendorUpdate = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnThis(),
      neq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: VENDOR_ID, status: 'pending' }, error: null }),
    });
    const onboardingUpdate = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
    });

    const existingDoc = {
      id: DOC_ID,
      document_type: 'business_registration',
      original_name: 'ssm.png',
      status: 'pending',
      created_at: '2026-12-12T00:00:00.000Z',
      client_upload_id: 'upload_retry_key_1234',
    };

    const serviceDb = {
      storage: { from: vi.fn(() => ({ upload: storageUpload, remove: vi.fn() })) },
      from: vi.fn((table: string) => {
        if (table === 'vendor_documents') {
          return {
            select: () => ({
              eq: vi.fn().mockReturnThis(),
              maybeSingle: vi.fn().mockResolvedValue({ data: existingDoc, error: null }),
            }),
          };
        }
        if (table === 'vendor_onboarding_profiles') {
          return { update: onboardingUpdate };
        }
        if (table === 'vendors') {
          return { update: vendorUpdate };
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    };
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { serviceDb, userId: 'owner-1' } });

    const form = new FormData();
    form.set('documentType', 'business_registration');
    form.set('uploadId', 'upload_retry_key_1234');
    form.set('file', new File([pngBytes], 'ssm.png', { type: 'image/png' }));

    const response = await postOnboardingDocument(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/onboarding/documents`, { method: 'POST', body: form }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(storageUpload).not.toHaveBeenCalled();
    expect(payload.data).toMatchObject({
      id: DOC_ID,
      deduplicated: true,
      vendorStatus: 'pending',
    });
    expect(vendorUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' }));
  });

  it('mints a fresh signed URL on demand when admin requests a single documentId', async () => {
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.example/fresh-signed-url' },
      error: null,
    });
    mocks.requireStaffPermission.mockResolvedValue({ response: null });
    mocks.createServiceClient.mockReturnValue({
      storage: { from: vi.fn(() => ({ createSignedUrl })) },
      from: vi.fn(() => {
        const chain = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          then: (resolve: (value: unknown) => void) => resolve({
            data: [{
              id: DOC_ID,
              document_type: 'business_registration',
              original_name: 'ssm.pdf',
              mime_type: 'application/pdf',
              file_size: 4096,
              status: 'pending',
              review_note: null,
              created_at: '2026-12-12T00:00:00.000Z',
              storage_path: `${VENDOR_ID}/ssm.pdf`,
            }],
            error: null,
          }),
        };
        return chain;
      }),
    });

    const response = await getAdminDocuments(
      new Request(`http://localhost/api/admin/vendors/${VENDOR_ID}/documents?documentId=${DOC_ID}`),
      { params: Promise.resolve({ id: VENDOR_ID }) },
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(createSignedUrl).toHaveBeenCalledWith(`${VENDOR_ID}/ssm.pdf`, 300);
    expect(payload.data).toMatchObject({
      id: DOC_ID,
      url: 'https://storage.example/fresh-signed-url',
    });
    expect(typeof payload.data.expires_at).toBe('string');
  });
});
