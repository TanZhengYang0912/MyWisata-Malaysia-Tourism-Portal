import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import enAdmin from '@/app/i18n/locales/en/admin.json';
import {
  findElements,
  installTestDom,
  TestEvent,
  type TestDocument,
  type TestElement,
} from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  fetch: vi.fn(),
  prompt: vi.fn(),
}));

const stableT = (key: string) => {
  const cleanKey = key.replace(/^admin:/, '');
  const resolved = cleanKey.split('.').reduce<unknown>((val, part) => (
    val && typeof val === 'object' ? (val as Record<string, unknown>)[part] : undefined
  ), enAdmin);
  return typeof resolved === 'string' ? resolved : key;
};
const stableI18n = { resolvedLanguage: 'en', language: 'en', exists: () => false };

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: stableT,
    i18n: stableI18n,
  }),
}));

vi.mock('@/components/providers/app-dialog', () => ({
  useAppDialog: () => ({ confirm: mocks.confirm, prompt: mocks.prompt }),
}));

vi.mock('@/hooks/use-visible-review-refresh', () => ({
  useVisibleReviewRefresh: () => ({ hasRefreshError: false, refresh: vi.fn() }),
}));

import AdminRefundsPage from '../page';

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
  mocks.confirm.mockResolvedValue(true);
  globalThis.fetch = mocks.fetch as unknown as typeof fetch;
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
});

function refundPayload(overrides: Record<string, unknown>) {
  return {
    data: {
      refunds: [{
        id: 'refund-1',
        orderId: 'order-1',
        orderNumber: 'MYL-1001',
        amountRm: 40,
        reason: 'Customer cancelled',
        reasonCode: 'schedule_change',
        evidence: { version: 'v1', items: [] },
        status: 'pending',
        provider: 'platform',
        method: 'wallet_split',
        providerRefundId: null,
        manualReference: null,
        walletTopupSen: 1500,
        walletEarningsSen: 2500,
        externalAmountSen: 0,
        failureCode: null,
        failureMessage: null,
        attemptCount: 0,
        createdAt: '2026-12-14T10:00:00Z',
        updatedAt: '2026-12-14T10:00:00Z',
        ...overrides,
      }],
      total: 1,
      totalPages: 1,
      page: 1,
      summary: { pendingCount: 1, pendingValue: 40, processedCount: 0, failedCount: 0 },
    },
  };
}

describe('AdminRefundsPage manual reference rules', () => {
  it('sends no money when the admin cancels the confirmation', async () => {
    mocks.confirm.mockResolvedValue(false);
    mocks.fetch.mockImplementation(async () => new Response(JSON.stringify(refundPayload({})), { status: 200 }));
    container = document.createElement('div');
    root = createRoot(container as unknown as Element);
    await act(async () => { root.render(<AdminRefundsPage />); await settle(); });
    const approve = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.trim() === enAdmin.refunds.actions.approve)[0];
    await act(async () => { approve.dispatchEvent(new TestEvent('click', { bubbles: true })); await settle(); });
    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(mocks.fetch.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toBe(false);
  });

  it('approves full-wallet wallet_split refund (provider platform, externalAmountSen 0) without prompting for manualReference', async () => {
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/admin/refunds?')) {
        return new Response(JSON.stringify(refundPayload({})), { status: 200 });
      }
      if (url === '/api/admin/refunds/refund-1' && init?.method === 'POST') {
        return new Response(JSON.stringify({ data: { status: 'processed' } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    container = document.createElement('div');
    root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(<AdminRefundsPage />);
      await settle();
    });

    expect(container.textContent).toContain(enAdmin.refunds.providers.mylawatanWallet);

    const approveBtn = findElements(container, (el) =>
      el.tagName === 'BUTTON' && el.textContent.trim() === enAdmin.refunds.actions.approve,
    )[0];
    expect(approveBtn).toBeDefined();

    await act(async () => {
      approveBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    expect(mocks.prompt).not.toHaveBeenCalled();
    const postCall = mocks.fetch.mock.calls.find(([url, init]) =>
      String(url) === '/api/admin/refunds/refund-1' && (init as RequestInit | undefined)?.method === 'POST',
    );
    expect(postCall).toBeDefined();
    expect(JSON.parse(String((postCall![1] as RequestInit).body))).toEqual({
      action: 'approve',
      evidenceVersion: 'v1',
    });
  });

  it('still prompts for manualReference when wallet_split has external ToyyibPay portion', async () => {
    mocks.prompt.mockResolvedValue('FPX-REF-12345');
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/admin/refunds?')) {
        return new Response(JSON.stringify(refundPayload({
          provider: 'toyyibpay',
          method: 'wallet_split',
          amountRm: 100,
          walletTopupSen: 2000,
          walletEarningsSen: 0,
          externalAmountSen: 8000,
        })), { status: 200 });
      }
      if (url === '/api/admin/refunds/refund-1' && init?.method === 'POST') {
        return new Response(JSON.stringify({ data: { status: 'processed' } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    container = document.createElement('div');
    root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(<AdminRefundsPage />);
      await settle();
    });

    const approveBtn = findElements(container, (el) =>
      el.tagName === 'BUTTON' && el.textContent.trim() === enAdmin.refunds.actions.approve,
    )[0];
    await act(async () => {
      approveBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    expect(mocks.prompt).toHaveBeenCalledWith(enAdmin.refunds.manualReferencePrompt);
    const postCall = mocks.fetch.mock.calls.find(([url, init]) =>
      String(url) === '/api/admin/refunds/refund-1' && (init as RequestInit | undefined)?.method === 'POST',
    );
    expect(JSON.parse(String((postCall![1] as RequestInit).body))).toEqual({
      action: 'approve',
      evidenceVersion: 'v1',
      manualReference: 'FPX-REF-12345',
    });
  });

  it('shows collected goods and will not approve them without a reason', async () => {
    mocks.prompt.mockResolvedValueOnce('no').mockResolvedValueOnce('Food was spoiled');
    mocks.fetch.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => new Response(JSON.stringify(
      init?.method === 'POST' ? { data: { status: 'processed' } }
        : refundPayload({ collected: [{ name: 'Kaya Toast', quantity: 2, vendor: 'Flow', collectedAt: '2026-12-26T01:00:00Z' }] }),
    ), { status: 200 }));
    container = document.createElement('div');
    root = createRoot(container as unknown as Element);
    await act(async () => { root.render(<AdminRefundsPage />); await settle(); });
    expect(container.textContent).toContain('2 × Kaya Toast · Flow');
    expect(container.textContent).toContain(enAdmin.eventOperations.collected);
    const approve = async () => {
      const button = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.trim() === enAdmin.refunds.actions.approve)[0];
      await act(async () => { button.dispatchEvent(new TestEvent('click', { bubbles: true })); await settle(); });
    };
    const posts = () => mocks.fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST');
    await approve();
    expect(mocks.prompt).toHaveBeenCalledWith(enAdmin.eventOperations.collectedRefundNote);
    expect(posts()).toHaveLength(0);
    await approve();
    expect(JSON.parse(String((posts()[0][1] as RequestInit).body))).toEqual({ action: 'approve', evidenceVersion: 'v1', note: 'Food was spoiled' });
  });
});
