import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  vendorUpdate: vi.fn(),
  vendorUpdateEq: vi.fn(),
  onboardingUpsert: vi.fn(),
  roleUpsert: vi.fn(),
  auditAndNotify: vi.fn(),
  sendNotification: vi.fn(),
  emitVendorNotification: vi.fn(),
  createServiceClient: vi.fn(),
  requireStaffPermission: vi.fn(),
}));

function db() {
  return { auth: { getUser: mocks.getUser }, from: mocks.from, rpc: mocks.rpc };
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => db()),
}));
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: mocks.requireStaffPermission }));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}));
vi.mock('@/lib/audit', () => ({
  auditAndNotify: mocks.auditAndNotify,
  sendNotification: mocks.sendNotification,
}));
vi.mock('@/lib/vendor-notifications/emit', () => ({
  emitVendorNotification: mocks.emitVendorNotification,
}));

import { POST } from '../route';

const VENDOR_ID = '11111111-1111-4111-8111-111111111111';
const RECOMMENDATION_ID = '22222222-2222-4222-8222-222222222222';
const CONVERSION_ID = '33333333-3333-4333-8333-333333333333';

function request(action = 'approve', extra: Record<string, unknown> = {}) {
  return new Request(`http://localhost/api/admin/vendors/${VENDOR_ID}/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, ...extra }),
  });
}

const context = { params: Promise.resolve({ id: VENDOR_ID }) };

describe('POST /api/admin/vendors/:id/approve', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'admin-1' } }, error: null });
    mocks.requireStaffPermission.mockResolvedValue({ db: db(), user: { id: 'admin-1' }, response: null });
    mocks.vendorUpdateEq.mockResolvedValue({ error: null });
    mocks.vendorUpdate.mockReturnValue({ eq: mocks.vendorUpdateEq });
    mocks.onboardingUpsert.mockResolvedValue({ error: null });
    mocks.roleUpsert.mockResolvedValue({ error: null });
    mocks.auditAndNotify.mockResolvedValue(undefined);
    mocks.sendNotification.mockResolvedValue('notification-1');
    mocks.emitVendorNotification.mockResolvedValue(undefined);
    mocks.createServiceClient.mockReturnValue({ from: vi.fn() });
    mocks.rpc.mockResolvedValue({
      data: {
        vendor_id: VENDOR_ID,
        status: 'approved',
        converted: true,
        recommendation_id: RECOMMENDATION_ID,
        conversion_id: CONVERSION_ID,
      },
      error: null,
    });

    mocks.from.mockImplementation((table: string) => {
      if (table === 'user_roles') {
        return {
          select: () => ({
            eq: vi.fn().mockResolvedValue({
              data: [{ roles: { name: 'super_admin' } }],
              error: null,
            }),
          }),
          upsert: mocks.roleUpsert,
        };
      }
      if (table === 'vendors') {
        return {
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({
                data: {
                  id: VENDOR_ID,
                  owner_id: 'owner-1',
                  name: 'Rasa Malaysia Kitchen',
                  status: 'pending',
                },
                error: null,
              }),
            }),
          }),
          update: mocks.vendorUpdate,
        };
      }
      if (table === 'vendor_onboarding_profiles') {
        return { upsert: mocks.onboardingUpsert };
      }
      if (table === 'roles') {
        return {
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({ data: { id: 4 }, error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });
  });

  it('requires admin.vendor.manage before parsing or creating service clients', async () => {
    mocks.requireStaffPermission.mockResolvedValue({
      db: db(),
      user: { id: 'admin-1' },
      response: Response.json({ data: null, error: { code: 'FORBIDDEN' } }, { status: 403 }),
    });

    const response = await POST(new Request(`http://localhost/api/admin/vendors/${VENDOR_ID}/approve`, {
      method: 'POST',
      body: '{invalid-json',
    }), context);

    expect(response.status).toBe(403);
    expect(mocks.requireStaffPermission).toHaveBeenCalledWith('admin.vendor.manage');
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it('uses one atomic RPC instead of separate approve writes', async () => {
    const response = await POST(request(), context);

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('staff_review_vendor', {
      p_vendor_id: VENDOR_ID,
      p_action: 'approve',
      p_reason: null,
      p_override_missing_documents: false,
      p_reason_category: null,
    });
    expect(mocks.vendorUpdate).not.toHaveBeenCalled();
    expect(mocks.onboardingUpsert).not.toHaveBeenCalled();
    expect(mocks.roleUpsert).not.toHaveBeenCalled();
  });

  it('does not audit or notify when atomic approval fails', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'admin_required' } });

    const response = await POST(request(), context);

    expect(response.status).toBe(403);
    expect(mocks.auditAndNotify).not.toHaveBeenCalled();
    expect(mocks.sendNotification).not.toHaveBeenCalled();
    expect(mocks.emitVendorNotification).not.toHaveBeenCalled();
  });

  it('returns conversion identifiers and sends the owner notification without a duplicate route audit', async () => {
    const response = await POST(request(), context);

    await expect(response.json()).resolves.toMatchObject({
      data: {
        id: VENDOR_ID,
        status: 'approved',
        converted: true,
        recommendationId: RECOMMENDATION_ID,
        conversionId: CONVERSION_ID,
      },
    });
    expect(mocks.auditAndNotify).not.toHaveBeenCalled();
    expect(mocks.sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'owner-1',
      type: 'vendor_approved',
      link: '/vendor/dashboard',
    }));
    expect(mocks.emitVendorNotification).toHaveBeenCalledWith(expect.objectContaining({
      vendorId: VENDOR_ID,
      type: 'vendor_approved',
      metadata: { vendorName: 'Rasa Malaysia Kitchen', status: 'approved' },
    }));
  });

  it('allows an admin role to reach the claimed-vendor approval RPC', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'user_roles') {
        return {
          select: () => ({
            eq: vi.fn().mockResolvedValue({ data: [{ roles: { name: 'admin' } }], error: null }),
          }),
        };
      }
      if (table === 'vendors') {
        return {
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: VENDOR_ID, owner_id: 'owner-1', name: 'Rasa Malaysia Kitchen', status: 'pending' },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await POST(request(), context);

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('staff_review_vendor', {
      p_vendor_id: VENDOR_ID,
      p_action: 'approve',
      p_reason: null,
      p_override_missing_documents: false,
      p_reason_category: null,
    });
  });

  it('blocks approving a shop vendor with no supporting documents and no recommendation claim', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'vendors') {
        return {
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: VENDOR_ID, owner_id: 'owner-1', name: 'Shop Vendor', status: 'pending', kind: 'shop' },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    mocks.createServiceClient.mockReturnValue({
      from: vi.fn(() => ({
        select: () => ({
          eq: vi.fn().mockResolvedValue({
            count: 0,
            error: null,
          }),
        }),
      })),
    });

    const response = await POST(request(), context);
    const payload = await response.json();

    expect(response.status).toBe(422);
    expect(payload.error.code).toBe('BUSINESS_DOCUMENT_REQUIRED');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('approves a shop vendor with supporting documents and returns approvedOutletId', async () => {
    const approvedOutletId = '44444444-4444-4444-8444-444444444444';
    mocks.from.mockImplementation((table: string) => {
      if (table === 'vendors') {
        return {
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: VENDOR_ID, owner_id: 'owner-1', name: 'Shop Vendor', status: 'pending', kind: 'shop' },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    mocks.createServiceClient.mockReturnValue({
      from: vi.fn((table: string) => ({
        select: () => ({
          eq: vi.fn().mockResolvedValue({
            count: table === 'vendor_documents' ? 1 : 0,
            error: null,
          }),
        }),
      })),
    });
    mocks.rpc.mockResolvedValueOnce({
      data: {
        vendor_id: VENDOR_ID,
        status: 'approved',
        converted: false,
        recommendation_id: null,
        conversion_id: null,
        approved_outlet_id: approvedOutletId,
      },
      error: null,
    });

    const response = await POST(request(), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: {
        id: VENDOR_ID,
        status: 'approved',
        approvedOutletId,
      },
    });
  });

  it('allows approving a claimed-recommendation shop vendor without separate uploaded documents', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'vendors') {
        return {
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: VENDOR_ID, owner_id: 'owner-1', name: 'Claimed Vendor', status: 'pending', kind: 'shop' },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    mocks.createServiceClient.mockReturnValue({
      from: vi.fn((table: string) => ({
        select: () => ({
          eq: vi.fn().mockResolvedValue({
            count: table === 'vendor_recommendation_claims' ? 1 : 0,
            error: null,
          }),
        }),
      })),
    });

    const response = await POST(request(), context);
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed vendor IDs with 400 before querying the database', async () => {
    const response = await POST(request(), { params: Promise.resolve({ id: 'not-a-uuid' }) });

    expect(response.status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('sends event-specific notification link and copy when approving an event vendor', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'vendors') {
        return {
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: VENDOR_ID, owner_id: 'owner-1', name: 'Night Market Co', status: 'pending', kind: 'event' },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await POST(request(), context);

    expect(response.status).toBe(200);
    expect(mocks.sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'owner-1',
      type: 'vendor_approved',
      link: '/vendor/events',
      body: 'You can now join events and manage your stall reservations.',
    }));
  });

  it('rejects overrideMissingDocuments without a reason before calling the RPC', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'vendors') {
        return {
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: VENDOR_ID, owner_id: 'owner-1', name: 'Shop Vendor', status: 'pending', kind: 'shop' },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    mocks.createServiceClient.mockReturnValue({
      from: vi.fn(() => ({
        select: () => ({
          eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
        }),
      })),
    });

    const response = await POST(request('approve', { overrideMissingDocuments: true, reason: 'ok' }), context);
    const payload = await response.json();

    expect(response.status).toBe(422);
    expect(payload.error.code).toBe('VALIDATION_FAILED');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('passes override flag and reason to staff_review_vendor when authorized with a reason', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'vendors') {
        return {
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: VENDOR_ID, owner_id: 'owner-1', name: 'Shop Vendor', status: 'pending', kind: 'shop' },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    mocks.createServiceClient.mockReturnValue({
      from: vi.fn(() => ({
        select: () => ({
          eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
        }),
      })),
    });

    const response = await POST(request('approve', {
      overrideMissingDocuments: true,
      reason: 'Verified physical SSM certificate during site visit',
    }), context);

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('staff_review_vendor', {
      p_vendor_id: VENDOR_ID,
      p_action: 'approve',
      p_reason: 'Verified physical SSM certificate during site visit',
      p_override_missing_documents: true,
      p_reason_category: null,
    });
  });

  it('maps DB-enforced business_document_required errors to 422 BUSINESS_DOCUMENT_REQUIRED', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'business_document_required' } });

    const response = await POST(request('approve'), context);
    const payload = await response.json();

    expect(response.status).toBe(422);
    expect(payload.error.code).toBe('BUSINESS_DOCUMENT_REQUIRED');
  });

  it('answers 403 SELF_DEALING without notifying when the reviewer is connected to the vendor', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'self_dealing' } });

    const response = await POST(request('approve'), context);

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'SELF_DEALING', message: 'You cannot review a vendor you own, manage or recommended.' },
    });
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });

  it('gives every review result its own notification key so a second rejection is not dropped', async () => {
    mocks.rpc.mockResolvedValue({ data: { vendor_id: VENDOR_ID, status: 'rejected' }, error: null });
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(1_000);
    await POST(request('reject', { reason: 'The licence has expired.', reasonCategory: 'inaccurate_information' }), context);
    now.mockReturnValue(2_000);
    await POST(request('reject', { reason: 'The licence is still expired.', reasonCategory: 'inaccurate_information' }), context);
    now.mockRestore();

    const keys = mocks.emitVendorNotification.mock.calls.map(([input]) => input.eventKey);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it('emails the owner when the reviewer asks for more information', async () => {
    mocks.rpc.mockResolvedValue({ data: { vendor_id: VENDOR_ID, status: 'pending' }, error: null });

    const response = await POST(request('request_information', { reason: 'Please upload the premise licence.', reasonCategory: 'incomplete_information' }), context);

    expect(response.status).toBe(200);
    expect(mocks.emitVendorNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: 'vendor_information_requested',
      body: 'Please upload the premise licence.',
      link: '/customer/profile/register-vendor',
      email: true,
      metadata: { vendorName: 'Rasa Malaysia Kitchen', status: 'needs_information' },
    }));
  });

  function shop(status: string) {
    const readTables = mocks.from.getMockImplementation()!;
    mocks.from.mockImplementation((table: string) => (table === 'vendors'
      ? { select: () => ({ eq: () => ({ single: async () => ({ data: { id: VENDOR_ID, owner_id: 'owner-1', name: 'Mei Bakery', status, kind: 'shop' }, error: null }) }) }) }
      : readTables(table)));
  }

  it('asks an approved shop for documents, with the date, and opens its portal profile', async () => {
    shop('approved');
    mocks.rpc.mockResolvedValue({ data: { vendor_id: VENDOR_ID, status: 'approved', onboarding_status: 'needs_information', information_due_at: '2027-01-08T02:00:00Z' }, error: null });

    const response = await POST(request('request_information', { reason: 'Your SSM certificate expired.', reasonCategory: 'incomplete_information' }), context);

    expect(response.status).toBe(200);
    expect(mocks.sendNotification).not.toHaveBeenCalled();
    expect(mocks.emitVendorNotification).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      eventKey: `vendor:information-requested:${VENDOR_ID}:${Date.parse('2027-01-08T02:00:00Z')}`,
      body: 'Your SSM certificate expired. Send it by 8 Jan 2027. Your shop stays open until then.',
      link: '/vendor/profile',
      metadata: { vendorName: 'Mei Bakery', status: 'documents_needed' },
    }));
  });

  it('says so when the shop could not be told, because the seven days are running', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    shop('approved');
    mocks.rpc.mockResolvedValue({ data: { vendor_id: VENDOR_ID, status: 'approved', information_due_at: '2027-01-08T02:00:00Z' }, error: null });
    mocks.emitVendorNotification.mockRejectedValue(new Error('mail down'));

    expect((await POST(request('request_information', { reason: 'Your SSM certificate expired.', reasonCategory: 'incomplete_information' }), context)).status).toBe(503);
    consoleError.mockRestore();
  });

  it('accepts the documents of an approved shop without a reason', async () => {
    shop('approved');
    mocks.rpc.mockResolvedValue({ data: { vendor_id: VENDOR_ID, status: 'approved', onboarding_status: 'approved' }, error: null });

    expect((await POST(request('accept_information'), context)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('staff_review_vendor', expect.objectContaining({ p_action: 'accept_information', p_reason: null }));
  });

  it.each([['approve', 'approved'], ['reject', 'approved'], ['request_information', 'suspended'], ['accept_information', 'suspended']])('refuses to %s a shop that is %s', async (action, status) => {
    shop(status);
    const response = await POST(request(action, { reason: 'Your SSM certificate expired.', reasonCategory: 'incomplete_information' }), context);
    expect(response.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('answers 422 for an event vendor, which has no page to send documents from', async () => {
    shop('approved');
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'vendor_information_not_supported' } });
    expect((await POST(request('request_information', { reason: 'Your SSM certificate expired.', reasonCategory: 'incomplete_information' }), context)).status).toBe(422);
  });
});
