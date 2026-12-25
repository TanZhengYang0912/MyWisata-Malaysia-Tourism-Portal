import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const OUTLET_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_OUTLET_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_CART_ITEM_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const VENDOR_ID = '44444444-4444-4444-8444-444444444444';
const CART_ID = '55555555-5555-4555-8555-555555555555';
const CART_ITEM_ID = '66666666-6666-4666-8666-666666666666';
const CHECKOUT_ID = '77777777-7777-4777-8777-777777777777';
const ORDER_ID = '88888888-8888-4888-8888-888888888888';
let productOutletId: string | null = OUTLET_ID;
let productRequiresBooking = false;
let productBasePrice = 50;
let cartItemRow: Record<string, unknown>;
let additionalCartItemRows: Record<string, unknown>[] = [];
let productLookupError: unknown = null;
let voucherRows: Record<string, unknown>[] = [];
let outletOfferRows: Record<string, unknown>[] = [];
let serviceWriteError: Error | null = null;

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  serviceFrom: vi.fn(),
  getActivities: vi.fn(),
  cartTotals: vi.fn(),
  unitPrice: vi.fn(),
  stripeCreate: vi.fn(),
  resolveEffectiveCapability: vi.fn(),
}));

vi.mock('@/lib/entitlements/server', () => ({ resolveEffectiveCapability: mocks.resolveEffectiveCapability }));

function queryResult(data: unknown, error: unknown = null) {
  const terminal = Promise.resolve({ data, error });
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'ilike', 'order', 'limit', 'update']) {
    builder[method] = vi.fn(() => builder);
  }
  builder.maybeSingle = vi.fn(() => terminal);
  builder.single = vi.fn(() => terminal);
  builder.then = terminal.then.bind(terminal);
  return builder;
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
    rpc: mocks.rpc,
  })),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({ from: mocks.serviceFrom, rpc: mocks.rpc })),
}));

vi.mock('@/lib/cache/catalogue-cache', () => ({ getCachedActivities: mocks.getActivities }));
vi.mock('@/backend/domains/catalogue', () => ({ getActivities: mocks.getActivities }));
vi.mock('@/backend/core/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/backend/core/helpers')>()),
  cartTotals: mocks.cartTotals,
  unitPrice: mocks.unitPrice,
}));
vi.mock('@/lib/stripe', () => ({ stripe: { checkout: { sessions: { create: mocks.stripeCreate } } } }));

import { POST } from '../prepare/route';
import { getCheckoutErrorCode } from '@/lib/checkout/errors';

function request(provider = 'tng_ewallet_simulator', voucherCodes?: string[]) {
  return new Request('http://localhost/api/checkout/prepare', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
    body: JSON.stringify({
      paymentMethod: 'ewallet',
      paymentProvider: provider,
      idempotencyKey: 'checkout-simulator-key-123456',
      ...(voucherCodes ? { voucherCodes } : {}),
    }),
  });
}

function walletRequest() {
  return new Request('http://localhost/api/checkout/prepare', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
    body: JSON.stringify({ paymentMethod: 'wallet', idempotencyKey: 'wallet-checkout-key-123456' }),
  });
}

