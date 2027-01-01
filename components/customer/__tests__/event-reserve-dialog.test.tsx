import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import enCustomer from '@/app/i18n/locales/en/customer.json';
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
  currentUser: {
    id: 'user-1',
    name: 'Aisyah',
    email: 'aisyah@example.com',
    phone: '+60177143951',
  } as { id: string; name?: string; email?: string; phone?: string } | null,
}));

const stableT = (key: string, opts?: Record<string, unknown> | string) => {
  const resolved = key.split('.').reduce<unknown>((val, part) => (
    val && typeof val === 'object' ? (val as Record<string, unknown>)[part] : undefined
  ), enCustomer);
  if (typeof resolved !== 'string') return typeof opts === 'string' ? opts : key;
  if (opts && typeof opts === 'object') {
    return Object.entries(opts).reduce((text, [k, v]) => text.replaceAll(`{{${k}}}`, String(v)), resolved);
  }
  return resolved;
};
const stableI18n = { resolvedLanguage: 'en', language: 'en' };

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => '/customer/events/camp-1',
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: stableT, i18n: stableI18n }),
}));
vi.mock('@/components/providers/auth', () => ({
  useAuth: () => ({ currentUser: mocks.currentUser }),
}));
vi.mock('@/components/customer/use-customer-capability-gate', () => ({
  useCustomerCapabilityGate: () => Object.assign(() => true, { handleResponse: async () => false }),
}));
vi.mock('@/components/profile/international-phone-input', () => ({
  InternationalPhoneInput: ({ id, value, onChange }: { id?: string; value: string; onChange: (val: string) => void }) => (
    <input
      id={id}
      value={value}
      onChange={(e) => onChange((e.target as unknown as { value: string }).value)}
    />
  ),
}));
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => (open ? <div role="dialog">{children}</div> : null),
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
}));
vi.mock('@/lib/checkout/payment-choices', () => ({
  TOYYIBPAY_SANDBOX: false,
  PAYMENT_CHOICES: [
    { id: 'stripe_card', labelKey: 'strictMigration.checkout.methods.stripeCard', icon: () => null, paymentMethod: 'stripe_card', paymentProvider: null, checkoutProvider: 'stripe' },
    { id: 'toyyibpay', labelKey: 'strictMigration.checkout.methods.toyyibpay', icon: () => null, paymentMethod: 'bank_transfer', paymentProvider: 'toyyibpay', checkoutProvider: 'toyyibpay' },
    { id: 'wallet', labelKey: 'strictMigration.checkout.methods.wallet', icon: () => null, paymentMethod: 'wallet', paymentProvider: null, checkoutProvider: 'platform_wallet' },
    { id: 'wallet_split', labelKey: 'strictMigration.checkout.methods.walletSplit', icon: () => null, paymentMethod: 'wallet_split', paymentProvider: null, checkoutProvider: 'stripe' },
  ],
}));

import { EventReserveButton } from '../event-reserve-dialog';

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
  globalThis.fetch = mocks.fetch as unknown as typeof fetch;
  mocks.currentUser = { id: 'user-1', name: 'Aisyah', email: 'aisyah@example.com', phone: '+60177143951' };
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
});

function setupDefaultFetch(overrides?: { walletTopupSen?: number; walletEarningsSen?: number }) {
  mocks.fetch.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/api/customer/event-reservations/availability')) {
      return new Response(JSON.stringify({
        data: {
          slots: [{ id: 'slot-1', startsAt: '14:00', endsAt: '15:00', remaining: 5 }],
          items: [{ id: 'listing-1', remaining: 5 }],
        },
      }), { status: 200 });
    }
    if (url === '/api/wallet/summary') {
      return new Response(JSON.stringify({
        data: {
          topupSen: overrides?.walletTopupSen ?? 1500,
          earningsSen: overrides?.walletEarningsSen ?? 0,
        },
      }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  });
}

