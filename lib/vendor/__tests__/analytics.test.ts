import { describe, expect, it } from 'vitest';
import {
  buildAnalyticsSnapshot,
  type AnalyticsInput,
} from '@/lib/vendor/analytics';
import { formatAnalyticsTrendBucket } from '@/lib/vendor/performance-ranking';

const input: AnalyticsInput = {
  range: {
    start: '2026-08-01T00:00:00+08:00',
    end: '2026-08-31T23:59:59+08:00',
  },
  outlets: [
    { id: 'outlet-a', name: 'George Town', city: 'George Town', state: 'Penang' },
    { id: 'outlet-b', name: 'Batu Ferringhi', city: 'Batu Ferringhi', state: 'Penang' },
  ],
  products: [
    { id: 'product-a', name: 'Heritage Walk', base_price: 80, status: 'active', outlet_id: 'outlet-a' },
    { id: 'product-b', name: 'Sunset Cruise', base_price: 120, status: 'active', outlet_id: 'outlet-b' },
  ],
  items: [
    { order_id: 'order-1', outlet_id: 'outlet-a', product_id: 'product-a', product_name: 'Heritage Walk', quantity: 2, line_total: 160, created_at: '2026-08-04T10:00:00+08:00', slot_starts_at: null, order_status: 'completed' },
    { order_id: 'order-2', outlet_id: 'outlet-a', product_id: 'product-a', product_name: 'Heritage Walk', quantity: 1, line_total: 80, created_at: '2026-08-04T10:30:00+08:00', slot_starts_at: '2026-08-05T14:00:00+08:00', order_status: 'paid' },
    { order_id: 'order-3', outlet_id: 'outlet-b', product_id: 'product-b', product_name: 'Sunset Cruise', quantity: 1, line_total: 120, created_at: '2026-08-18T18:00:00+08:00', slot_starts_at: null, order_status: 'paid' },
  ],
  reviews: [
    { product_id: 'product-a', rating: 5, created_at: '2026-08-05T12:00:00+08:00' },
    { product_id: 'product-a', rating: 4, created_at: '2026-08-06T12:00:00+08:00' },
    { product_id: 'product-b', rating: 3, created_at: '2026-08-19T12:00:00+08:00' },
  ],
};