describe('POST /api/checkout/prepare simulator provider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    productOutletId = OUTLET_ID;
    productRequiresBooking = false;
    productBasePrice = 50;
    productLookupError = null;
    additionalCartItemRows = [];
    voucherRows = [];
    outletOfferRows = [];
    serviceWriteError = null;
    cartItemRow = {
      id: CART_ITEM_ID,
      variant_id: VARIANT_ID,
      slot_id: null,
      outlet_id: OUTLET_ID,
      quantity: 1,
      nights: 1,
      stay_details: null,
      product_variants: { id: VARIANT_ID, product_id: PRODUCT_ID, name: 'Standard' },
      booking_slots: null,
    };
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('APP_URL', 'http://localhost:3000');
    vi.stubEnv('PAYMENT_SIMULATOR_MODE', 'enabled');
    vi.stubEnv('PAYMENT_SIMULATOR_WEBHOOK_SECRET', 'local-simulator-secret');

    mocks.getUser.mockResolvedValue({ data: { user: { email: 'customer@example.com', id: '99999999-9999-4999-8999-999999999999' } }, error: null });
    mocks.getActivities.mockResolvedValue([{ id: PRODUCT_ID, vendorId: VENDOR_ID, outletId: OUTLET_ID }]);
    mocks.cartTotals.mockReturnValue({ subtotal: 50, discount: 0, total: 50, vouchers: [] });
    mocks.unitPrice.mockReturnValue(50);
    mocks.resolveEffectiveCapability.mockImplementation(async (_userId: string, capability: string) => ({
      capability, allowed: true, blockerCode: null, qualificationPaths: [],
      entitlementGeneration: 7, source: 'policy',
    }));
    mocks.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'reserve_guest_rate_limit') {
        return { data: true, error: null };
      }
      if (name === 'account_prepare_checkout') {
        return { data: { checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, status: 'pending_payment' }, error: null };
      }
      if (name === 'begin_stripe_checkout') {
        return {
          data: {
            state: 'ready',
            checkout_session_id: CHECKOUT_ID,
            order_id: ORDER_ID,
            currency: 'MYR',
            amount_sen: 5000,
            provider_payment_id: null,
          },
          error: null,
        };
      }
      if (name === 'complete_stripe_checkout') {
        if (serviceWriteError) return { data: null, error: serviceWriteError };
        return {
          data: {
            state: 'created',
            provider_payment_id: args?.p_provider_payment_id ?? 'cs_test_1',
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });
    mocks.from.mockImplementation((table: string) => {
      if (table === 'users') return queryResult({
        tier: 'phone_verified',
        kyc_status: 'not_started',
        phone_verified_at: '2026-08-17T01:00:00.000Z',
      });
      if (table === 'carts') return queryResult({ id: CART_ID });
      if (table === 'cart_items') return queryResult([cartItemRow, ...additionalCartItemRows]);
      if (table === 'products') return queryResult([{
        id: PRODUCT_ID,
        outlet_id: productOutletId,
        vendor_id: VENDOR_ID,
        name: 'Test activity',
        cover_url: null,
        base_price: productBasePrice,
        requires_booking: productRequiresBooking,
      }], productLookupError);
      if (table === 'outlet_offers') return queryResult(outletOfferRows);
      if (table === 'vouchers') return queryResult(voucherRows);
      throw new Error(`unexpected table ${table}`);
    });
    mocks.serviceFrom.mockImplementation(() => queryResult({ id: CHECKOUT_ID }, serviceWriteError));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('creates an opaque requires-action simulator session without exposing its secret', async () => {
    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({
      checkout_session_id: CHECKOUT_ID,
      order_id: ORDER_ID,
      simulatorUrl: `/customer/checkout/simulator/${CHECKOUT_ID}`,
    });
    expect(JSON.stringify(body)).not.toContain('local-simulator-secret');
    expect(mocks.serviceFrom).toHaveBeenCalledWith('payments');
    expect(mocks.serviceFrom).toHaveBeenCalledWith('checkout_sessions');
    expect(mocks.stripeCreate).not.toHaveBeenCalled();
  });

  it('reserves the full wallet balance before ordinary wallet checkout can be finalized', async () => {
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'reserve_guest_rate_limit') return { data: true, error: null };
      if (name === 'account_prepare_checkout') return { data: { checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, status: 'pending_payment' }, error: null };
      if (name === 'reserve_wallet_split_checkout') return { data: { wallet_amount_sen: 5000, external_amount_sen: 0, status: 'reserved' }, error: null };
      return { data: null, error: null };
    });

    const response = await POST(walletRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('reserve_wallet_split_checkout', { p_checkout_session_id: CHECKOUT_ID });
    expect(body.data).toMatchObject({ walletAmountSen: 5000, externalAmountSen: 0 });
  });

  it('does not create an underfunded ordinary wallet order and releases its reservation', async () => {
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'reserve_guest_rate_limit') return { data: true, error: null };
      if (name === 'account_prepare_checkout') return { data: { checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, status: 'pending_payment' }, error: null };
      if (name === 'reserve_wallet_split_checkout') return { data: { wallet_amount_sen: 1000, external_amount_sen: 4000, status: 'reserved' }, error: null };
      return { data: { status: 'failed' }, error: null };
    });

    const response = await POST(walletRequest());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'WALLET_INSUFFICIENT' } });
    expect(mocks.rpc).toHaveBeenCalledWith('finalize_checkout', expect.objectContaining({
      p_checkout_session_id: CHECKOUT_ID,
      p_outcome: 'failed',
    }));
    expect(mocks.stripeCreate).not.toHaveBeenCalled();
  });

  it('starts a Stripe card session for the full order total', async () => {
    mocks.stripeCreate.mockResolvedValue({ id: 'cs_test_1', url: 'https://checkout.stripe.test/cs_test_1' });

    const response = await POST(new Request('http://localhost/api/checkout/prepare', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({ paymentMethod: 'stripe_card', idempotencyKey: 'stripe-checkout-key-123456' }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({ checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, stripeUrl: 'https://checkout.stripe.test/cs_test_1' });
    expect(mocks.stripeCreate).toHaveBeenCalledWith(expect.objectContaining({
      expires_at: expect.any(Number),
      line_items: [expect.objectContaining({ price_data: expect.objectContaining({ currency: 'myr', unit_amount: 5000 }) })],
      metadata: expect.objectContaining({ checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, payment_kind: 'order' }),
      success_url: 'http://localhost:3000/customer/checkout/success?stripe_session_id={CHECKOUT_SESSION_ID}',
    }), { idempotencyKey: `stripe-checkout:${CHECKOUT_ID}` });
    expect(mocks.rpc).toHaveBeenCalledWith('begin_stripe_checkout', { p_checkout_session_id: CHECKOUT_ID });
    expect(mocks.rpc).toHaveBeenCalledWith('complete_stripe_checkout', { p_checkout_session_id: CHECKOUT_ID, p_provider_payment_id: 'cs_test_1' });
  });

  it('does not expose a Stripe URL when the payment reference cannot be persisted', async () => {
    serviceWriteError = new Error('database unavailable');
    mocks.stripeCreate.mockResolvedValue({ id: 'cs_test_unattached', url: 'https://checkout.stripe.test/cs_test_unattached' });

    const response = await POST(new Request('http://localhost/api/checkout/prepare', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({ paymentMethod: 'stripe_card', idempotencyKey: 'stripe-write-failure-key-123456' }),
    }));
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toMatchObject({ error: { code: 'PAYMENT_SESSION_PERSIST_FAILED' } });
    expect(body.data).toBeNull();
    expect(body.data?.stripeUrl).toBeUndefined();
  });

  it('charges only the external remainder to Stripe for a wallet split', async () => {
    mocks.stripeCreate.mockResolvedValue({ id: 'cs_test_2', url: 'https://checkout.stripe.test/cs_test_2' });
    mocks.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'reserve_guest_rate_limit') return { data: true, error: null };
      if (name === 'account_prepare_checkout') return { data: { checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, status: 'pending_payment' }, error: null };
      if (name === 'reserve_wallet_split_checkout') return { data: { wallet_amount_sen: 2000, external_amount_sen: 3000, status: 'reserved' }, error: null };
      if (name === 'begin_stripe_checkout') {
        return {
          data: { state: 'ready', checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, currency: 'MYR', amount_sen: 3000, provider_payment_id: null },
          error: null,
        };
      }
      if (name === 'complete_stripe_checkout') {
        return { data: { state: 'created', provider_payment_id: args?.p_provider_payment_id ?? 'cs_test_2' }, error: null };
      }
      return { data: null, error: null };
    });

    const response = await POST(new Request('http://localhost/api/checkout/prepare', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({ paymentMethod: 'wallet_split', idempotencyKey: 'split-checkout-key-123456' }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('account_prepare_checkout', expect.objectContaining({ p_payment_method: 'wallet_split' }));
    expect(mocks.stripeCreate).toHaveBeenCalledWith(expect.objectContaining({
      expires_at: expect.any(Number),
      line_items: [expect.objectContaining({ price_data: expect.objectContaining({ unit_amount: 3000 }) })],
    }), { idempotencyKey: `stripe-checkout:${CHECKOUT_ID}` });
    expect(body.data).toMatchObject({ walletAmountSen: 2000, externalAmountSen: 3000, stripeUrl: 'https://checkout.stripe.test/cs_test_2' });
  });

  it('prepares a multi-outlet product with the outlet selected on the cart row', async () => {
    productOutletId = null;
    outletOfferRows = [{ product_id: PRODUCT_ID, outlet_id: OUTLET_ID, price: 37.5, status: 'active' }];
    mocks.unitPrice.mockImplementation((activity: { price: number }) => activity.price);

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.unitPrice).toHaveBeenCalledWith(expect.objectContaining({ price: 37.5 }), VARIANT_ID, 1, expect.any(Date), [PRODUCT_ID]);
    expect(mocks.cartTotals).toHaveBeenCalledWith(
      [expect.objectContaining({ activityId: PRODUCT_ID, priceOverride: 37.5 })],
      expect.any(Array),
      [],
    );
    expect(mocks.rpc).toHaveBeenCalledWith('account_prepare_checkout', expect.objectContaining({
      p_lines: [expect.objectContaining({ outlet_id: OUTLET_ID, unit_price: 37.5, line_total: 37.5 })],
    }));
  });

  it('prices the same shared product independently for each selected outlet', async () => {
    productOutletId = null;
    additionalCartItemRows = [{
      id: OTHER_CART_ITEM_ID,
      variant_id: VARIANT_ID,
      slot_id: null,
      outlet_id: OTHER_OUTLET_ID,
      quantity: 1,
      nights: 1,
      stay_details: null,
      product_variants: { id: VARIANT_ID, product_id: PRODUCT_ID, name: 'Standard' },
      booking_slots: null,
    }];
    outletOfferRows = [
      { product_id: PRODUCT_ID, outlet_id: OUTLET_ID, price: 37.5, status: 'active' },
      { product_id: PRODUCT_ID, outlet_id: OTHER_OUTLET_ID, price: 62, status: 'active' },
    ];
    mocks.unitPrice.mockImplementation((activity: { price: number }) => activity.price);
    mocks.cartTotals.mockImplementation((items: { priceOverride?: number; qty: number }[]) => {
      const subtotal = items.reduce((sum, item) => sum + (item.priceOverride ?? 0) * item.qty, 0);
      return { subtotal, discount: 0, total: subtotal, vouchers: [] };
    });

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('account_prepare_checkout', expect.objectContaining({
      p_subtotal: 99.5,
      p_lines: expect.arrayContaining([
        expect.objectContaining({ cart_item_id: CART_ITEM_ID, outlet_id: OUTLET_ID, unit_price: 37.5, line_total: 37.5 }),
        expect.objectContaining({ cart_item_id: OTHER_CART_ITEM_ID, outlet_id: OTHER_OUTLET_ID, unit_price: 62, line_total: 62 }),
      ]),
    }));
  });

  it('matches real cart pricing and the server quote for a selected outlet', async () => {
    const real = await vi.importActual<typeof import('@/backend/core/helpers')>('@/backend/core/helpers');
    productOutletId = null;
    outletOfferRows = [{product_id:PRODUCT_ID,outlet_id:OUTLET_ID,price:37.5,status:'active'}];
    const activity = {id:PRODUCT_ID,outletId:OTHER_OUTLET_ID,vendorId:VENDOR_ID,price:10,variants:[{id:VARIANT_ID,label:'Standard',priceDelta:2.5}],offers:[{outletId:OUTLET_ID,price:37.5,status:'active'},{outletId:OTHER_OUTLET_ID,price:10,status:'active'}]} as import('@/backend/core/types').Activity;
    mocks.getActivities.mockResolvedValue([activity]);
    mocks.unitPrice.mockImplementation(real.unitPrice);
    mocks.cartTotals.mockImplementation(real.cartTotals);
    const item = {activityId:PRODUCT_ID,variantId:VARIANT_ID,outletId:OUTLET_ID,qty:1};
    expect(real.resolveCartLinePrice(activity,item,{now:new Date(),productIds:[PRODUCT_ID]})).toEqual({available:true,unitPrice:40});
    expect((await POST(request())).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('account_prepare_checkout',expect.objectContaining({p_subtotal:40,p_lines:[expect.objectContaining({outlet_id:OUTLET_ID,unit_price:40,line_total:40})]}));
  });

  it('rejects a shared product when the selected outlet has no active offer', async () => {
    productOutletId = null;

    const response = await POST(request());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'CART_ITEM_UNAVAILABLE' } });
    expect(mocks.rpc).not.toHaveBeenCalledWith('account_prepare_checkout', expect.anything());
  });

  it('does not use another outlet product price for this cart line', async () => {
    productOutletId = OTHER_OUTLET_ID;

    const response = await POST(request());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'CART_ITEM_UNAVAILABLE' } });
    expect(mocks.rpc).not.toHaveBeenCalledWith('account_prepare_checkout', expect.anything());
  });

  it('keeps vendor and outlet voucher scope when checkout recalculates the discount', async () => {
    voucherRows = [{
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      code: 'OUTLET10',
      name: 'Outlet offer',
      voucher_type: 'percent',
      discount_value: 10,
      min_spend: 0,
      max_uses: null,
      uses_count: 0,
      valid_until: null,
      product_id: null,
      vendor_id: VENDOR_ID,
      outlet_id: OUTLET_ID,
      buy_quantity: null,
      free_quantity: null,
    }];
    mocks.cartTotals.mockImplementation((_items, _activities, [voucher]) => {
      const isScoped = voucher?.vendorId === VENDOR_ID && voucher?.outletId === OUTLET_ID;
      return { subtotal: 50, discount: isScoped ? 5 : 50, total: isScoped ? 45 : 0, vouchers: [] };
    });

    const response = await POST(request('tng_ewallet_simulator', ['OUTLET10']));

    expect(response.status).toBe(200);
    expect(mocks.cartTotals).toHaveBeenCalledWith(
      expect.any(Array),
      expect.any(Array),
      [expect.objectContaining({ vendorId: VENDOR_ID, outletId: OUTLET_ID })],
    );
    expect(mocks.rpc).toHaveBeenCalledWith('account_prepare_checkout', expect.objectContaining({
      p_discount: 5,
      p_total: 45,
    }));
  });

  const voucherLookup = (code: string, rest: Record<string, unknown> = {}) => ({
    id: `id-${code}`, code, name: null, voucher_type: 'fixed', discount_value: 5, min_spend: 0, max_uses: null, uses_count: 0,
    valid_until: null, product_id: null, vendor_id: VENDOR_ID, outlet_id: null, buy_quantity: null, free_quantity: null, platform_cap: null, ...rest,
  });

  it('sends every voucher to the database in one request', async () => {
    voucherRows = [voucherLookup('PLAT', { vendor_id: null, platform_cap: 10, discount_value: 10 }), voucherLookup('OUTLET10')];
    mocks.cartTotals.mockReturnValue({ subtotal: 50, discount: 15, total: 35, vouchers: [] });

    const response = await POST(request('tng_ewallet_simulator', ['PLAT', ' outlet10 ', 'plat']));

    expect(response.status).toBe(200);
    expect(mocks.from.mock.calls.filter(([table]) => table === 'vouchers')).toHaveLength(1);
    expect(mocks.cartTotals).toHaveBeenCalledWith(expect.any(Array), expect.any(Array), [
      expect.objectContaining({ code: 'PLAT', platformCap: 10 }),
      expect.objectContaining({ code: 'OUTLET10', vendorId: VENDOR_ID }),
    ]);
    const args = mocks.rpc.mock.calls.find(([name]) => name === 'account_prepare_checkout')?.[1];
    expect(args).toMatchObject({ p_voucher_code: 'OUTLET10,PLAT', p_discount: 15, p_total: 35 });
    expect(args).not.toHaveProperty('p_claim_id');
  });

  it('sends no voucher code when none is used', async () => {
    expect((await POST(request())).status).toBe(200);
    expect(mocks.from).not.toHaveBeenCalledWith('vouchers');
    expect(mocks.rpc).toHaveBeenCalledWith('account_prepare_checkout', expect.objectContaining({ p_voucher_code: null }));
  });

  it('refuses the whole checkout when one voucher is unavailable', async () => {
    voucherRows = [voucherLookup('OUTLET10')];

    const response = await POST(request('tng_ewallet_simulator', ['OUTLET10', 'PLAT']));

    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe('VOUCHER_NOT_AVAILABLE');
    expect(mocks.rpc).not.toHaveBeenCalledWith('account_prepare_checkout', expect.anything());
  });

  it.each([
    ['duplicate', 'VOUCHER_COMBINATION_INVALID'],
    ['coversOrder', 'VOUCHER_COVERS_ORDER'],
    ['minSpend', 'VOUCHER_MINIMUM_SPEND'],
    ['usedUp', 'VOUCHER_LIMIT_REACHED'],
    ['expired', 'VOUCHER_EXPIRED'],
    ['noItems', 'VOUCHER_PRODUCT_NOT_APPLICABLE'],
    ['unavailable', 'VOUCHER_NOT_AVAILABLE'],
  ])('refuses a voucher with the problem %s', async (problem, code) => {
    voucherRows = [voucherLookup('OUTLET10')];
    mocks.cartTotals.mockReturnValue({ subtotal: 50, discount: 0, total: 50, vouchers: [{ voucher: {}, discount: 0, problem: { code: problem } }] });

    const response = await POST(request('tng_ewallet_simulator', ['OUTLET10']));

    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe(code);
    expect(mocks.rpc).not.toHaveBeenCalledWith('account_prepare_checkout', expect.anything());
  });

  it('prepares a booking with a slot when the bookable product has no variant', async () => {
    productRequiresBooking = true;
    cartItemRow = {
      id: CART_ITEM_ID,
      variant_id: null,
      slot_id: '99999999-9999-4999-8999-999999999999',
      outlet_id: OUTLET_ID,
      quantity: 1,
      nights: 1,
      stay_details: null,
      product_variants: null,
      booking_slots: {
        id: '99999999-9999-4999-8999-999999999999',
        product_id: PRODUCT_ID,
        outlet_id: OUTLET_ID,
        starts_at: '2026-09-21T01:00:00.000Z',
        price_override: null,
      },
    };
    mocks.cartTotals.mockReturnValue({ subtotal: 30, discount: 0, total: 30, vouchers: [] });
    mocks.unitPrice.mockReturnValue(30);

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.simulatorUrl).toBe(`/customer/checkout/simulator/${CHECKOUT_ID}`);
    expect(mocks.rpc).toHaveBeenCalledWith('account_prepare_checkout', expect.objectContaining({
      p_lines: [expect.objectContaining({
        product_id: PRODUCT_ID,
        variant_id: null,
        variant_name: null,
        slot_id: '99999999-9999-4999-8999-999999999999',
        unit_price: 30,
      })],
    }));
  });

  it('returns a JSON conflict when a booking cart line no longer has an available slot', async () => {
    productRequiresBooking = true;

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body).toEqual({
      error: {
        code: 'CART_ITEM_UNAVAILABLE',
        message: 'One or more cart items are no longer available. Refresh your cart and try again.',
      },
    });
    expect(mocks.rpc).not.toHaveBeenCalledWith('account_prepare_checkout', expect.anything());
  });

  it('returns a service error when product availability cannot be checked', async () => {
    productLookupError = { message: 'database unavailable' };

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.error.code).toBe('PRODUCT_LOOKUP_FAILED');
    expect(mocks.rpc).not.toHaveBeenCalledWith('account_prepare_checkout', expect.anything());
  });

  it.each([['', 'CONTACT_EMAIL_REQUIRED'], ['invalid-email', 'CONTACT_EMAIL_INVALID']])('identifies invalid contact email before reserving stock or creating a payment: %s', async (email, code) => {
    const response = await POST(new Request('http://localhost/api/checkout/prepare', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({ paymentMethod: 'ewallet', paymentProvider: 'tng_ewallet_simulator', idempotencyKey: 'checkout-contact-test-123456', contact: { email } }),
    }));
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(getCheckoutErrorCode(body.error)).toBe(code);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('fails closed when simulator configuration is unavailable', async () => {
    vi.stubEnv('PAYMENT_SIMULATOR_MODE', 'disabled');

    const response = await POST(request());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'PAYMENT_SIMULATOR_UNAVAILABLE' },
    });
    expect(mocks.rpc).not.toHaveBeenCalledWith('account_prepare_checkout', expect.anything());
  });

  it('rejects a provider that does not belong to the selected method', async () => {
    const response = await POST(request('bank_transfer_simulator'));

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'PAYMENT_PROVIDER_MISMATCH' },
    });
    expect(mocks.rpc).not.toHaveBeenCalledWith('account_prepare_checkout', expect.anything());
  });

  it('rejects an empty selectedKeys array instead of selecting the entire cart', async () => {
    const response = await POST(new Request('http://localhost/api/checkout/prepare', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({
        selectedKeys: [],
        paymentMethod: 'ewallet',
        paymentProvider: 'tng_ewallet_simulator',
        idempotencyKey: 'checkout-empty-selected-123456',
      }),
    }));

    expect(response.status).toBe(422);
    expect(mocks.rpc).not.toHaveBeenCalledWith('account_prepare_checkout', expect.anything());
  });

  it('rejects a non-booking product carrying a slot_id', async () => {
    productRequiresBooking = false;
    cartItemRow = {
      ...cartItemRow,
      slot_id: '99999999-9999-4999-8999-999999999999',
      booking_slots: {
        id: '99999999-9999-4999-8999-999999999999',
        product_id: PRODUCT_ID,
        outlet_id: OUTLET_ID,
        starts_at: '2026-09-21T01:00:00.000Z',
        price_override: null,
      },
    };

    const response = await POST(request());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'CART_ITEM_UNAVAILABLE' } });
    expect(mocks.rpc).not.toHaveBeenCalledWith('account_prepare_checkout', expect.anything());
  });

  it('allows a cross-outlet offer and quotes with its outlet_offers price', async () => {
    productOutletId = OTHER_OUTLET_ID;
    outletOfferRows = [{ product_id: PRODUCT_ID, outlet_id: OUTLET_ID, price: 42.5, status: 'active' }];
    mocks.unitPrice.mockImplementation((activity: { price: number }) => activity.price);
    mocks.cartTotals.mockReturnValue({ subtotal: 42.5, discount: 0, total: 42.5, vouchers: [] });

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.unitPrice).toHaveBeenCalledWith(expect.objectContaining({ price: 42.5 }), VARIANT_ID, 1, expect.any(Date), [PRODUCT_ID]);
    expect(mocks.rpc).toHaveBeenCalledWith('account_prepare_checkout', expect.objectContaining({
      p_total: 42.5,
      p_lines: [expect.objectContaining({ outlet_id: OUTLET_ID, unit_price: 42.5 })],
    }));
  });

  it('409s with CHECKOUT_PRICE_CHANGED when expectedTotalRm differs from the authoritative total', async () => {
    const response = await POST(new Request('http://localhost/api/checkout/prepare', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({
        expectedTotalRm: 40,
        paymentMethod: 'ewallet',
        paymentProvider: 'tng_ewallet_simulator',
        idempotencyKey: 'checkout-price-drift-123456',
      }),
    }));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: 'CHECKOUT_PRICE_CHANGED',
        authoritativeTotalRm: 50,
      },
    });
    expect(mocks.rpc).not.toHaveBeenCalledWith('account_prepare_checkout', expect.anything());
  });

  it('changes p_request_hash when cart item quantity changes even with the same selectedKeys and idempotencyKey', async () => {
    const bodyForSingle = {
      selectedKeys: [`cart-item:${CART_ITEM_ID}`],
      paymentMethod: 'ewallet',
      paymentProvider: 'tng_ewallet_simulator',
      idempotencyKey: 'checkout-qty-hash-123456',
    };
    cartItemRow = { ...cartItemRow, quantity: 1 };
    const first = await POST(new Request('http://localhost/api/checkout/prepare', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify(bodyForSingle),
    }));
    expect(first.status).toBe(200);
    const firstHash = mocks.rpc.mock.calls.find(([name]) => name === 'account_prepare_checkout')?.[1]?.p_request_hash;

    mocks.rpc.mockClear();
    cartItemRow = { ...cartItemRow, quantity: 2 };
    mocks.cartTotals.mockReturnValue({ subtotal: 100, discount: 0, total: 100, vouchers: [] });
    const second = await POST(new Request('http://localhost/api/checkout/prepare', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify(bodyForSingle),
    }));
    expect(second.status).toBe(200);
    const secondHash = mocks.rpc.mock.calls.find(([name]) => name === 'account_prepare_checkout')?.[1]?.p_request_hash;

    expect(firstHash).toBeTruthy();
    expect(secondHash).toBeTruthy();
    expect(secondHash).not.toBe(firstHash);
  });
});
