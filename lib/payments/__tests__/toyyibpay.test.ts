import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  formatToyyibPayBillDescription,
  ToyyibPayProvider,
  verifyToyyibPayCallback,
} from '@/lib/payments/toyyibpay';

const request = {
  checkoutSessionId: '11111111-1111-4111-8111-111111111111',
  orderId: '22222222-2222-4222-8222-222222222222',
  amountSen: 12_345,
  currency: 'MYR' as const,
  customer: {
    name: 'Nur Aisyah',
    email: 'aisyah@example.com',
    phone: '+60123456789',
  },
  returnUrl: 'https://mylawatan.example/api/payments/toyyibpay/return',
  callbackUrl: 'https://mylawatan.example/api/payments/toyyibpay/callback',
};

describe('ToyyibPay checkout adapter', () => {
  beforeEach(() => {
    vi.stubEnv('TOYYIBPAY_USER_SECRET_KEY', 'test-user-secret');
    vi.stubEnv('TOYYIBPAY_CATEGORY_CODE', 'test-category');
    vi.stubEnv('TOYYIBPAY_ENV', 'sandbox');
    vi.stubEnv('TOYYIBPAY_BASE_URL', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('creates a fixed sandbox bill with the exact checkout reference and server URLs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json([{ BillCode: 'A1b2C3d4' }]));
    vi.stubGlobal('fetch', fetchMock);
    const provider = new ToyyibPayProvider();

    await expect(provider.createPayment(request)).resolves.toEqual({
      provider: 'toyyibpay',
      providerPaymentId: 'A1b2C3d4',
      actionUrl: 'https://dev.toyyibpay.com/A1b2C3d4',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://dev.toyyibpay.com/index.php/api/createBill',
      expect.objectContaining({ method: 'POST', signal: expect.any(AbortSignal) }),
    );
    const body = new URLSearchParams(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.get('billDescription')).toMatch(/^[A-Za-z0-9_ ]{1,100}$/);
    expect(body.get('billDescription')).not.toContain('-');
    expect(Object.fromEntries(body)).toMatchObject({
      userSecretKey: 'test-user-secret',
      categoryCode: 'test-category',
      billPriceSetting: '1',
      billPayorInfo: '1',
      billAmount: '12345',
      billExternalReferenceNo: request.checkoutSessionId,
      billReturnUrl: request.returnUrl,
      billCallbackUrl: request.callbackUrl,
      billTo: request.customer.name,
      billEmail: request.customer.email,
      billPhone: request.customer.phone,
    });
  });

  it('uses only the official production origin when production mode is explicit', async () => {
    vi.stubEnv('TOYYIBPAY_ENV', 'production');
    vi.stubEnv('TOYYIBPAY_BASE_URL', 'https://toyyibpay.com');
    const fetchMock = vi.fn().mockResolvedValue(Response.json([{ BillCode: 'Z9y8X7w6' }]));
    vi.stubGlobal('fetch', fetchMock);

    await new ToyyibPayProvider().createPayment(request);

    expect(fetchMock).toHaveBeenCalledWith(
      'https://toyyibpay.com/index.php/api/createBill',
      expect.any(Object),
    );
  });

  it('accepts HTTP localhost callback URLs only outside production', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([{ BillCode: 'A1b2C3d4' }])));
    const localRequest = {
      ...request,
      returnUrl: 'http://localhost:3000/customer/checkout?toyyibpay_return=1',
      callbackUrl: 'http://localhost:3000/api/payments/toyyibpay/callback',
    };

    await expect(new ToyyibPayProvider().createPayment(localRequest)).resolves.toMatchObject({
      providerPaymentId: 'A1b2C3d4',
    });

    vi.stubEnv('NODE_ENV', 'production');
    await expect(new ToyyibPayProvider().createPayment(localRequest))
      .rejects.toThrow('toyyibpay_invalid_request');
  });

  it('fails closed for missing or unsafe production configuration', async () => {
    vi.stubEnv('TOYYIBPAY_USER_SECRET_KEY', '');
    const missing = new ToyyibPayProvider();
    expect(missing.isConfigured()).toBe(false);
    await expect(missing.createPayment(request)).rejects.toThrow('toyyibpay_not_configured');

    vi.stubEnv('TOYYIBPAY_USER_SECRET_KEY', 'test-user-secret');
    vi.stubEnv('TOYYIBPAY_ENV', 'production');
    vi.stubEnv('TOYYIBPAY_BASE_URL', 'https://attacker.example');
    const unsafe = new ToyyibPayProvider();
    expect(unsafe.isConfigured()).toBe(false);
    await expect(unsafe.createPayment(request)).rejects.toThrow('toyyibpay_not_configured');

    vi.stubEnv('TOYYIBPAY_ENV', 'sandbox');
    vi.stubEnv('TOYYIBPAY_BASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_TOYYIBPAY_ENV', 'production');
    const mismatched = new ToyyibPayProvider();
    expect(mismatched.isConfigured()).toBe(false);
    await expect(mismatched.createPayment(request)).rejects.toThrow('toyyibpay_not_configured');
  });

  it.each([
    ['not an array', { BillCode: 'A1b2C3d4' }],
    ['more than one item', [{ BillCode: 'A1b2C3d4' }, { BillCode: 'Z9y8X7w6' }]],
    ['invalid bill code', [{ BillCode: '../secret' }]],
  ])('rejects a malformed createBill response: %s', async (_label, payload) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(payload)));

    await expect(new ToyyibPayProvider().createPayment(request))
      .rejects.toThrow('toyyibpay_invalid_response');
  });

  it('times out through an abort signal and never leaks provider secrets in its error', async () => {
    const fetchMock = vi.fn().mockRejectedValue(
      new DOMException('test-user-secret provider timeout detail', 'AbortError'),
    );
    vi.stubGlobal('fetch', fetchMock);

    let error: unknown;
    try {
      await new ToyyibPayProvider().createPayment(request);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('toyyibpay_unavailable');
    expect((error as Error).message).not.toContain('test-user-secret');
    expect(fetchMock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      signal: expect.any(AbortSignal),
    }));
  });

  it.each([
    ['1', 'succeeded'],
    ['2', 'pending'],
    ['3', 'failed'],
  ] as const)('maps transaction status %s to %s', async (billpaymentStatus, expected) => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json([{ billpaymentStatus }]));
    vi.stubGlobal('fetch', fetchMock);

    await expect(new ToyyibPayProvider().getPaymentStatus('A1b2C3d4')).resolves.toBe(expected);

    const body = new URLSearchParams(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://dev.toyyibpay.com/index.php/api/getBillTransactions',
    );
    expect(Object.fromEntries(body)).toMatchObject({
      billCode: 'A1b2C3d4',
    });
    expect(body.has('userSecretKey')).toBe(false);
  });

  it('returns strict reconciliation evidence and maps provider status 4 to pending', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([{
      billpaymentStatus: '4',
      billpaymentAmount: '50.00',
      billpaymentInvoiceNo: 'TP24000001',
      billExternalReferenceNo: request.checkoutSessionId,
    }])));

    await expect(new ToyyibPayProvider().getPaymentEvidence('A1b2C3d4')).resolves.toEqual({
      status: 'pending',
      rawStatus: '4',
      amountSen: 5000,
      providerEventReference: 'TP24000001',
      externalReference: request.checkoutSessionId,
    });
  });

  it('ignores malformed non-paid attempts while preserving valid succeeded evidence and flagging duplicates', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([
      {
        billpaymentStatus: '3',
        billpaymentAmount: '0.00',
        billpaymentInvoiceNo: '',
        billExternalReferenceNo: request.checkoutSessionId,
      },
      {
        billpaymentStatus: '1',
        billpaymentAmount: '50.00',
        billpaymentInvoiceNo: 'TP_OK_1',
        billExternalReferenceNo: request.checkoutSessionId,
      },
      {
        billpaymentStatus: '1',
        billpaymentAmount: '50.00',
        billpaymentInvoiceNo: 'TP_OK_2',
        billExternalReferenceNo: request.checkoutSessionId,
      },
    ])));

    await expect(new ToyyibPayProvider().getPaymentEvidence('A1b2C3d4')).resolves.toEqual({
      status: 'succeeded',
      rawStatus: '1',
      amountSen: 5000,
      providerEventReference: 'TP_OK_1',
      externalReference: request.checkoutSessionId,
      duplicatePaymentReferences: ['TP_OK_2'],
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([{
      billpaymentStatus: '1',
      billpaymentAmount: '0.00',
      billpaymentInvoiceNo: 'TP_BAD',
      billExternalReferenceNo: request.checkoutSessionId,
    }])));
    await expect(new ToyyibPayProvider().getPaymentEvidence('A1b2C3d4'))
      .rejects.toThrow('toyyibpay_invalid_response');
  });

  it('deactivates open ToyyibPay bills with documented secretKey and billCode fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ status: 'success', result: 'Bill status changed to inactive' }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(new ToyyibPayProvider().deactivateBill('A1b2C3d4')).resolves.toBe('deactivated');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://dev.toyyibpay.com/index.php/api/inactiveBill',
      expect.objectContaining({ method: 'POST' }),
    );
    const body = new URLSearchParams(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(Object.fromEntries(body)).toEqual({
      secretKey: 'test-user-secret',
      billCode: 'A1b2C3d4',
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ status: 'error' })));
    await expect(new ToyyibPayProvider().deactivateBill('A1b2C3d4')).resolves.toBe('unavailable');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ status: 'error', msg: 'Bill already inactive' })));
    await expect(new ToyyibPayProvider().deactivateBill('A1b2C3d4')).resolves.toBe('deactivated');
  });
});