describe('vendor analytics aggregation', () => {
  it('uses the Dashboard sales definition: paid orders without a succeeded payment are not revenue', () => {
    const verified = buildAnalyticsSnapshot({ ...input, items: input.items.map((item) => ({ ...item, sale_class: 'verified' as const })) });
    const withUnverified = buildAnalyticsSnapshot({
      ...input,
      items: input.items.map((item) => ({ ...item, sale_class: item.order_id === 'order-3' ? 'unverified' as const : 'verified' as const })),
    });
    expect(withUnverified.metrics.revenue).toBe(verified.metrics.revenue - 120);
    expect(withUnverified.metrics.orders).toBe(verified.metrics.orders - 1);
  });

  it('counts event sales in revenue but keeps them out of the per-outlet figures', () => {
    const snapshot = buildAnalyticsSnapshot({
      ...input,
      items: [...input.items, { ...input.items[0], order_id: 'order-event', outlet_id: 'events', line_total: 1000 }],
    });
    expect(snapshot.metrics.revenue).toBe(1360);
    expect(snapshot.metrics.revenuePerOutlet).toBe(180);
    expect(snapshot.outlets[0]).toMatchObject({ id: 'events', name: 'Event sales', revenue: 1000 });
    expect(snapshot.insights.find((insight) => insight.kind === 'outlet_concentration')?.value).toBe(`${Math.round((240 / 1360) * 1000) / 10}%`);
  });

  it('labels a product with the outlet that sold it, not the listing home outlet', () => {
    const sold = (outletIds: string[]) => buildAnalyticsSnapshot({
      ...input,
      items: outletIds.map((outletId, index) => ({ ...input.items[0], order_id: `order-${index}`, outlet_id: outletId })),
    }).products[0].outletName;
    expect(sold(['outlet-b'])).toBe('Batu Ferringhi');
    expect(sold(['outlet-a', 'outlet-b'])).toBe('Multiple outlets');
  });

  it('formats machine trend buckets by display locale while preserving Malaysia bucket boundaries', () => {
    expect(formatAnalyticsTrendBucket('2026-10-26', 'week', 'zh-CN')).not.toBe('26 Oct');
    expect(formatAnalyticsTrendBucket('2026-12-14', 'week', 'en')).toMatch(/14.*20/);
    expect(formatAnalyticsTrendBucket('2026-10', 'month', 'ms')).toMatch(/2026|26/);
    const snapshot = buildAnalyticsSnapshot(input);
    expect(snapshot.trend.every((point) => point.bucketKey && point.bucketGranularity === 'week')).toBe(true);
  });

  it('builds revenue, order and average-order-value trend points without duplicating order lines', () => {
    const snapshot = buildAnalyticsSnapshot(input);

    // Weeks without sales stay on the axis as zero.
    expect(snapshot.trend.filter((point) => point.orders > 0)).toHaveLength(2);
    expect(snapshot.trend.length).toBeGreaterThan(2);
    expect(snapshot.metrics.revenue).toBe(360);
    expect(snapshot.metrics.orders).toBe(3);
    expect(snapshot.metrics.averageOrderValue).toBe(120);
    expect(snapshot.trend.find((point) => point.orders > 0)).toMatchObject({ revenue: 240, orders: 2, averageOrderValue: 120 });
  });

  it('calculates booking mix, demand cells, product portfolio and outlet performance', () => {
    const snapshot = buildAnalyticsSnapshot(input);

    expect(snapshot.bookingMix).toMatchObject({ bookedOrders: 1, nonBookedOrders: 2, bookingShare: 33.3 });
    expect(snapshot.demand.some((cell) => cell.orders === 2 && cell.weekday === 1 && cell.hour === 10)).toBe(true);
    expect(snapshot.products[0]).toMatchObject({ name: 'Heritage Walk', units: 3, revenue: 240, rating: 4.5 });
    expect(snapshot.outlets[0]).toMatchObject({ name: 'George Town', orders: 2, revenue: 240, averageOrderValue: 120 });
  });

  it('keeps rating distribution explicit and selects useful, data-backed insights', () => {
    const snapshot = buildAnalyticsSnapshot(input);

    expect(snapshot.ratingDistribution).toEqual([
      { rating: 5, count: 1 },
      { rating: 4, count: 1 },
      { rating: 3, count: 1 },
      { rating: 2, count: 0 },
      { rating: 1, count: 0 },
    ]);
    expect(snapshot.insights.map((insight) => insight.kind)).toEqual(['top_product', 'peak_window', 'outlet_concentration']);
  });

  it('defaults to live sales mode so demo/test sales are excluded unless all mode is requested', () => {
    const mixedInput: AnalyticsInput = {
      ...input,
      items: [
        { ...input.items[0], sale_class: 'verified' },
        { ...input.items[1], sale_class: 'simulated' },
        { ...input.items[2], sale_class: 'unverified' },
      ],
    };

    const liveSnapshot = buildAnalyticsSnapshot(mixedInput);
    expect(liveSnapshot.metrics.revenue).toBe(160);
    expect(liveSnapshot.metrics.orders).toBe(1);

    const allSnapshot = buildAnalyticsSnapshot(mixedInput, '30d', null, 'all');
    expect(allSnapshot.metrics.revenue).toBe(240);
    expect(allSnapshot.metrics.orders).toBe(2);
  });

  it('scopes review metrics strictly to the selected outlet', () => {
    const outletASnapshot = buildAnalyticsSnapshot(input, '30d', 'outlet-a');
    expect(outletASnapshot.metrics.reviewCount).toBe(2);
    expect(outletASnapshot.metrics.averageRating).toBe(4.5);

    const outletBSnapshot = buildAnalyticsSnapshot(input, '30d', 'outlet-b');
    expect(outletBSnapshot.metrics.reviewCount).toBe(1);
    expect(outletBSnapshot.metrics.averageRating).toBe(3);
  });
});
