import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn() }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor }));

import { PATCH } from '../route';

type Slot = { id: string; booked: number; capacity: number; status: string; capacity_before_stop?: number | null };

function setup(existing: Slot, written: unknown = { id: existing.id }, isOutletManager = false) {
  const read = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: existing, error: null }) };
  const write = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: written, error: null }) };
  const from = vi.fn().mockReturnValueOnce(read).mockReturnValueOnce(write);
  mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { isOutletManager, outletIds: ['outlet'], serviceDb: { from } } });
  return write;
}
const patch = (body: unknown) => PATCH(new Request('http://localhost', { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ vendorId: 'vendor', slotId: 'slot' }) });

describe('PATCH vendor slot', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['reopens a full slot when capacity grows', { booked: 5, capacity: 5, status: 'full' }, { capacity: 8 }, { capacity: 8, status: 'available' }],
    ['closes a slot when capacity drops to its bookings', { booked: 5, capacity: 8, status: 'available' }, { capacity: 5 }, { capacity: 5, status: 'full' }],
    ['does not reopen a slot that has no places left', { booked: 5, capacity: 5, status: 'full' }, { status: 'available' }, { status: 'full' }],
    ['does not revive a cancelled slot', { booked: 0, capacity: 5, status: 'cancelled' }, { capacity: 8 }, { capacity: 8 }],
    ['leaves the status alone on a price change', { booked: 2, capacity: 5, status: 'available' }, { priceOverride: 20 }, { price_override: 20 }],
  ])('%s', async (_name, existing, body, expected) => {
    // The owner and the outlet's manager follow the same slot rules.
    for (const isOutletManager of [false, true]) {
      const write = setup({ id: 'slot', ...existing }, undefined, isOutletManager);
      expect((await patch(body)).status).toBe(200);
      expect(write.update).toHaveBeenCalledWith(expected);
      expect(write.in).toHaveBeenCalledWith('outlet_id', ['outlet']);
    }
  });

  it.each([
    ['stops selling and remembers the capacity', { booked: 2, capacity: 8, status: 'available', capacity_before_stop: null }, false, { capacity: 2, capacity_before_stop: 8, status: 'full' }],
    ['sells the free places again', { booked: 2, capacity: 2, status: 'full', capacity_before_stop: 8 }, true, { capacity: 8, capacity_before_stop: null, status: 'available' }],
    ['stays full when every place is taken', { booked: 8, capacity: 8, status: 'full', capacity_before_stop: 8 }, true, { capacity: 8, capacity_before_stop: null, status: 'full' }],
  ])('%s', async (_name, existing, onSale, expected) => {
    const write = setup({ id: 'slot', ...existing });
    expect((await patch({ onSale })).status).toBe(200);
    expect(write.update).toHaveBeenCalledWith(expected);
    expect(write.eq).toHaveBeenCalledWith('booked', existing.booked);
  });

  it('changes nothing when selling is already in the asked state, and refuses mixed changes', async () => {
    const write = setup({ id: 'slot', booked: 2, capacity: 8, status: 'available', capacity_before_stop: null });
    expect((await patch({ onSale: true })).status).toBe(200);
    expect(write.update).not.toHaveBeenCalled();
    expect((await patch({ onSale: false, capacity: 4 })).status).toBe(422);
  });

  it('refuses to settle the status when a booking lands in between', async () => {
    const write = setup({ id: 'slot', booked: 5, capacity: 5, status: 'full' }, null);
    expect((await patch({ capacity: 6 })).status).toBe(409);
    expect(write.eq).toHaveBeenCalledWith('booked', 5);
  });
});
