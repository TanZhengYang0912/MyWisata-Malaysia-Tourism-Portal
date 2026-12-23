import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installTestDom, type TestDocument, type TestElement } from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  push: vi.fn(),
  readOutlets: vi.fn(async () => []),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'ord-1' }),
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a>,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en', resolvedLanguage: 'en' } }),
}));
vi.mock('@/backend/domains/catalogue', () => ({
  getDiscoveryOutletsByIds: mocks.readOutlets,
}));
vi.mock('@/components/providers/auth', () => ({
  useAuth: () => ({ currentUser: { id: 'user-1', role: 'customer', email: 'buyer@example.com' } }),
}));
vi.mock('@/components/providers/support-chat', () => ({
  useSupportChat: () => ({ selectChat: vi.fn() }),
}));
vi.mock('@/components/shared/back-link', () => ({
  BackLink: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/customer/customer-page-shell', () => ({
  CustomerPageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CustomerPageTitle: ({ title, description, actions }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode }) => <header><h1>{title}</h1>{description}{actions}</header>,
}));
vi.mock('@/components/customer/my-pass-dialog', () => ({ MyPassTrigger: () => null }));
vi.mock('@/components/customer/hold-countdown', () => ({ HoldCountdown: () => null }));
vi.mock('@/components/customer/refund-request-dialog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/customer/refund-request-dialog')>();
  return { ...actual, RefundRequestDialog: () => null };
});
vi.mock('@/app/customer/orders/[id]/order-pickup-qr-codes', () => ({ OrderPickupQrCodes: () => null }));

import OrderDetailPage from '../page';

let document: TestDocument;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;

function orderPayload(status: 'PENDING_PAYMENT' | 'PAID') {
  return {
    data: {
      order: {
        id: 'ord-1',
        displayId: 'ORD-001',
        status,
        createdAt: '2026-12-14T00:00:00Z',
        subtotal: 50,
        discount: 0,
        total: 50,
        paymentMethod: 'bank_transfer',
        items: [
          {
            activityId: 'act-1',
            activityName: 'Batik Class',
            variantLabel: 'Standard',
            unitPrice: 50,
            qty: 1,
            outletId: 'out-1',
          },
        ],
      },
      bookings: [],
      refundStatus: null,
      refundStatusUnavailable: false,
    },
  };
}

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import('react-dom/client'));
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal('fetch', mocks.fetch);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.removeChild(container);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('OrderDetailPage bounded settlement polling', () => {
  it('polls silently while payment is processing until order settles to PAID', async () => {
    let orderChecks = 0;
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/customer/orders/ord-1') {
        orderChecks += 1;
        return Response.json(orderPayload(orderChecks >= 2 ? 'PAID' : 'PENDING_PAYMENT'));
      }
      if (url === '/api/customer/orders/ord-1/payment-session') {
        return Response.json({ data: { canResume: false, reason: 'processing' }, error: null });
      }
      return Response.json({ data: {} });
    });

    await act(async () => {
      root.render(<OrderDetailPage />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain('ui.orders.paymentProcessing');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });

    expect(orderChecks).toBeGreaterThanOrEqual(2);
    expect(container.textContent).not.toContain('ui.orders.paymentProcessing');
    expect(container.textContent).toContain('ui.actions.requestRefund');
  });

  it('caps background polling attempts when payment stays pending', async () => {
    let orderChecks = 0;
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/customer/orders/ord-1') {
        orderChecks += 1;
        return Response.json(orderPayload('PENDING_PAYMENT'));
      }
      if (url === '/api/customer/orders/ord-1/payment-session') {
        return Response.json({ data: { canResume: false, reason: 'processing' }, error: null });
      }
      return Response.json({ data: {} });
    });

    await act(async () => {
      root.render(<OrderDetailPage />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });

    // 1 initial load + max 6 bounded poll retries
    expect(orderChecks).toBe(7);
  });

  it('renders ready state and completes zero-external wallet_split orders directly via finalize', async () => {
    let finalized = false;
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/customer/orders/ord-1') {
        return Response.json(orderPayload(finalized ? 'PAID' : 'PENDING_PAYMENT'));
      }
      if (url === '/api/customer/orders/ord-1/payment-session') {
        return Response.json({
          data: {
            canResume: true,
            provider: 'platform_wallet',
            checkoutSessionId: 'chk-wallet-1',
            expiresAt: '2026-12-14T01:00:00Z',
            serverNow: '2026-12-14T00:45:00Z',
          },
          error: null,
        });
      }
      if (url === '/api/checkout/finalize' && init?.method === 'POST') {
        finalized = true;
        return Response.json({ data: { ok: true } });
      }
      return Response.json({ data: {} });
    });

    await act(async () => {
      root.render(<OrderDetailPage />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const { findElements, TestEvent } = await import('@/components/shared/__tests__/render-test-dom');
    const walletPayBtn = findElements(container, (el) =>
      el.tagName === 'BUTTON' && el.textContent.includes('ui.orders.completeWalletPayment'),
    )[0];
    expect(walletPayBtn).toBeDefined();

    await act(async () => {
      walletPayBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.fetch).toHaveBeenCalledWith(
      '/api/checkout/finalize',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ checkoutSessionId: 'chk-wallet-1', outcome: 'succeeded' }),
      }),
    );
    expect(container.textContent).toContain('ui.actions.requestRefund');
  });

  it('reads only the outlets of the order lines and bookings', async () => {
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) !== '/api/customer/orders/ord-1') return Response.json({ data: {} });
      const payload = orderPayload('PAID');
      return Response.json({ data: { ...payload.data, bookings: [{ id: 'b-1', orderId: 'ord-1', activityId: 'act-1', activityName: 'Batik Class', outletId: 'out-2', qty: 1, status: 'confirmed', qrCode: '' }] } });
    });

    await act(async () => {
      root.render(<OrderDetailPage />);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(mocks.readOutlets.mock.calls).toEqual([[['out-1', 'out-2']]]);
  });
});
