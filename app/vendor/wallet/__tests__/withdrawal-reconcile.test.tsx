import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  findElements,
  installTestDom,
  TestEvent,
  type TestDocument,
  type TestElement,
} from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  getWalletBuckets: vi.fn(),
  getMyActiveWithdrawals: vi.fn(),
  getMyWithdrawalById: vi.fn(),
  getWalletTransactions: vi.fn(),
  getVendorWalletTransactionPage: vi.fn(),
  currentUser: { id: 'vendor-user-1', role: 'vendor_owner' },
  t: (key: string) => key,
}));

vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a>,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mocks.t, i18n: { language: 'en', resolvedLanguage: 'en' } }),
}));
vi.mock('@/components/providers/auth', () => ({
  useAuth: () => ({ currentUser: mocks.currentUser }),
}));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ isEventVendor: false }),
}));
vi.mock('@/backend/domains/commerce', () => ({
  getWalletBuckets: mocks.getWalletBuckets,
  getMyActiveWithdrawals: mocks.getMyActiveWithdrawals,
  getMyWithdrawalById: mocks.getMyWithdrawalById,
  getWalletTransactions: mocks.getWalletTransactions,
  getVendorWalletTransactionPage: mocks.getVendorWalletTransactionPage,
}));
vi.mock('@/components/vendor/vendor-settlement-panel', () => ({ VendorSettlementPanel: () => null }));
vi.mock('@/components/vendor/vendor-page-header', () => ({
  VendorPageHeader: ({ title, actions }: { title: string; actions: React.ReactNode }) => (
    <div><h1>{title}</h1>{actions}</div>
  ),
}));
vi.mock('@/components/vendor/vendor-primitives', () => ({
  UnderlineTabs: () => null,
  VendorSlideOver: ({ open, children }: { open: boolean; children: React.ReactNode }) => (
    open ? <div>{children}</div> : null
  ),
}));

import VendorWalletPage from '../page';

let document: TestDocument;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import('react-dom/client'));
});

beforeEach(() => {
  vi.clearAllMocks();
  const storageMap = new Map<string, string>();
  Object.assign(window, {
    sessionStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => storageMap.set(k, v),
      removeItem: (k: string) => storageMap.delete(k),
    },
  });
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.getWalletBuckets.mockResolvedValue({ topup: 0, earnings: 250, pendingEarnings: 0 });
  mocks.getMyActiveWithdrawals.mockResolvedValue([]);
  mocks.getWalletTransactions.mockResolvedValue([]);
  mocks.getVendorWalletTransactionPage.mockResolvedValue({
    transactions: [],
    pageSize: 25,
    totalCount: 0,
    hasMore: false,
    nextCursor: null,
  });
  mocks.getMyWithdrawalById.mockResolvedValue(null);
  mocks.fetch.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/wallet/destinations') {
      return Response.json({
        data: {
          destinations: [
            {
              id: 'dest-1',
              type: 'bank_account',
              provider: 'stripe_connect',
              displayLabel: 'Maybank •••• 1234',
              status: 'verified',
              isDefault: true,
              cooldownUntil: null,
            },
          ],
          capabilities: {
            bank_account: { enabled: true, provider: 'stripe_connect' },
            e_wallet: { enabled: true, provider: 'tng_direct_credit' },
          },
          tngIdentity: { maskedPhone: '+60••••3951' },
        },
      });
    }
    if (url.startsWith('/api/wallet/withdrawals/history')) {
      return Response.json({ data: { requests: [], hasMore: false, nextCursor: null, totalCount: 0 } });
    }
    if (url.startsWith('/api/wallet/summary')) {
      return Response.json({ data: { canWithdraw: true, reason: null, minAmountRm: 50, feeRm: 0 } });
    }
    return Response.json({ error: { message: 'Temporary error' } }, { status: 503 });
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.removeChild(container);
  vi.unstubAllGlobals();
});

