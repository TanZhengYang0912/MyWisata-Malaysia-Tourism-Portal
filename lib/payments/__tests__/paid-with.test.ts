import { describe, expect, it } from 'vitest';
import { paidWith } from '../paid-with';

describe('payment method shown on orders and receipts', () => {
  it('says wallet when the card was never charged', () => {
    expect(paidWith('wallet_split', [{ amount: 0 }])).toBe('wallet');
    expect(paidWith('wallet_split', { amount: '0.00' })).toBe('wallet');
  });

  it('keeps wallet and card when the card paid a part or the payment is unknown', () => {
    expect(paidWith('wallet_split', [{ amount: 12.5 }])).toBe('wallet_split');
    expect(paidWith('wallet_split', [])).toBe('wallet_split');
    expect(paidWith('wallet_split', null)).toBe('wallet_split');
  });

  it('never changes other methods', () => {
    expect(paidWith('stripe_card', [{ amount: 0 }])).toBe('stripe_card');
    expect(paidWith(null, [])).toBeUndefined();
  });
});
