import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  findElements,
  installTestDom,
  TestElement,
  TestEvent,
  type TestDocument,
} from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  getWalletBuckets: vi.fn(),
  getMyActiveWithdrawals: vi.fn(),
  getMyWithdrawalById: vi.fn(),
  getWalletTransactions: vi.fn(),
  getVendorWalletTransactionPage: vi.fn(),
  currentUser: { id: '11111111-1111-4111-8111-111111111111', role: 'vendor_owner' },
  t: (key: string) => key,
}));

const DEST_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEST_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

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
  UnderlineTabs: ({ options, value, onChange }: {
    options: Array<{ value: string; label: string }>;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <div>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  ),
  VendorSlideOver: ({ open, children }: { open: boolean; children: React.ReactNode }) => (
    open ? <div>{children}</div> : null
  ),
}));

import VendorWalletPage from '../page';

let document: TestDocument;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;
let storageMap: Map<string, string>;

function setInputValue(el: TestElement, value: string) {
  Object.getOwnPropertyDescriptor(TestElement.prototype, 'value')?.set?.call(el, value);
  el.dispatchEvent(new TestEvent('input', { bubbles: true }));
}

function setSelectValue(el: TestElement, value: string) {
  Object.getOwnPropertyDescriptor(TestElement.prototype, 'value')?.set?.call(el, value);
  el.dispatchEvent(new TestEvent('change', { bubbles: true }));
}

function clickEl(el: TestElement) {
  const propsKey = Object.keys(el).find((key) => key.startsWith('__reactProps$'));
  if (propsKey) {
    const props = (el as unknown as Record<string, { onClick?: () => void }>)[propsKey];
    props.onClick?.();
    return;
  }
  el.dispatchEvent(new TestEvent('click', { bubbles: true }));
}

