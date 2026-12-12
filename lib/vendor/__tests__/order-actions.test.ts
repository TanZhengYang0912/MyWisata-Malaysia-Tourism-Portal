import { describe, expect, it } from 'vitest';
import {
  getBatchFulfilmentActions,
  getOrderFulfilmentAction,
  getItemFulfilmentAction,
  requiresQrScanBeforeFulfilment,
} from '@/lib/vendor/order-actions';

describe('vendor order action rules', () => {
  it('shows mark ready only for a uniformly pending paid order', () => {
    expect(getOrderFulfilmentAction('paid', ['pending'])).toBe('ready');
    expect(getOrderFulfilmentAction('completed', ['pending'])).toBe('fulfilled');
    expect(getOrderFulfilmentAction('paid', ['pending', 'ready'])).toBe('review');
  });

  it('keeps item actions aligned with the fulfilment API transition rules', () => {
    expect(getItemFulfilmentAction('paid', 'pending')).toBe('ready');
    expect(getItemFulfilmentAction('completed', 'pending')).toBe('fulfilled');
    expect(getItemFulfilmentAction('paid', 'ready')).toBe('fulfilled');
    expect(getItemFulfilmentAction('paid', 'fulfilled')).toBeNull();
    expect(getItemFulfilmentAction('pending_payment', 'pending')).toBeNull();
  });

  it('returns only actions that can update selected order items', () => {
    expect(getBatchFulfilmentActions([
      { orderStatus: 'paid', fulfilStatus: 'pending' },
      { orderStatus: 'paid', fulfilStatus: 'ready' },
      { orderStatus: 'cancelled', fulfilStatus: 'pending' },
    ])).toEqual({ ready: 1, fulfilled: 1 });
  });
});

describe('food order actions', () => {
  const unscanned = { categorySlug: 'food' };
  const scanned = { ...unscanned, foodQrScannedAt: '2026-12-11T10:00:00Z' };

  it('waits for a QR scan and fulfils food from either pending or ready', () => {
    expect(getItemFulfilmentAction('paid', 'pending', unscanned)).toBeNull();
    expect(getItemFulfilmentAction('paid', 'ready', unscanned)).toBeNull();
    expect(getItemFulfilmentAction('paid', 'pending', scanned)).toBe('fulfilled');
    expect(getItemFulfilmentAction('paid', 'ready', scanned)).toBe('fulfilled');
    expect(getItemFulfilmentAction('pending_payment', 'pending', scanned)).toBeNull();
  });

  it('counts only scanned food in mixed order and batch actions', () => {
    const items = [
      { fulfilStatus: 'pending', ...unscanned },
      { fulfilStatus: 'pending', ...scanned },
      { fulfilStatus: 'pending' },
    ];
    expect(getOrderFulfilmentAction('paid', items)).toBe('review');
    expect(getBatchFulfilmentActions(items.map((item) => ({ orderStatus: 'paid', ...item })))).toEqual({ ready: 1, fulfilled: 1 });
  });
});

describe('physical retail pickup QR gate', () => {
  const retailUnscanned = {
    categorySlug: 'retail',
    productType: 'product',
    requiresBooking: false,
    retailQrScannedAt: null,
  };
  const retailScanned = { ...retailUnscanned, retailQrScannedAt: '2026-12-11T11:00:00Z' };

  it('allows marking pending retail pickup ready, then requires a QR scan before fulfilment', () => {
    expect(getItemFulfilmentAction('paid', 'pending', retailUnscanned)).toBe('ready');
    expect(requiresQrScanBeforeFulfilment('paid', 'pending', retailUnscanned)).toBeNull();
    expect(getItemFulfilmentAction('paid', 'ready', retailUnscanned)).toBeNull();
    expect(requiresQrScanBeforeFulfilment('paid', 'ready', retailUnscanned)).toBe('retail');
    expect(getItemFulfilmentAction('completed', 'pending', retailUnscanned)).toBeNull();
    expect(requiresQrScanBeforeFulfilment('completed', 'pending', retailUnscanned)).toBe('retail');
    expect(getItemFulfilmentAction('paid', 'ready', retailScanned)).toBe('fulfilled');
    expect(requiresQrScanBeforeFulfilment('paid', 'ready', retailScanned)).toBeNull();
  });

  it('does not block digital or event pickup items behind retail QR scans', () => {
    expect(getItemFulfilmentAction('paid', 'ready', { categorySlug: 'retail', productType: 'digital', requiresBooking: false })).toBe('fulfilled');
    expect(requiresQrScanBeforeFulfilment('paid', 'ready', { categorySlug: 'retail', productType: 'digital', requiresBooking: false })).toBeNull();
    expect(getItemFulfilmentAction('paid', 'ready', { categorySlug: 'retail', productType: 'product', requiresBooking: false, isEventPickup: true })).toBe('fulfilled');
  });
});