describe('ToyyibPay callback verification', () => {
  it('accepts the documented MD5 formula and rejects a one-character tamper', () => {
    const input = {
      userSecretKey: 'test-user-secret',
      status: '1',
      orderId: '11111111-1111-4111-8111-111111111111',
      refno: 'TP24000001',
    };
    const receivedHash = createHash('md5')
      .update(`${input.userSecretKey}${input.status}${input.orderId}${input.refno}ok`)
      .digest('hex');

    expect(verifyToyyibPayCallback({ ...input, receivedHash })).toBe(true);
    expect(verifyToyyibPayCallback({
      ...input,
      receivedHash: `${receivedHash.slice(0, -1)}${receivedHash.endsWith('0') ? '1' : '0'}`,
    })).toBe(false);
  });

  it('rejects malformed hashes before comparison', () => {
    expect(verifyToyyibPayCallback({
      userSecretKey: 'test-user-secret',
      status: '1',
      orderId: 'checkout-id',
      refno: 'provider-ref',
      receivedHash: 'not-a-hash',
    })).toBe(false);
  });
});

describe('formatToyyibPayBillDescription', () => {
  const orderId = '72a21711-db5a-4834-9651-1286739c284b';

  it('shows item name and quantity for a single ASCII item', () => {
    expect(formatToyyibPayBillDescription(orderId, [
      { name: 'Batik stamping demo (20 min)', quantity: 2 },
    ])).toBe('Batik stamping demo 20 min x2');
  });

  it('clips long single-item names while keeping the quantity suffix within 100 chars', () => {
    const result = formatToyyibPayBillDescription(orderId, [
      { name: 'A'.repeat(120), quantity: 12 },
    ]);
    expect(result.length).toBeLessThanOrEqual(100);
    expect(result.endsWith(' x12')).toBe(true);
  });

  it('shows total item count separated from the short order id for multi-item orders', () => {
    expect(formatToyyibPayBillDescription(orderId, [
      { name: 'Batik stamping demo', quantity: 2 },
      { name: 'Penang Nyonya Cake', quantity: 2 },
    ])).toBe('4 items for order 72a21711');
  });

  it('falls back to the full order id when no items or only non-ASCII names are provided', () => {
    expect(formatToyyibPayBillDescription(orderId)).toBe('MYLawatan order 72a21711db5a483496511286739c284b');
    expect(formatToyyibPayBillDescription(orderId, [{ name: '蜡染体验票', quantity: 1 }]))
      .toBe('MYLawatan order 72a21711db5a483496511286739c284b');
  });
});