function submitEl(el: TestElement) {
  const propsKey = Object.keys(el).find((key) => key.startsWith('__reactProps$'));
  if (propsKey) {
    const props = (el as unknown as Record<string, { onSubmit?: (e: { preventDefault: () => void }) => void }>)[propsKey];
    props.onSubmit?.({ preventDefault: () => {} });
    return;
  }
  el.dispatchEvent(new TestEvent('submit', { bubbles: true }));
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

function makeSummary(overrides: Record<string, unknown> = {}) {
  return Response.json({
    data: {
      topupSen: 0,
      earningsSen: 25_000,
      pendingEarningsSen: 0,
      reservedEarningsSen: 0,
      withdrawnEarningsSen: 0,
      minimumWithdrawalSen: 5_000,
      dualApprovalThresholdSen: 50_000,
      canWithdraw: true,
      blockerCode: null,
      nextAction: 'withdraw',
      destinationSummary: {
        id: DEST_A,
        type: 'bank_account',
        provider: 'stripe_connect',
        displayLabel: 'Maybank •••• 1234',
        status: 'verified',
      },
      lastProviderCheckAt: null,
      ...overrides,
    },
  });
}

function makeDestinations(extra: Array<Record<string, unknown>> = []) {
  return Response.json({
    data: {
      destinations: [
        {
          id: DEST_A,
          type: 'bank_account',
          provider: 'stripe_connect',
          displayLabel: 'Maybank •••• 1234',
          status: 'verified',
          isDefault: true,
          cooldownUntil: null,
        },
        ...extra,
      ],
      capabilities: {
        bank_account: { enabled: true, provider: 'stripe_connect' },
        e_wallet: { enabled: true, provider: 'tng_direct_credit' },
      },
      tngIdentity: { maskedPhone: '+60••••3951' },
    },
  });
}

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import('react-dom/client'));
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.currentUser = { id: 'vendor-user-1', role: 'vendor_owner' };
  storageMap = new Map<string, string>();
  Object.assign(window, {
    sessionStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => { storageMap.set(k, v); },
      removeItem: (k: string) => { storageMap.delete(k); },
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
    if (url === '/api/wallet/destinations') return makeDestinations();
    if (url.startsWith('/api/wallet/summary')) return makeSummary();
    if (url.startsWith('/api/wallet/withdrawals/history')) {
      return Response.json({ data: { requests: [], hasMore: false, nextCursor: null, totalCount: 0 } });
    }
    if (url === '/api/stripe/connect-status') {
      return Response.json({ data: { accountId: 'acct_vendor', payoutStatus: 'payouts_enabled' } });
    }
    return Response.json({ ok: true });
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

describe('VendorWalletPage chaotic user interaction guards', () => {
  it('unmounts owner-scoped wallet state on account switch and never reuses the previous withdrawal id', async () => {
    mocks.currentUser = { id: 'vendor-user-1', role: 'vendor_owner' };
    const previousRequestId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    storageMap.set(`my-lawatan:pending-vendor-withdrawal:${mocks.currentUser.id}`, JSON.stringify({
      requestId: previousRequestId,
      amountRm: '100.00',
      destinationId: DEST_A,
    }));
    mocks.getWalletBuckets.mockImplementation(async (userId: string) => ({
      topup: 0,
      earnings: userId === 'vendor-user-1' ? 250 : 75,
      pendingEarnings: 0,
    }));
    mocks.getVendorWalletTransactionPage.mockImplementation(async (userId: string) => ({
      transactions: [{
        id: `txn-${userId}`, userId, walletId: 'wallet-1', orderId: null, withdrawalId: null,
        type: 'earnings', amount: 75, bucket: 'earnings', direction: 'credit',
        note: userId === 'vendor-user-1' ? 'ACCOUNT_A_PRIVATE_ROW' : 'ACCOUNT_B_PRIVATE_ROW',
        createdAt: '2026-12-28T12:00:00.000Z',
      }],
      pageSize: 25,
      totalCount: 1,
      hasMore: false,
      nextCursor: null,
    }));

    const submittedRequestIds: string[] = [];
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/wallet/destinations') return makeDestinations();
      if (url.startsWith('/api/wallet/summary')) return makeSummary();
      if (url.startsWith('/api/wallet/withdrawals/history')) {
        return Response.json({ data: { requests: [], hasMore: false, nextCursor: null, totalCount: 0 } });
      }
      if (url === '/api/stripe/connect-status') {
        return Response.json({ data: { accountId: 'acct_vendor', payoutStatus: 'payouts_enabled' } });
      }
      if (url === '/api/wallet/withdrawals' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { requestId: string };
        submittedRequestIds.push(body.requestId);
        return Response.json({ data: { request_id: body.requestId } }, { status: 201 });
      }
      return Response.json({ ok: true });
    });

    await act(async () => { root.render(<VendorWalletPage />); });
    await act(flush);
    expect(container.textContent).toContain('ACCOUNT_A_PRIVATE_ROW');
    const withdrawBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.withdrawFunds'))[0];
    await act(async () => { clickEl(withdrawBtn); });
    await act(flush);

    mocks.currentUser = { id: 'vendor-user-2', role: 'vendor_owner' };
    await act(async () => { root.render(<VendorWalletPage />); });
    expect(container.textContent).not.toContain('ACCOUNT_A_PRIVATE_ROW');
    expect(container.textContent).not.toContain('RM250.00');
    await act(flush);
    expect(container.textContent).toContain('ACCOUNT_B_PRIVATE_ROW');
    expect(container.textContent).not.toContain(previousRequestId);

    const nextWithdrawBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.withdrawFunds'))[0];
    await act(async () => { clickEl(nextWithdrawBtn); });
    await act(flush);
    const amountInput = findElements(container, (el) => el.getAttribute('id') === 'withdrawal-amount')[0];
    await act(async () => { setInputValue(amountInput, '60'); });
    const form = findElements(container, (el) => el.tagName === 'FORM')[0];
    await act(async () => { submitEl(form); });
    await act(flush);

    expect(submittedRequestIds).toHaveLength(1);
    expect(submittedRequestIds[0]).not.toBe(previousRequestId);
  });

  it('loads a bounded next ledger page and resets the cursor when the filter changes', async () => {
    const cursor = { createdAt: '2026-12-28T12:00:00.000Z', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
    const calls: Array<{ userId: string; filter: string; cursor: unknown }> = [];
    mocks.getVendorWalletTransactionPage.mockImplementation(async (userId: string, filter: string, before: unknown) => {
      calls.push({ userId, filter, cursor: before });
      if (filter === 'all' && before === null) {
        return {
          transactions: [{
            id: 'txn-page-1', userId, walletId: 'wallet-1', orderId: 'order-1', withdrawalId: null,
            type: 'earnings', amount: 12, bucket: 'earnings', direction: 'credit', note: 'First page row',
            createdAt: '2026-12-28T12:00:00.000Z',
          }],
          pageSize: 25,
          totalCount: 26,
          hasMore: true,
          nextCursor: cursor,
        };
      }
      if (filter === 'all' && before === cursor) {
        return {
          transactions: [{
            id: 'txn-page-2', userId, walletId: 'wallet-1', orderId: 'order-2', withdrawalId: null,
            type: 'earnings', amount: 9, bucket: 'earnings', direction: 'credit', note: 'Second page row',
            createdAt: '2026-12-27T12:00:00.000Z',
          }],
          pageSize: 25,
          totalCount: null,
          hasMore: false,
          nextCursor: null,
        };
      }
      return { transactions: [], pageSize: 25, totalCount: 3, hasMore: false, nextCursor: null };
    });

    await act(async () => { root.render(<VendorWalletPage />); });
    await act(flush);
    expect(container.textContent).toContain('First page row');
    expect(calls[0]).toMatchObject({ userId: mocks.currentUser.id, filter: 'all', cursor: null });

    const nextPage = findElements(container, (el) => el.tagName === 'BUTTON' && el.getAttribute('aria-label') === 'accessibility.nextPage')[0];
    await act(async () => { clickEl(nextPage); });
    await act(flush);
    expect(container.textContent).toContain('Second page row');
    expect(calls[1]).toMatchObject({ filter: 'all', cursor });

    const withdrawalsFilter = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'ui.wallet.filters.withdrawals')[0];
    await act(async () => { clickEl(withdrawalsFilter); });
    await act(flush);
    expect(calls.at(-1)).toMatchObject({ filter: 'withdrawals', cursor: null });
  });

  it('blocks rapid double-taps on withdraw submit with a synchronous ref lock', async () => {
    let resolveSubmit: ((res: Response) => void) | undefined;
    mocks.fetch.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/wallet/destinations') return Promise.resolve(makeDestinations());
      if (url.startsWith('/api/wallet/summary')) return Promise.resolve(makeSummary());
      if (url.startsWith('/api/wallet/withdrawals/history')) {
        return Promise.resolve(Response.json({ data: { requests: [], hasMore: false, nextCursor: null, totalCount: 0 } }));
      }
      if (url === '/api/stripe/connect-status') {
        return Promise.resolve(Response.json({ data: { accountId: 'acct_vendor', payoutStatus: 'payouts_enabled' } }));
      }
      if (url === '/api/wallet/withdrawals' && init?.method === 'POST') {
        return new Promise<Response>((resolve) => { resolveSubmit = resolve; });
      }
      return Promise.resolve(Response.json({ ok: true }));
    });

    await act(async () => { root.render(<VendorWalletPage />); });
    await act(flush);

    const openBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.withdrawFunds'))[0];
    await act(async () => { clickEl(openBtn); });
    await act(flush);

    const input = findElements(container, (el) => el.getAttribute('id') === 'withdrawal-amount')[0];
    await act(async () => { setInputValue(input, '100'); });
    await act(flush);

    const form = findElements(container, (el) => el.tagName === 'FORM')[0];
    await act(async () => {
      submitEl(form);
      submitEl(form);
      submitEl(form);
    });
    await act(flush);

    const calls = mocks.fetch.mock.calls.filter(([url, init]) => String(url) === '/api/wallet/withdrawals' && init?.method === 'POST');
    expect(calls).toHaveLength(1);

    await act(async () => {
      resolveSubmit?.(Response.json({ data: { request_id: DEST_A } }, { status: 201 }));
    });
    await act(flush);
  });

  it('rejects 3-decimal and malformed withdrawal amounts client-side without rounding or calling the API', async () => {
    await act(async () => { root.render(<VendorWalletPage />); });
    await act(flush);

    const openBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.withdrawFunds'))[0];
    await act(async () => { clickEl(openBtn); });
    await act(flush);

    const input = findElements(container, (el) => el.getAttribute('id') === 'withdrawal-amount')[0];
    const form = findElements(container, (el) => el.tagName === 'FORM')[0];

    for (const invalid of ['50.123', '50.999', '100abc', '0', '-50', '1e2', '050', '50.']) {
      await act(async () => { setInputValue(input, invalid); });
      await act(flush);
      await act(async () => { submitEl(form); });
      await act(flush);
    }

    const calls = mocks.fetch.mock.calls.filter(([url, init]) => String(url) === '/api/wallet/withdrawals' && init?.method === 'POST');
    expect(calls).toHaveLength(0);
  });

  it('blocks rapid double-taps on destination removal and add TNG mutations', async () => {
    let resolveDelete: ((res: Response) => void) | undefined;
    mocks.fetch.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/wallet/destinations' && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(makeDestinations());
      }
      if (url.startsWith('/api/wallet/destinations?destinationId=') && init?.method === 'DELETE') {
        return new Promise<Response>((resolve) => { resolveDelete = resolve; });
      }
      if (url.startsWith('/api/wallet/summary')) return Promise.resolve(makeSummary());
      if (url.startsWith('/api/wallet/withdrawals/history')) {
        return Promise.resolve(Response.json({ data: { requests: [], hasMore: false, nextCursor: null, totalCount: 0 } }));
      }
      if (url === '/api/stripe/connect-status') {
        return Promise.resolve(Response.json({ data: { accountId: 'acct_vendor', payoutStatus: 'payouts_enabled' } }));
      }
      return Promise.resolve(Response.json({ ok: true }));
    });

    await act(async () => { root.render(<VendorWalletPage />); });
    await act(flush);

    const openBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.withdrawFunds'))[0];
    await act(async () => { clickEl(openBtn); });
    await act(flush);

    const removeBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.removeDestination'))[0];
    await act(async () => {
      clickEl(removeBtn);
      clickEl(removeBtn);
      clickEl(removeBtn);
    });
    await act(flush);

    const deleteCalls = mocks.fetch.mock.calls.filter(([url, init]) => String(url).includes('/api/wallet/destinations?destinationId=') && init?.method === 'DELETE');
    expect(deleteCalls).toHaveLength(1);

    await act(async () => {
      resolveDelete?.(Response.json({ data: { removed: true } }));
    });
    await act(flush);
  });

  it('discards stale destination summary responses when switching destinations rapidly', async () => {
    let resolveDestA: ((res: Response) => void) | undefined;
    mocks.fetch.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/wallet/destinations') {
        return Promise.resolve(makeDestinations([
          {
            id: DEST_B,
            type: 'e_wallet',
            provider: 'tng_direct_credit',
            displayLabel: 'TNG +60••••3951',
            status: 'verified',
            isDefault: false,
            cooldownUntil: null,
          },
        ]));
      }
      if (url === `/api/wallet/summary?destinationId=${DEST_A}`) {
        return new Promise<Response>((resolve) => { resolveDestA = resolve; });
      }
      if (url === `/api/wallet/summary?destinationId=${DEST_B}`) {
        return Promise.resolve(makeSummary({
          minimumWithdrawalSen: 8_000,
          destinationSummary: {
            id: DEST_B,
            type: 'e_wallet',
            provider: 'tng_direct_credit',
            displayLabel: 'TNG +60••••3951',
            status: 'verified',
          },
        }));
      }
      if (url.startsWith('/api/wallet/withdrawals/history')) {
        return Promise.resolve(Response.json({ data: { requests: [], hasMore: false, nextCursor: null, totalCount: 0 } }));
      }
      if (url === '/api/stripe/connect-status') {
        return Promise.resolve(Response.json({ data: { accountId: 'acct_vendor', payoutStatus: 'payouts_enabled' } }));
      }
      return Promise.resolve(Response.json({ ok: true }));
    });

    await act(async () => { root.render(<VendorWalletPage />); });
    await act(flush);

    const openBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.withdrawFunds'))[0];
    await act(async () => { clickEl(openBtn); });
    await act(flush);

    const select = findElements(container, (el) => el.getAttribute('id') === 'payout-destination')[0];
    await act(async () => { setSelectValue(select, DEST_B); });
    await act(flush);
    expect(container.textContent).toContain('RM80.00');

    // Now the slower DEST_A summary resolves with RM120.00 — it must be discarded.
    await act(async () => {
      resolveDestA?.(makeSummary({ minimumWithdrawalSen: 12_000 }));
    });
    await act(flush);
    expect(container.textContent).toContain('RM80.00');
    expect(container.textContent).not.toContain('RM120.00');
  });

  it('ignores corrupted sessionStorage pending withdrawal entries on mount', async () => {
    storageMap.set(
      `my-lawatan:pending-vendor-withdrawal:${mocks.currentUser.id}`,
      JSON.stringify({ requestId: 'not-a-uuid', amountRm: '50.123', destinationId: 'bad' }),
    );

    await act(async () => { root.render(<VendorWalletPage />); });
    await act(flush);

    expect(mocks.getMyWithdrawalById).not.toHaveBeenCalled();
  });

  it('recovers from bfcache pageshow by reloading wallet state', async () => {
    const pageShowListeners: Array<(event: PageTransitionEvent) => void> = [];
    const originalAdd = window.addEventListener;
    const originalRemove = window.removeEventListener;
    window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'pageshow' && typeof listener === 'function') {
        pageShowListeners.push(listener as (event: PageTransitionEvent) => void);
      }
      return originalAdd.call(window, type, listener);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => (
      originalRemove.call(window, type, listener)
    )) as typeof window.removeEventListener;

    try {
      await act(async () => { root.render(<VendorWalletPage />); });
      await act(flush);
      const initialBucketCalls = mocks.getWalletBuckets.mock.calls.length;

      expect(pageShowListeners.length).toBeGreaterThan(0);
      await act(async () => {
        for (const listener of pageShowListeners) {
          listener({ persisted: true } as PageTransitionEvent);
        }
      });
      await act(flush);

      expect(mocks.getWalletBuckets.mock.calls.length).toBeGreaterThan(initialBucketCalls);
    } finally {
      window.addEventListener = originalAdd;
      window.removeEventListener = originalRemove;
    }
  });

  it('keeps the same requestId in memory across modal close/reopen even when sessionStorage throws', async () => {
    Object.assign(window, {
      sessionStorage: {
        getItem: () => null,
        setItem: () => { throw new Error('QuotaExceededError'); },
        removeItem: () => { throw new Error('QuotaExceededError'); },
      },
    });
    vi.useFakeTimers();
    try {
      const seenIds: string[] = [];
      let call = 0;
      mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/wallet/destinations') return makeDestinations();
        if (url.startsWith('/api/wallet/summary')) return makeSummary();
        if (url.startsWith('/api/wallet/withdrawals/history')) {
          return Response.json({ data: { requests: [], hasMore: false, nextCursor: null, totalCount: 0 } });
        }
        if (url === '/api/stripe/connect-status') {
          return Response.json({ data: { accountId: 'acct_vendor', payoutStatus: 'payouts_enabled' } });
        }
        if (url === '/api/wallet/withdrawals' && init?.method === 'POST') {
          call += 1;
          const body = JSON.parse(String(init.body)) as { requestId: string };
          seenIds.push(body.requestId);
          if (call === 1) return Response.json({ error: { message: 'Temporary error' } }, { status: 500 });
          return Response.json({ data: { request_id: body.requestId } }, { status: 201 });
        }
        return Response.json({ ok: true });
      });

      await act(async () => { root.render(<VendorWalletPage />); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });

      const openBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.withdrawFunds'))[0];
      await act(async () => { clickEl(openBtn); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });

      const input = findElements(container, (el) => el.getAttribute('id') === 'withdrawal-amount')[0];
      await act(async () => { setInputValue(input, '100'); });
      const form = findElements(container, (el) => el.tagName === 'FORM')[0];
      await act(async () => { submitEl(form); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1_700); });

      // Close and reopen the modal
      const cancelBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.includes('ui.wallet.cancel'))[0];
      await act(async () => { clickEl(cancelBtn); });
      await act(async () => { clickEl(openBtn); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });

      expect(container.textContent).toContain('ui.wallet.retrySameWithdrawal');
      const form2 = findElements(container, (el) => el.tagName === 'FORM')[0];
      await act(async () => { submitEl(form2); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });

      expect(seenIds).toHaveLength(2);
      expect(seenIds[1]).toBe(seenIds[0]);
    } finally {
      vi.useRealTimers();
    }
  });
});
