import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({ emit: vi.fn() }));
vi.mock('../emit', () => ({ emitVendorNotification: mocks.emit }));
import { notifyManagerOfVoucherDecision, notifyOwnerOfPendingVouchers } from '../voucher-review';

const db = {} as SupabaseClient;
const voucher = { id: 'x1', name: 'Tea set 10%', updated_at: '2026-12-25T00:00:00Z' };

describe('voucher approval notices', () => {
  beforeEach(() => mocks.emit.mockReset());

  it('tells the owner once per submission, also for a CSV of vouchers', async () => {
    await notifyOwnerOfPendingVouchers(db, 'v1', 'o1', []);
    expect(mocks.emit).not.toHaveBeenCalled();
    await notifyOwnerOfPendingVouchers(db, 'v1', 'o1', [voucher, { ...voucher, id: 'x2' }]);
    expect(mocks.emit).toHaveBeenCalledOnce();
    expect(mocks.emit).toHaveBeenCalledWith(expect.objectContaining({ audience: 'owner', email: true, type: 'vendor_voucher_submitted', body: '2 vouchers are waiting for your approval.', link: '/vendor/vouchers' }));
  });

  it('tells the outlet manager the decision with the reason and mails only a rejection', async () => {
    const reviewed = { ...voucher, outlet_id: 'o1', vendor_review_status: 'rejected', vendor_review_note: 'Too high.' };
    await notifyManagerOfVoucherDecision(db, 'v1', reviewed);
    expect(mocks.emit).toHaveBeenLastCalledWith(expect.objectContaining({ audience: 'assigned_outlet', outletId: 'o1', type: 'vendor_listing_reject', email: true, body: 'Your voucher review for "Tea set 10%" was rejected: Too high.' }));
    await notifyManagerOfVoucherDecision(db, 'v1', { ...reviewed, vendor_review_status: 'approved', vendor_review_note: null });
    expect(mocks.emit).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'vendor_listing_approve', email: false }));
    mocks.emit.mockClear();
    await notifyManagerOfVoucherDecision(db, 'v1', { ...reviewed, outlet_id: null });
    expect(mocks.emit).not.toHaveBeenCalled();
  });
});
