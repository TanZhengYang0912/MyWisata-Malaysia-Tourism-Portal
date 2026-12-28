import { beforeEach, describe, expect, it, vi } from 'vitest';

const { authorizeVendor, from, auditAndNotify } = vi.hoisted(() => ({
  authorizeVendor: vi.fn(), from: vi.fn(), auditAndNotify: vi.fn(),
}));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor }));
vi.mock('@/lib/audit', () => ({
  AuditPersistenceError: class AuditPersistenceError extends Error {},
  auditAndNotify,
  requireAuditAndNotify: auditAndNotify,
}));

const notices = vi.hoisted(() => ({ submitted: vi.fn(), decided: vi.fn() }));
vi.mock('@/lib/vendor-notifications/voucher-review', () => ({ notifyOwnerOfPendingVouchers: notices.submitted, notifyManagerOfVoucherDecision: notices.decided }));

import { POST } from '../route';
import { PATCH } from '../[voucherId]/route';
import { PATCH as reviewVoucher } from '../[voucherId]/review/route';

const vendorId = 'd7a1f5fb-716a-4b4c-bd0d-288b51d88d63';
const outletId = 'c64a457a-d4a7-4432-91b8-c9786683283e';
const voucherId = 'b162faca-1400-4fe2-aab8-441934862b02';
const version = '2026-12-11T10:00:00Z';

function query(data?: unknown) {
  return {
    eq: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data, error: null }),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
    insert: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(),
  };
}

const rpc = vi.fn();

function access(isOutletManager: boolean, outletIds = [outletId]) {
  authorizeVendor.mockResolvedValue({
    ok: true,
    access: { userId: isOutletManager ? 'manager' : 'owner', isOutletManager, outletIds, serviceDb: { from, rpc } },
  });
}

function request(method: string, data: unknown) {
  return new Request('http://localhost', { method, body: JSON.stringify(data) });
}

const voucherSnapshot = {
  id: voucherId, code: 'FOOD10', name: 'Meal discount', voucher_type: 'percent', discount_value: 10,
  min_spend: 0, is_claimable: true, redemption_mode: 'online', outlet_id: outletId, product_id: null,
  review_status: 'approved', vendor_review_status: 'approved', is_active: true, updated_at: version,
};

