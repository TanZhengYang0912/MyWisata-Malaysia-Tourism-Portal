import { beforeEach, describe, expect, it, vi } from 'vitest';

const { authorizeVendor, from, emitVendorNotification } = vi.hoisted(() => ({
  authorizeVendor: vi.fn(), from: vi.fn(), emitVendorNotification: vi.fn(),
}));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor }));
vi.mock('@/lib/vendor-notifications/emit', () => ({ emitVendorNotification }));

import { POST } from '../route';

const params = Promise.resolve({ vendorId: 'vendor', orderItemId: 'item' });

function prepare(status: 'pending' | 'ready', scanned: boolean, mode = 'dine_in', refundRows: unknown[] = []) {
  const read = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: {
      id: 'item', order_id: 'order', outlet_id: 'outlet', orders: { status: 'paid' },
      fulfil_status: status, food_fulfilment_mode: mode,
      food_qr_scanned_at: scanned ? '2026-12-11T12:00:00Z' : null,
      products: { categories: { slug: 'food' } },
    } }),
  };
  const write = {
    update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'item' }, error: null }),
  };
  const related = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockResolvedValue({ data: [{ fulfil_status: 'fulfilled' }] }) };
  const refunds = { select: () => ({ in: () => ({ in: async () => ({ data: refundRows, error: null }) }) }) };
  from.mockReturnValueOnce(read).mockReturnValueOnce(refunds).mockReturnValueOnce(write).mockReturnValueOnce(related);
  return write;
}

async function fulfil(status = 'fulfilled') {
  return POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify({ status }) }), { params });
}

describe('food fulfilment from the order workspace', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authorizeVendor.mockResolvedValue({ ok: true, access: { outletIds: ['outlet'], serviceDb: { from } } });
    emitVendorNotification.mockResolvedValue(undefined);
  });

  it.each(['pending', 'ready'] as const)('fulfils a scanned dine-in item from %s', async (status) => {
    const write = prepare(status, true);
    const response = await fulfil();
    expect(response.status).toBe(200);
    expect(write.update).toHaveBeenCalledWith(expect.objectContaining({ fulfil_status: 'fulfilled' }));
    expect(write.in).toHaveBeenCalledWith('fulfil_status', ['pending', 'ready']);
  });

  it('does not hand over an order that has a refund request', async () => {
    const write = prepare('pending', true, 'dine_in', [{ order_id: 'order' }]);
    const response = await fulfil();
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('REFUND_ACTIVE');
    expect(write.update).not.toHaveBeenCalled();
  });

  it.each(['dine_in', 'takeaway'])('requires a QR scan for %s', async (mode) => {
    const write = prepare('pending', false, mode);
    const response = await fulfil();
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('FOOD_QR_REQUIRED');
    expect(write.update).not.toHaveBeenCalled();
  });
});
