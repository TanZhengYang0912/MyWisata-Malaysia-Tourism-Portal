import { describe, expect, it } from 'vitest';
import { aggregateVoucherAnalytics, voucherOrderShare } from '@/lib/vendor/voucher-analytics';

describe('aggregateVoucherAnalytics', () => {
  it('counts funnel events, unique customers, sales and net revenue impact', () => {
    const rows = aggregateVoucherAnalytics(
      [{ id: 'v1', code: 'TRAVEL001', name: 'Travel', maxUses: 10, outletName: 'KLCC' }],
      [
        { voucherId: 'v1', eventType: 'viewed', userId: 'u1' },
        { voucherId: 'v1', eventType: 'entered', userId: 'u1' },
        { voucherId: 'v1', eventType: 'apply_success', userId: 'u1' },
        { voucherId: 'v1', eventType: 'entered', userId: 'u2' },
      ],
      [{ voucherId: 'v1', discount: 10, revenue: 90, userId: 'u1' }],
    );

    expect(rows[0]).toMatchObject({ views: 1, entries: 2, applies: 1, redemptions: 1, uniqueCustomers: 2, discount: 10, revenue: 90, revenueImpact: 80, redemptionRate: 10 });
  });

  it('keeps vouchers with no events and marks unlimited redemption rate as null', () => {
    const rows = aggregateVoucherAnalytics(
      [{ id: 'v2', code: 'OPEN', name: 'Open', maxUses: null, outletName: 'All outlets' }],
      [],
      [],
    );

    expect(rows[0]).toMatchObject({ views: 0, entries: 0, applies: 0, redemptions: 0, uniqueCustomers: 0, redemptionRate: null, revenueImpact: 0 });
  });
});

describe('voucherOrderShare', () => {
  const lines = [
    { vendor_id: 'vendor', outlet_id: 'north', line_total: 60 },
    { vendor_id: 'vendor', outlet_id: 'south', line_total: 40 },
    { vendor_id: 'other', outlet_id: 'east', line_total: 500 },
  ];

  it('counts only this vendor\'s sales before discount', () => {
    expect(voucherOrderShare(lines, 'vendor', null, 10)).toEqual({ revenue: 100, discount: 10 });
  });

  it('gives an outlet its share of the discount', () => {
    expect(voucherOrderShare(lines, 'vendor', 'north', 10)).toEqual({ revenue: 60, discount: 6 });
  });

  it('charges an outlet voucher only to the lines it applied to', () => {
    const voucher = { outlet_id: 'north', product_id: null };
    expect(voucherOrderShare(lines, 'vendor', 'north', 10, voucher)).toEqual({ revenue: 60, discount: 10 });
    expect(voucherOrderShare(lines, 'vendor', 'south', 10, voucher)).toEqual({ revenue: 40, discount: 0 });
  });

  it('ignores orders with nothing sold in scope', () => {
    expect(voucherOrderShare(lines, 'vendor', 'west', 10)).toBeNull();
  });
});