async function openReserveDialog(price = 40) {
  container = document.createElement('div');
  (container as unknown as { querySelectorAll?: () => unknown[] }).querySelectorAll = () => [];
  (document as unknown as { querySelectorAll?: () => unknown[] }).querySelectorAll = () => [];
  root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(
      <EventReserveButton
        registrationId="reg-1"
        listingId="listing-1"
        itemName="Durian Platter"
        price={price}
        locationName="KLCC Hall"
        startsOn="2026-01-01"
        endsOn="2027-12-31"
        trigger={(open) => <button type="button" onClick={open}>Open</button>}
      />,
    );
    await settle();
  });
  const openBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'Open')[0];
  await act(async () => {
    openBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
    await settle();
  });
}

describe('EventReserveButton parity with Checkout UX', () => {
  it('loads wallet balance, disables insufficient wallet, and displays exact wallet_split breakdown', async () => {
    setupDefaultFetch({ walletTopupSen: 1500, walletEarningsSen: 0 });
    await openReserveDialog();

    expect(mocks.fetch).toHaveBeenCalledWith('/api/wallet/summary', expect.anything());
    expect(container.textContent).toContain('RM15.00');
    expect(container.textContent).toContain('RM25.00');

    const walletRadio = findElements(container, (el) =>
      el.tagName === 'BUTTON'
      && el.getAttribute('role') === 'radio'
      && el.textContent.includes(enCustomer.strictMigration.checkout.methods.wallet),
    )[0];
    expect(walletRadio?.disabled).toBe(true);

    const splitRadio = findElements(container, (el) =>
      el.tagName === 'BUTTON'
      && el.getAttribute('role') === 'radio'
      && el.textContent.includes(enCustomer.strictMigration.checkout.methods.walletSplit),
    )[0];
    expect(splitRadio?.disabled).toBe(false);
    await act(async () => {
      splitRadio.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });
    expect(container.textContent).toContain('Pay RM15.00 Wallet + RM25.00 Card');
  });

  it('prefills signed-in ToyyibPay phone and blocks submission upfront when phone is missing', async () => {
    mocks.currentUser = { id: 'user-1', name: 'Aisyah', email: 'aisyah@example.com' };
    setupDefaultFetch({ walletTopupSen: 0, walletEarningsSen: 0 });
    await openReserveDialog();

    const slotInput = findElements(container, (el) => el.tagName === 'INPUT' && el.type === 'radio')[0];
    expect(slotInput).toBeDefined();
    await act(async () => {
      slotInput.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    const toyyibRadio = findElements(container, (el) =>
      el.tagName === 'BUTTON'
      && el.getAttribute('role') === 'radio'
      && el.textContent.includes(enCustomer.strictMigration.checkout.methods.toyyibpay),
    )[0];
    await act(async () => {
      toyyibRadio.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    const submitBtn = findElements(container, (el) =>
      el.tagName === 'BUTTON' && el.textContent.includes('Pay RM'),
    )[0];
    await act(async () => {
      submitBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    const reservePosts = mocks.fetch.mock.calls.filter(([url]) => String(url) === '/api/customer/event-reservations');
    expect(reservePosts).toHaveLength(0);
    expect(container.textContent).toContain(enCustomer.checkoutErrors.CONTACT_PHONE_REQUIRED);
  });

  it('prefills signed-in phone onto the ToyyibPay contact payload when available on account', async () => {
    mocks.currentUser = { id: 'user-1', name: 'Aisyah', email: 'aisyah@example.com', phone: '+60177143951' };
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/customer/event-reservations/availability')) {
        return new Response(JSON.stringify({
          data: {
            slots: [{ id: 'slot-1', startsAt: '14:00', endsAt: '15:00', remaining: 5 }],
            items: [{ id: 'listing-1', remaining: 5 }],
          },
        }), { status: 200 });
      }
      if (url === '/api/wallet/summary') {
        return new Response(JSON.stringify({ data: { topupSen: 0, earningsSen: 0 } }), { status: 200 });
      }
      if (url === '/api/customer/event-reservations' && init?.method === 'POST') {
        return new Response(JSON.stringify({ error: { code: 'PAYMENT_SERVICE_UNAVAILABLE' } }), { status: 503 });
      }
      return new Response('{}', { status: 404 });
    });

    await openReserveDialog();
    const slotInput = findElements(container, (el) => el.tagName === 'INPUT' && el.type === 'radio')[0];
    await act(async () => {
      slotInput.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });
    const toyyibRadio = findElements(container, (el) =>
      el.tagName === 'BUTTON'
      && el.getAttribute('role') === 'radio'
      && el.textContent.includes(enCustomer.strictMigration.checkout.methods.toyyibpay),
    )[0];
    await act(async () => {
      toyyibRadio.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });
    const phoneInput = findElements(container, (el) => el.id === 'checkout-contact-phone')[0];
    expect(phoneInput?.value).toBe('+60177143951');

    const submitBtn = findElements(container, (el) =>
      el.tagName === 'BUTTON' && el.textContent.includes('Pay RM'),
    )[0];
    await act(async () => {
      submitBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    const reservePost = mocks.fetch.mock.calls.find(([url]) => String(url) === '/api/customer/event-reservations');
    expect(reservePost).toBeDefined();
    const body = JSON.parse(String((reservePost?.[1] as RequestInit).body));
    expect(body.contact).toEqual({ email: 'aisyah@example.com', phone: '+60177143951' });
  });

  it('says why a wallet split was refused, reads the wallet again and closes Pay', async () => {
    let walletReads = 0;
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/customer/event-reservations/availability')) {
        return new Response(JSON.stringify({
          data: {
            slots: [{ id: 'slot-1', startsAt: '14:00', endsAt: '15:00', remaining: 5 }],
            items: [{ id: 'listing-1', remaining: 5 }],
          },
        }), { status: 200 });
      }
      if (url === '/api/wallet/summary') {
        walletReads += 1;
        return new Response(JSON.stringify({ data: { topupSen: walletReads === 1 ? 1500 : 3900, earningsSen: 0 } }), { status: 200 });
      }
      if (url === '/api/customer/event-reservations' && init?.method === 'POST') {
        return new Response(JSON.stringify({ error: { code: 'PAYMENT_AMOUNT_TOO_LOW' } }), { status: 422 });
      }
      return new Response('{}', { status: 404 });
    });

    await openReserveDialog();
    const slotInput = findElements(container, (el) => el.tagName === 'INPUT' && el.type === 'radio')[0];
    await act(async () => {
      slotInput.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });
    const splitRadio = findElements(container, (el) =>
      el.tagName === 'BUTTON'
      && el.getAttribute('role') === 'radio'
      && el.textContent.includes(enCustomer.strictMigration.checkout.methods.walletSplit),
    )[0];
    await act(async () => {
      splitRadio.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });
    const payButton = () => findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('Pay RM'))[0];
    expect(payButton().disabled).toBe(false);
    await act(async () => {
      payButton().dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    expect(container.textContent).toContain(enCustomer.checkoutErrors.PAYMENT_AMOUNT_TOO_LOW);
    expect(walletReads).toBe(2);
    expect(container.textContent).toContain('Remaining card payment must be at least RM2.00.');
    expect(payButton().disabled).toBe(true);
  });

  it.each([
    ['stripeCard', 1.99, 'RM2.00'],
    ['toyyibpay', 0.99, 'RM1.00'],
  ] as const)('states the minimum of %s from the shared table', async (method, price, minimum) => {
    setupDefaultFetch();
    await openReserveDialog(price);
    const radio = findElements(container, (el) =>
      el.tagName === 'BUTTON'
      && el.getAttribute('role') === 'radio'
      && el.textContent.includes(enCustomer.strictMigration.checkout.methods[method]),
    )[0];
    await act(async () => {
      radio.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });
    expect(container.textContent).toContain(`This payment method needs at least ${minimum}.`);
  });

  it('allows cancelling an active hold inline on ACTIVE_CHECKOUT_EXISTS and clears blocker', async () => {
    const activeId = '55555555-5555-4555-8555-555555555555';
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/customer/event-reservations/availability')) {
        return new Response(JSON.stringify({
          data: {
            slots: [{ id: 'slot-1', startsAt: '14:00', endsAt: '15:00', remaining: 5 }],
            items: [{ id: 'listing-1', remaining: 5 }],
          },
        }), { status: 200 });
      }
      if (url === '/api/wallet/summary') {
        return new Response(JSON.stringify({ data: { topupSen: 0, earningsSen: 0 } }), { status: 200 });
      }
      if (url === '/api/customer/event-reservations' && init?.method === 'POST') {
        return new Response(JSON.stringify({ error: { code: 'ACTIVE_CHECKOUT_EXISTS', activeOrderId: activeId } }), { status: 409 });
      }
      if (url === `/api/customer/orders/${activeId}/payment-session?cancel=1` && init?.method === 'POST') {
        return new Response(JSON.stringify({ data: { canReviewCart: true } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    await openReserveDialog();
    const slotInput = findElements(container, (el) => el.tagName === 'INPUT' && el.type === 'radio')[0];
    expect(slotInput).toBeDefined();
    await act(async () => {
      slotInput.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });
    const submitBtn = findElements(container, (el) =>
      el.tagName === 'BUTTON' && el.textContent.includes('Pay RM'),
    )[0];
    await act(async () => {
      submitBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    const cancelHoldBtn = findElements(container, (el) =>
      el.tagName === 'BUTTON' && el.textContent.trim() === enCustomer.ui.checkout.cancelHoldAndRetry,
    )[0];
    expect(cancelHoldBtn).toBeDefined();

    await act(async () => {
      cancelHoldBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    expect(mocks.fetch).toHaveBeenCalledWith(
      `/api/customer/orders/${activeId}/payment-session?cancel=1`,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(container.textContent).toContain(enCustomer.ui.checkout.holdReleasedNotice);
  });
});

describe('EventReserveButton pickup date', () => {
  // The test DOM has no value tracking, so call the handler React attached.
  async function pickDate(value: string) {
    const input = findElements(container, (el) => el.tagName === 'INPUT' && (el.getAttribute('type') === 'date' || (el as unknown as { type?: string }).type === 'date'))[0];
    const props = Object.entries(input).find(([key]) => key.startsWith('__reactProps'))![1] as { onChange: (event: unknown) => void };
    await act(async () => {
      props.onChange({ target: { value } });
      await settle();
    });
  }
  const slots = (startsAt: string) => new Response(JSON.stringify({ data: {
    slots: [{ id: `slot-${startsAt}`, startsAt, endsAt: '20:00', remaining: 5 }], items: [{ id: 'listing-1', remaining: 5 }],
  } }), { status: 200 });

  it('drops the slots when the date leaves the event dates', async () => {
    setupDefaultFetch();
    await openReserveDialog();
    expect(container.textContent).toContain(enCustomer.ui.reserve.time);
    expect(container.textContent).not.toContain(enCustomer.ui.reserve.noSlots);

    await pickDate('2030-01-01');

    expect(container.textContent).toContain(enCustomer.ui.reserve.noSlots);
  });

  it('ignores a slower answer for a date that is no longer chosen', async () => {
    let answerFirst: (response: Response) => void = () => {};
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('date=2027-03-01')) return new Promise<Response>((resolve) => { answerFirst = resolve; });
      if (url.includes('date=2027-03-02')) return slots('16:00');
      if (url.includes('availability')) return slots('09:00');
      return new Response('{}', { status: 404 });
    });
    await openReserveDialog();

    await pickDate('2027-03-01');
    await pickDate('2027-03-02');
    await act(async () => { answerFirst(slots('11:00')); await settle(); });

    expect(container.textContent).toContain('4:00');
    expect(container.textContent).not.toContain('11:00');
  });
});