describe('VendorWalletPage withdrawal reconciliation', () => {
  it('reconciles uncertain 5xx withdrawal submission via getMyWithdrawalById without rolling a fresh requestId', async () => {
    mocks.getMyWithdrawalById.mockResolvedValueOnce({
      id: 'req-1',
      userId: 'vendor-user-1',
      amount: 100,
      status: 'pending',
      createdAt: '2026-12-14T10:00:00Z',
    });

    await act(async () => {
      root.render(<VendorWalletPage />);
    });
    await act(flush);

    const openBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.withdrawFunds'))[0];
    await act(async () => {
      openBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
    });

    const withdrawAllBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.withdrawAll'))[0];
    await act(async () => {
      withdrawAllBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
    });

    const form = findElements(container, (el) => el.tagName === 'FORM')[0];
    await act(async () => {
      form.dispatchEvent(new TestEvent('submit', { bubbles: true }));
    });
    await act(flush);

    expect(mocks.getMyWithdrawalById).toHaveBeenCalledTimes(1);
    const submitCall = mocks.fetch.mock.calls.find(([url]) => String(url) === '/api/wallet/withdrawals');
    const submittedBody = JSON.parse(String((submitCall?.[1] as RequestInit).body)) as { requestId: string };
    expect(mocks.getMyWithdrawalById).toHaveBeenCalledWith('vendor-user-1', submittedBody.requestId, expect.anything());
  });

  it('locks amount and destination and keeps the same requestId when 5xx reconciliation stays uncertain', async () => {
    mocks.getMyWithdrawalById.mockResolvedValue(null);

    await act(async () => {
      root.render(<VendorWalletPage />);
    });
    await act(flush);

    const openBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.withdrawFunds'))[0];
    await act(async () => {
      openBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
    });

    const withdrawAllBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.withdrawAll'))[0];
    await act(async () => {
      withdrawAllBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
    });

    const form = findElements(container, (el) => el.tagName === 'FORM')[0];
    await act(async () => {
      form.dispatchEvent(new TestEvent('submit', { bubbles: true }));
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1600)));
    await act(flush);

    expect(container.textContent).toContain('ui.wallet.withdrawalOutcomeUnknown');
    expect(container.textContent).toContain('ui.wallet.retrySameWithdrawal');
    const amountInput = findElements(container, (el) => el.getAttribute('id') === 'withdrawal-amount')[0];
    const destSelect = findElements(container, (el) => el.getAttribute('id') === 'payout-destination')[0];
    expect(amountInput.disabled).toBe(true);
    expect(destSelect.disabled).toBe(true);

    const firstCall = mocks.fetch.mock.calls.find(([url]) => String(url) === '/api/wallet/withdrawals');
    const firstBody = JSON.parse(String((firstCall?.[1] as RequestInit).body)) as { requestId: string };

    await act(async () => {
      form.dispatchEvent(new TestEvent('submit', { bubbles: true }));
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1600)));
    await act(flush);

    const withdrawalCalls = mocks.fetch.mock.calls.filter(([url]) => String(url) === '/api/wallet/withdrawals');
    expect(withdrawalCalls).toHaveLength(2);
    const secondBody = JSON.parse(String((withdrawalCalls[1]?.[1] as RequestInit).body)) as { requestId: string };
    expect(secondBody.requestId).toBe(firstBody.requestId);
  });

  it('uses dynamic summary thresholds, paginated history with ?from=vendor, and initiates Stripe onboarding with returnPath=/vendor/wallet without exposing route strings', async () => {
    mocks.getMyActiveWithdrawals.mockResolvedValue([]);
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/wallet/destinations') {
        return Response.json({ data: { destinations: [] } });
      }
      if (url.startsWith('/api/wallet/withdrawals/history')) {
        return Response.json({
          data: {
            requests: [
              { id: 'wd-hist-1', userId: 'vendor-user-1', amount: 80, destination: 'Maybank •••• 1234', status: 'paid', createdAt: '2026-12-01T00:00:00Z' },
            ],
            hasMore: false,
            nextCursor: null,
            totalCount: 1,
          },
        });
      }
      if (url === '/api/wallet/summary') {
        return Response.json({
          data: {
            topupSen: 0,
            earningsSen: 25000,
            pendingEarningsSen: 0,
            reservedEarningsSen: 0,
            withdrawnEarningsSen: 0,
            minimumWithdrawalSen: 3000,
            dualApprovalThresholdSen: 30000,
            canWithdraw: false,
            blockerCode: 'payout_destination_required',
            nextAction: 'complete_payout_setup',
            destinationSummary: null,
            lastProviderCheckAt: null,
          },
        });
      }
      if (url === '/api/stripe/connect-status') {
        return Response.json({ data: { accountId: null, payoutStatus: 'unlinked' } });
      }
      if (url === '/api/stripe/connect-onboard' && init?.method === 'POST') {
        return Response.json({ url: 'https://connect.stripe.test/express-setup' });
      }
      return Response.json({});
    });

    await act(async () => {
      root.render(<VendorWalletPage />);
    });
    await act(flush);

    expect(container.textContent).toContain('RM');
    expect(container.textContent).not.toContain('/vendor/wallet');
    expect(container.textContent).not.toContain('/customer/wallet');
    const receiptLink = findElements(container, (el) => el.tagName === 'A' && el.getAttribute('href') === '/customer/wallet/withdrawals/wd-hist-1?from=vendor')[0];
    expect(receiptLink).toBeDefined();

    const setupBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.setupWithdrawals'))[0];
    expect(setupBtn).toBeDefined();
    await act(async () => {
      setupBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
    });
    await act(flush);

    expect(mocks.fetch).toHaveBeenCalledWith(
      '/api/stripe/connect-onboard',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ returnPath: '/vendor/wallet' }),
      }),
    );
  });
});
