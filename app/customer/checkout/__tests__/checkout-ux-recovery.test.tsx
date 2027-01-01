import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/app/i18n/locales/en/customer.json';
import {
  findElements,
  installTestDom,
  TestEvent,
  type TestDocument,
  type TestElement,
} from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  readOutlets: vi.fn(),
  cart: vi.fn(),
  currentUser: { id: 'user-1', name: 'Aisyah', email: 'aisyah@example.com', phone: '+60177143951' } as {
    id: string;
    name?: string;
    email?: string;
    phone?: string;
  } | null,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: mocks.replace }) }));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a>,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown> | string) => {
      const resolved = key.split('.').reduce<unknown>((value, part) => (
        value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined
      ), en);
      if (typeof resolved !== 'string') return typeof opts === 'string' ? opts : key;
      if (opts && typeof opts === 'object') {
        return Object.entries(opts).reduce(
          (text, [k, v]) => text.replaceAll(`{{${k}}}`, String(v)),
          resolved,
        );
      }
      return resolved;
    },
  }),
}));
vi.mock('@/components/providers/auth', () => ({
  useAuth: () => ({ currentUser: mocks.currentUser, capabilities: { checkout: { allowed: true } } }),
}));
vi.mock('@/components/providers/reference-currency', () => ({
  useReferenceCurrency: () => ({ currency: 'MYR', snapshot: { date: '2026-12-14' } }),
}));
vi.mock('@/components/shared/reference-price', () => ({
  ReferencePrice: ({ amountMYR }: { amountMYR: number }) => <span>RM {amountMYR.toFixed(2)}</span>,
}));
vi.mock('@/components/customer/use-customer-capability-gate', () => ({
  useCustomerCapabilityGate: () => Object.assign(() => true, { handleResponse: async () => false }),
}));
vi.mock('@/components/providers/cart', () => ({ useCart: () => mocks.cart() }));
vi.mock('@/backend/domains/catalogue', () => ({
  getDiscoveryOutletsByIds: (ids: string[]) => mocks.readOutlets(ids),
  getBookingSlots: async () => [],
  getVouchersByCodes: async () => [],
}));

import CheckoutPage from '../page';

let document: TestDocument;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import('react-dom/client'));
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.currentUser = { id: 'user-1', name: 'Aisyah', email: 'aisyah@example.com', phone: '+60177143951' };
  Object.assign(globalThis.window, { location: { search: '' } });
  mocks.readOutlets.mockResolvedValue([
    { id: 'outlet-1', name: 'KLCC Kopitiam', foodServiceModes: ['dine_in', 'takeaway'] },
  ]);
  mocks.cart.mockReturnValue({
    itemsLoading: false,
    selectedItems: [{ activityId: 'food-1', variantId: 'v1', outletId: 'outlet-1', qty: 1 }],
    selectedKeys: new Set(['food-1::v1']),
    activities: [{
      id: 'food-1',
      outletId: 'outlet-1',
      name: 'Nasi Lemak',
      categorySlug: 'food',
      price: 120,
      variants: [{ id: 'v1', label: 'Regular', priceDelta: 0, stock: 5 }],
      requiresBooking: false,
    }],
    totals: () => ({ subtotal: 120, discount: 0, total: 120, vouchers: [] }),
  });
  mocks.fetch.mockImplementation(async (input: RequestInfo | URL) => {
    if (String(input) === '/api/wallet/summary') {
      return Response.json({ data: { topupSen: 4500, earningsSen: 0 } });
    }
    return Response.json({ data: {} });
  });
  vi.stubGlobal('fetch', mocks.fetch);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.removeChild(container);
  vi.unstubAllGlobals();
});

