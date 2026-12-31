import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const transfersRetrieve = vi.fn();
  const transfersCreateReversal = vi.fn();
  const payoutsRetrieve = vi.fn();
  return {
    transfersRetrieve,
    transfersCreateReversal,
    payoutsRetrieve,
    stripe: {
      transfers: {
        retrieve: transfersRetrieve,
        createReversal: transfersCreateReversal as typeof transfersCreateReversal | undefined,
      },
      payouts: {
        retrieve: payoutsRetrieve,
      },
    },
  };
});

vi.mock('@/lib/stripe', () => ({ stripe: mocks.stripe }));
vi.mock('@/lib/log', () => ({ log: vi.fn() }));

import {
  retrieveStripeConnectSnapshot,
  reverseConnectTransferForFailedPayout,
} from '../connect-reversal';

describe('connect-reversal safety guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.stripe.transfers.createReversal = mocks.transfersCreateReversal;
  });

  it.each([
    ['amount', { amount: 9999, currency: 'myr', destination: 'acct_1' }],
    ['currency', { amount: 10000, currency: 'usd', destination: 'acct_1' }],
    ['destination', { amount: 10000, currency: 'myr', destination: 'acct_other' }],
  ])('fails closed with 409 PROVIDER_MISMATCH when transfer %s differs', async (_label, transfer) => {
    mocks.transfersRetrieve.mockResolvedValue({ id: 'tr_1', ...transfer });

    const result = await retrieveStripeConnectSnapshot({
      amountSen: 10000,
      stripeAccountId: 'acct_1',
      stripeTransferId: 'tr_1',
      stripePayoutId: null,
    });

    expect(result).toMatchObject({
      ok: false,
      code: 'PROVIDER_MISMATCH',
      status: 409,
    });
  });

  it('fails closed when stripe.transfers.createReversal is unavailable', async () => {
    mocks.stripe.transfers.createReversal = undefined;

    await expect(
      reverseConnectTransferForFailedPayout('tr_1', 'w_1', 'po_1', 'req_1'),
    ).resolves.toBe(false);
    expect(mocks.transfersRetrieve).not.toHaveBeenCalled();
  });
});