describe('regular voucher moderation through vendor routes', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    notices.submitted.mockResolvedValue(undefined);
    notices.decided.mockResolvedValue(undefined);
  });

  it.each([false, true])('sets initial moderation for isOutletManager=%s', async (isOutletManager) => {
    access(isOutletManager);
    const insert = query({ id: voucherId, outlet_id: outletId, vendor_review_status: isOutletManager ? 'pending' : 'approved' });
    from.mockReturnValueOnce(query({ owner_id: 'owner', status: 'approved' }))
      .mockReturnValueOnce(query({ id: outletId })).mockReturnValueOnce(insert);
    const response = await POST(request('POST', {
      code: 'FOOD10', name: 'Meal discount', voucherType: 'percent', discountValue: 10, outletId,
    }), { params: Promise.resolve({ vendorId }) });
    expect(response.status).toBe(201);
    expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({
      is_active: !isOutletManager, review_status: 'approved', vendor_review_status: isOutletManager ? 'pending' : 'approved',
    }));
    expect(notices.submitted).toHaveBeenCalledTimes(isOutletManager ? 1 : 0);
  });

  it('skips scope lookups and writes for an unchanged edit', async () => {
    access(true);
    const read = query(voucherSnapshot);
    from.mockReturnValueOnce(read);
    const response = await PATCH(request('PATCH', { name: 'Meal discount', discountValue: 10 }), { params: Promise.resolve({ vendorId, voucherId }) });
    expect(response.status).toBe(200);
    expect(from).toHaveBeenCalledTimes(1);
    expect(read.update).not.toHaveBeenCalled();
  });

  it('keeps invalid merged terms and manager activation out of the live catalogue', async () => {
    access(false);
    from.mockReturnValueOnce(query(voucherSnapshot)).mockReturnValueOnce(query({ id: outletId }));
    const response = await PATCH(request('PATCH', { discountValue: 110 }), { params: Promise.resolve({ vendorId, voucherId }) });
    expect(response.status).toBe(422);
    expect(from).toHaveBeenCalledTimes(2);

    access(true);
    from.mockReturnValueOnce(query(voucherSnapshot));
    const activation = await PATCH(request('PATCH', { isActive: true }), { params: Promise.resolve({ vendorId, voucherId }) });
    expect(activation.status).toBe(403);
  });

  it('returns an Admin-restricted voucher to review on owner edit', async () => {
    access(false);
    const update = query({ id: voucherId });
    from.mockReturnValueOnce(query({ ...voucherSnapshot, review_status: 'rejected', reviewed_by: 'admin', is_active: false }))
      .mockReturnValueOnce(query({ id: outletId })).mockReturnValueOnce(update);
    const response = await PATCH(request('PATCH', { name: 'Updated terms' }), { params: Promise.resolve({ vendorId, voucherId }) });
    expect(response.status).toBe(200);
    expect(update.update).toHaveBeenCalledWith(expect.objectContaining({ review_status: 'pending_review', is_active: false }));
    expect(update.eq).toHaveBeenCalledWith('updated_at', version);
  });

  it('lets the Vendor Owner publish the reviewed version of a manager voucher', async () => {
    access(false);
    from.mockReturnValueOnce(query({ owner_id: 'owner' }))
      .mockReturnValueOnce(query({ ...voucherSnapshot, vendor_review_status: 'pending', is_active: false }));
    rpc.mockResolvedValue({ data: { id: voucherId, is_active: true }, error: null });
    const response = await reviewVoucher(request('PATCH', { action: 'approve', version }), { params: Promise.resolve({ vendorId, voucherId }) });
    expect(response.status).toBe(200);
    expect(authorizeVendor).toHaveBeenCalledWith(vendorId, ['vendor_owner'], { requireApproved: true });
    expect(rpc).toHaveBeenCalledWith('review_vendor_voucher_atomic', {
      p_actor: 'owner', p_vendor: vendorId, p_voucher: voucherId, p_action: 'approve', p_version: version, p_note: null,
    });
    expect(auditAndNotify).not.toHaveBeenCalled();
    expect(notices.decided).toHaveBeenCalledWith(expect.anything(), vendorId, { id: voucherId, is_active: true });
  });

  it('keeps a saved voucher and a saved decision when the notice fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    notices.submitted.mockRejectedValue(new Error('down'));
    notices.decided.mockRejectedValue(new Error('down'));
    access(true);
    from.mockReturnValueOnce(query({ owner_id: 'owner', status: 'approved' })).mockReturnValueOnce(query({ id: outletId }))
      .mockReturnValueOnce(query({ id: voucherId, vendor_review_status: 'pending' }));
    const created = await POST(request('POST', { code: 'FOOD10', name: 'Meal discount', voucherType: 'percent', discountValue: 10, outletId }), { params: Promise.resolve({ vendorId }) });
    expect(created.status).toBe(201);
    access(false);
    from.mockReset();
    from.mockReturnValueOnce(query({ owner_id: 'owner' })).mockReturnValueOnce(query({ ...voucherSnapshot, vendor_review_status: 'pending' }));
    rpc.mockResolvedValue({ data: { id: voucherId }, error: null });
    const reviewed = await reviewVoucher(request('PATCH', { action: 'reject', version, note: 'Discount is too high.' }), { params: Promise.resolve({ vendorId, voucherId }) });
    expect(reviewed.status).toBe(200);
    logged.mockRestore();
  });

  it('asks for a reason before a voucher is rejected', async () => {
    access(false);
    const response = await reviewVoucher(request('PATCH', { action: 'reject', version, note: '  ' }), { params: Promise.resolve({ vendorId, voucherId }) });
    expect(response.status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('checks the version shown to the owner even if terms changed before PATCH', async () => {
    access(false);
    from.mockReturnValueOnce(query({ owner_id: 'owner' }))
      .mockReturnValueOnce(query({ ...voucherSnapshot, updated_at: '2026-12-12T00:00:00Z', vendor_review_status: 'pending' }));
    rpc.mockResolvedValue({ data: null, error: { message: 'voucher_review_conflict' } });
    const response = await reviewVoucher(request('PATCH', { action: 'approve', version }), { params: Promise.resolve({ vendorId, voucherId }) });
    expect(rpc).toHaveBeenCalledWith('review_vendor_voucher_atomic', expect.objectContaining({ p_version: version }));
    expect(response.status).toBe(409);
  });

  it.each([['voucher_review_conflict', 409], ['vendor_scope_changed', 403], ['audit_unavailable', 503]])(
    'does not report success after %s', async (message, status) => {
      access(false);
      from.mockReturnValueOnce(query({ owner_id: 'owner' }))
        .mockReturnValueOnce(query({ ...voucherSnapshot, vendor_review_status: 'pending' }));
      rpc.mockResolvedValue({ data: null, error: { message } });
      const response = await reviewVoucher(request('PATCH', { action: 'reject', version, note: 'Discount is too high.' }), { params: Promise.resolve({ vendorId, voucherId }) });
      expect(response.status).toBe(status);
      expect(rpc).toHaveBeenCalledOnce();
    },
  );

  it('rejects a cap below committed and reserved uses', async () => {
    access(false);
    from.mockReturnValueOnce(query({ ...voucherSnapshot, uses_count: 2, reserved_uses: 1 }));
    const response = await PATCH(request('PATCH', { maxUses: 2 }), { params: Promise.resolve({ vendorId, voucherId }) });
    expect(response.status).toBe(409);
    expect(from).toHaveBeenCalledOnce();
  });

  describe('a manager of several outlets', () => {
    const secondOutletId = 'e1b0f7a2-5c14-4a07-9d6e-0f4f5c1a2b3c';
    const create = (body: Record<string, unknown> = {}) => POST(request('POST', {
      code: 'FOOD10', name: 'Meal discount', voucherType: 'percent', discountValue: 10, ...body,
    }), { params: Promise.resolve({ vendorId }) });

    it('creates the voucher for the chosen assigned outlet', async () => {
      access(true, [outletId, secondOutletId]);
      const insert = query({ id: voucherId, outlet_id: secondOutletId, vendor_review_status: 'pending' });
      from.mockReturnValueOnce(query({ status: 'approved' })).mockReturnValueOnce(query({ id: secondOutletId })).mockReturnValueOnce(insert);
      expect((await create({ outletId: secondOutletId })).status).toBe(201);
      expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({ outlet_id: secondOutletId, vendor_review_status: 'pending' }));
    });

    it('asks for an outlet instead of picking one, and refuses one that is not assigned', async () => {
      access(true, [outletId, secondOutletId]);
      from.mockReturnValue(query({ status: 'approved' }));
      const missing = await create();
      expect(missing.status).toBe(422);
      expect((await missing.json()).error).toMatchObject({ code: 'OUTLET_REQUIRED', details: { fieldErrors: { outletId: expect.any(Array) } } });
      expect((await create({ outletId: '0b9d2f64-9a4e-4a5c-8c55-5b1f3f0f7a11' })).status).toBe(403);
      expect(from).toHaveBeenCalledTimes(2);
    });

    it('fills in the only outlet, and refuses a manager without one', async () => {
      access(true);
      const insert = query({ id: voucherId, vendor_review_status: 'pending' });
      from.mockReturnValueOnce(query({ status: 'approved' })).mockReturnValueOnce(query({ id: outletId })).mockReturnValueOnce(insert);
      expect((await create()).status).toBe(201);
      expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({ outlet_id: outletId }));
      access(true, []);
      from.mockReturnValueOnce(query({ status: 'approved' }));
      expect((await create()).status).toBe(403);
    });

    it('answers 403 when the outlet was taken away while the voucher was saved', async () => {
      access(true);
      const insert = query();
      insert.single.mockResolvedValue({ data: null, error: { message: 'voucher_outlet_not_assigned' } });
      from.mockReturnValueOnce(query({ status: 'approved' })).mockReturnValueOnce(query({ id: outletId })).mockReturnValueOnce(insert);
      expect((await create()).status).toBe(403);
      expect(notices.submitted).not.toHaveBeenCalled();
    });
  });

  describe('sending a draft to the owner again', () => {
    const send = () => PATCH(request('PATCH', { submitForReview: true }), { params: Promise.resolve({ vendorId, voucherId }) });
    const draft = { ...voucherSnapshot, vendor_review_status: 'draft', is_active: false };

    it('starts a new submission by this manager and tells the owner', async () => {
      access(true);
      const update = query({ id: voucherId, outlet_id: outletId, vendor_review_status: 'pending' });
      from.mockReturnValueOnce(query(draft)).mockReturnValueOnce(query({ id: outletId })).mockReturnValueOnce(update);
      expect((await send()).status).toBe(200);
      expect(update.update).toHaveBeenCalledWith(expect.objectContaining({ vendor_review_status: 'pending', vendor_submitted_by: 'manager', vendor_submitted_at: expect.any(String), is_active: false }));
      expect(update.eq).toHaveBeenCalledWith('updated_at', version);
      expect(notices.submitted).toHaveBeenCalledOnce();
    });

    it('refuses an ended draft that is sent by editing it', async () => {
      access(true);
      from.mockReturnValueOnce(query({ ...draft, valid_until: '2020-01-01T00:00:00Z' })).mockReturnValueOnce(query({ id: outletId }));
      const edited = await PATCH(request('PATCH', { name: 'New name' }), { params: Promise.resolve({ vendorId, voucherId }) });
      expect([edited.status, (await edited.json()).error.code]).toEqual([409, 'VOUCHER_ENDED']);
    });

    it('does nothing for a voucher that waits already', async () => {
      access(true);
      from.mockReturnValueOnce(query({ ...draft, vendor_review_status: 'pending' }));
      expect((await send()).status).toBe(200);
      expect(from).toHaveBeenCalledOnce();
      expect(notices.submitted).not.toHaveBeenCalled();
    });

    it.each(['approved', 'rejected'])('refuses a voucher the owner already %s', async (vendor_review_status) => {
      access(true);
      from.mockReturnValueOnce(query({ ...draft, vendor_review_status }));
      expect((await send()).status).toBe(409);
      expect(from).toHaveBeenCalledOnce();
    });

    it('refuses the owner, another outlet, an ended voucher and a stale version', async () => {
      access(false);
      from.mockReturnValueOnce(query(draft));
      expect((await send()).status).toBe(403);
      access(true, ['e1b0f7a2-5c14-4a07-9d6e-0f4f5c1a2b3c']);
      from.mockReturnValueOnce(query(draft));
      expect((await send()).status).toBe(403);
      access(true);
      from.mockReturnValueOnce(query({ ...draft, valid_until: '2020-01-01T00:00:00Z' })).mockReturnValueOnce(query({ id: outletId }));
      const ended = await send();
      expect([ended.status, (await ended.json()).error.code]).toEqual([409, 'VOUCHER_ENDED']);
      from.mockReturnValueOnce(query(draft)).mockReturnValueOnce(query({ id: outletId })).mockReturnValueOnce(query(null));
      expect((await send()).status).toBe(409);
      expect(notices.submitted).not.toHaveBeenCalled();
    });
  });
});