describe('Checkout UX honest states & recovery', () => {
  it('shows a retry notice instead of false RM 0.00 insufficient balance when wallet summary fails', async () => {
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/wallet/summary') return Response.json({ error: 'down' }, { status: 503 });
      return Response.json({ data: {} });
    });

    await act(async () => { root.render(<CheckoutPage />); await settle(); });

    expect(container.textContent).toContain(en.ui.checkout.walletLoadFailed);
    expect(container.textContent).not.toContain(en.ui.checkout.walletInsufficient);
  });

  it('shows wallet_split breakdown and updates the CTA label', async () => {
    await act(async () => { root.render(<CheckoutPage />); await settle(); });

    expect(container.textContent).toContain('Wallet covers RM45.00 · Card pays RM75.00');
    const splitRadio = findElements(container, (n) => n.tagName === 'BUTTON' && n.getAttribute('role') === 'radio')
      .find((btn) => btn.textContent?.includes('Wallet first + card remainder'));
    expect(splitRadio).toBeTruthy();

    await act(async () => {
      splitRadio!.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    const payBtn = findElements(container, (n) => n.tagName === 'BUTTON').at(-1)!;
    expect(payBtn.textContent).toContain('Pay RM45.00 Wallet + RM75.00 Card');
  });

  it('reads only the outlets in the order', async () => {
    await act(async () => { root.render(<CheckoutPage />); await settle(); });

    expect(mocks.readOutlets.mock.calls).toEqual([[['outlet-1']]]);
  });

  it('shows loading, not a failure, while food outlets are still loading', async () => {
    mocks.readOutlets.mockReturnValue(new Promise(() => {}));

    await act(async () => { root.render(<CheckoutPage />); await settle(); });

    expect(container.textContent).toContain(en.ui.states.loading);
    expect(container.textContent).not.toContain(en.ui.checkout.outletsLoadFailed);
  });

  it('explains why Pay is blocked when food outlets fail to load and recovers via Reload options', async () => {
    mocks.readOutlets
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce([{ id: 'outlet-1', name: 'KLCC Kopitiam', foodServiceModes: ['dine_in', 'takeaway'] }]);

    await act(async () => { root.render(<CheckoutPage />); await settle(); });

    expect(container.textContent).toContain(en.ui.checkout.outletsLoadFailed);
    const reloadBtn = findElements(container, (n) => n.tagName === 'BUTTON' && n.textContent === en.ui.checkout.reloadFoodOptions)[0];
    expect(reloadBtn).toBeTruthy();

    await act(async () => {
      reloadBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    expect(container.textContent).toContain('KLCC Kopitiam');
    expect(container.textContent).toContain(en.ui.checkout.foodModes.dine_in);
  });

  it('offers hold release on cancelled Stripe return and unlocks the Pay button', async () => {
    const orderId = '11111111-1111-4111-8111-111111111111';
    mocks.cart.mockReturnValue({
      itemsLoading: false,
      selectedItems: [{ activityId: 'retail-1', variantId: 'v1', outletId: 'outlet-1', qty: 1 }],
      selectedKeys: new Set(['retail-1::v1']),
      activities: [{
        id: 'retail-1',
        outletId: 'outlet-1',
        name: 'Batik Tote',
        categorySlug: 'retail',
        price: 120,
        variants: [{ id: 'v1', label: 'Regular', priceDelta: 0, stock: 5 }],
        requiresBooking: false,
      }],
      totals: () => ({ subtotal: 120, discount: 0, total: 120, vouchers: [] }),
    });
    Object.assign(globalThis.window, { location: { search: '?stripe_cancelled=1' } });
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/wallet/summary') return Response.json({ data: { topupSen: 0, earningsSen: 0 } });
      if (url === '/api/customer/orders?status=PENDING_PAYMENT') return Response.json({ data: { orders: [{ id: orderId }] } });
      if (url === `/api/customer/orders/${orderId}/payment-session?cancel=1`) return Response.json({ data: { canReviewCart: true } });
      return Response.json({ data: {} });
    });

    await act(async () => { root.render(<CheckoutPage />); await settle(); });

    expect(container.textContent).toContain(en.ui.checkout.activeHoldTitle);
    const cancelBtn = findElements(container, (n) => n.tagName === 'BUTTON' && n.textContent === en.ui.checkout.cancelHoldAndRetry)[0];
    expect(cancelBtn).toBeTruthy();

    await act(async () => {
      cancelBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    expect(container.textContent).toContain(en.ui.checkout.holdReleasedNotice);
    const payBtn = findElements(container, (n) => n.tagName === 'BUTTON').at(-1)!;
    expect(payBtn.hasAttribute('disabled')).toBe(false);
  });

  it('says why a too small card part was refused, reads the wallet again and closes Pay', async () => {
    mocks.cart.mockReturnValue({
      itemsLoading: false,
      selectedItems: [{ activityId: 'retail-1', variantId: 'v1', outletId: 'outlet-1', qty: 1 }],
      selectedKeys: new Set(['retail-1::v1']),
      activities: [{
        id: 'retail-1', outletId: 'outlet-1', name: 'Batik Tote', categorySlug: 'retail', price: 120,
        variants: [{ id: 'v1', label: 'Regular', priceDelta: 0, stock: 5 }], requiresBooking: false,
      }],
      totals: () => ({ subtotal: 120, discount: 0, total: 120, vouchers: [] }),
    });
    // A refund reached the wallet after the page had read it, so the card would only have to pay RM1.
    const balances = [4500, 11900];
    let reads = 0;
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/wallet/summary') return Response.json({ data: { topupSen: balances[Math.min(reads++, 1)], earningsSen: 0 } });
      if (url === '/api/checkout/prepare') return Response.json({ data: null, error: { code: 'PAYMENT_AMOUNT_TOO_LOW', message: '' } }, { status: 422 });
      return Response.json({ data: {} });
    });
    const press = (match: (n: TestElement) => boolean) => act(async () => {
      findElements(container, match).at(-1)!.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });
    await act(async () => { root.render(<CheckoutPage />); await settle(); });
    await press((n) => n.getAttribute('role') === 'radio' && Boolean(n.textContent?.includes('Wallet first + card remainder')));
    expect(reads).toBe(1);
    await press((n) => n.tagName === 'BUTTON');

    expect(container.textContent).toContain('This amount is too small for this payment method. Choose another payment method.');
    expect(container.textContent).not.toContain(en.checkoutErrors.CHECKOUT_FAILED);
    expect(reads).toBe(2);
    expect(container.textContent).toContain('Remaining card payment must be at least RM2.00.');
    expect(findElements(container, (n) => n.tagName === 'BUTTON').at(-1)!.hasAttribute('disabled')).toBe(true);
  });
});
