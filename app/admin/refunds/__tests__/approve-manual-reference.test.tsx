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
  role: { current: 'staff' },
}));

const stableT = (key: string, options?: Record<string, unknown>) => {
  const cleanKey = key.replace(/^admin:/, '');
  const resolved = cleanKey.split('.').reduce<unknown>((val, part) => (
    val && typeof val === 'object' ? (val as Record<string, unknown>)[part] : undefined
  ), enAdmin);
  return typeof resolved === 'string' ? resolved.replace(/{{(\w+)}}/g, (match, name: string) => String(options?.[name] ?? match)) : key;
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

vi.mock('@/components/providers/auth', () => ({
  useAuth: () => ({ currentUser: { role: mocks.role.current } }),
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
  mocks.role.current = 'staff';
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
        canReject: true,
        lockedBy: null,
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

    expect(mocks.prompt).toHaveBeenCalledWith(enAdmin.refunds.manualReferencePrompt, '');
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

describe('AdminRefundsPage review lock', () => {
  const { actions } = enAdmin.refunds;
  const buttons = (label: string) => findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent.trim() === label);
  const posts = () => mocks.fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST');
  const loads = () => mocks.fetch.mock.calls.length - posts().length;
  const alertText = () => findElements(container, (el) => el.getAttribute('role') === 'alert').map((el) => el.textContent).join();

  async function open(refund: Record<string, unknown>, answer: () => Response | Promise<Response> = () => Response.json({ data: { status: 'pending' } })) {
    mocks.fetch.mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => (
      init?.method === 'POST' ? answer() : Response.json(refundPayload(refund))
    ));
    container = document.createElement('div');
    root = createRoot(container as unknown as Element);
    await act(async () => { root.render(<AdminRefundsPage />); await settle(); });
  }
  async function press(label: string) {
    await act(async () => { buttons(label)[0].dispatchEvent(new TestEvent('click', { bubbles: true })); await settle(); });
  }

  // Two of everything: the mobile card and the desktop row.
  it('shows who holds the refund instead of Approve and Reject', async () => {
    await open({ lockedBy: 'Aina', canReject: false });
    expect(container.textContent.split('Being handled by Aina')).toHaveLength(3);
    expect([actions.approve, actions.reject, actions.takeOver].map((label) => buttons(label).length)).toEqual([0, 0, 0]);
  });

  it('offers Take over only to a super admin and only on a held refund', async () => {
    mocks.role.current = 'super_admin';
    await open({ lockedBy: 'Aina', canReject: false });
    expect([actions.approve, actions.reject, actions.takeOver].map((label) => buttons(label).length)).toEqual([0, 0, 2]);
    await act(async () => { root.unmount(); });
    await open({});
    expect([actions.approve, actions.reject, actions.takeOver].map((label) => buttons(label).length)).toEqual([2, 2, 0]);
  });

  it('hides only Reject when the refund cannot be rejected', async () => {
    await open({ canReject: false });
    expect([actions.approve, actions.reject].map((label) => buttons(label).length)).toEqual([2, 0]);
  });

  it('posts the reason for a takeover and reloads', async () => {
    mocks.role.current = 'super_admin';
    mocks.prompt.mockResolvedValue('  The first admin is away ');
    await open({ lockedBy: 'Aina', canReject: false });
    await press(actions.takeOver);
    expect(mocks.prompt).toHaveBeenCalledWith(enAdmin.refunds.takeOverPrompt);
    expect(posts()).toHaveLength(1);
    expect(posts()[0][0]).toBe('/api/admin/refunds/refund-1');
    expect(JSON.parse(String((posts()[0][1] as RequestInit).body))).toEqual({ action: 'take_over', note: 'The first admin is away' });
    expect(loads()).toBe(2);
  });

  it('posts nothing for a cancelled or a 9 character reason', async () => {
    mocks.role.current = 'super_admin';
    mocks.prompt.mockResolvedValueOnce(null).mockResolvedValueOnce(' 123456789 ');
    await open({ lockedBy: 'Aina', canReject: false });
    await press(actions.takeOver);
    expect(alertText()).toBe('');
    await press(actions.takeOver);
    expect(alertText()).toBe(enAdmin.refunds.takeOverPrompt);
    expect(posts()).toHaveLength(0);
  });

  it('starts the manual reference prompt with the saved reference', async () => {
    mocks.prompt.mockResolvedValue(null);
    await open({ provider: 'toyyibpay', externalAmountSen: 4000, manualReference: 'FPX-REF-12345', canReject: false });
    await press(actions.approve);
    expect(mocks.prompt).toHaveBeenCalledWith(enAdmin.refunds.manualReferencePrompt, 'FPX-REF-12345');
  });

  it.each([409, 502, 503])('reloads after a review that failed with %i and keeps the answer on screen', async (status) => {
    await open({}, () => Response.json({ error: { message: 'Stripe refused this refund.' } }, { status }));
    await press(actions.approve);
    expect(loads()).toBe(2);
    expect(alertText()).toBe('Stripe refused this refund.');
  });

  it('reloads after a review whose answer was lost', async () => {
    await open({}, () => Promise.reject(new Error('Connection lost')));
    await press(actions.approve);
    expect(loads()).toBe(2);
    expect(alertText()).toBe('Connection lost');
  });
});
