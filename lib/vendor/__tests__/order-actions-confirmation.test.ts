import { describe, expect, it } from 'vitest';
import { requiresFulfilmentConfirmation } from '@/lib/vendor/order-actions';

describe('quick fulfilment confirmation', () => {
  it('always confirms the hand-over step', () => {
    expect(requiresFulfilmentConfirmation('fulfilled')).toBe(true);
    expect(requiresFulfilmentConfirmation('fulfilled', false)).toBe(true);
  });

  it('confirms mark-ready by default and lets quick panels skip it', () => {
    expect(requiresFulfilmentConfirmation('ready')).toBe(true);
    expect(requiresFulfilmentConfirmation('ready', false)).toBe(false);
  });
});
