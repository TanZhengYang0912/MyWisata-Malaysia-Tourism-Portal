import { describe, expect, it } from 'vitest';
import { effectiveFulfilStatus, summarizeFulfilStatus } from '@/lib/orders/fulfilment-status';

describe('fulfilment status shown to vendors', () => {
  it('treats unfinished items of a cancelled or refunded order as cancelled', () => {
    expect(effectiveFulfilStatus('cancelled', 'pending')).toBe('cancelled');
    expect(effectiveFulfilStatus('refunded', 'ready')).toBe('cancelled');
    expect(effectiveFulfilStatus('refunded', 'fulfilled')).toBe('fulfilled');
    expect(effectiveFulfilStatus('paid', 'ready')).toBe('ready');
  });

  it('ignores cancelled items when the rest of the order is done', () => {
    expect(summarizeFulfilStatus('paid', ['fulfilled', 'cancelled'])).toBe('fulfilled');
    expect(summarizeFulfilStatus('paid', ['fulfilled', 'ready', 'cancelled'])).toBe('pending');
    expect(summarizeFulfilStatus('paid', ['cancelled'])).toBe('cancelled');
    expect(summarizeFulfilStatus('cancelled', ['pending', 'pending'])).toBe('cancelled');
    expect(summarizeFulfilStatus('paid', [])).toBe('pending');
  });
});
