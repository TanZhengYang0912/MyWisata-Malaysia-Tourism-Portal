import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import enAdmin from '@/app/i18n/locales/en/admin.json';
import {
  findElements,
  installTestDom,
  TestElement,
  TestEvent,
  type TestDocument,
} from '@/components/shared/__tests__/render-test-dom';

function setControlValue(el: TestElement, value: string, eventType: 'input' | 'change') {
  Object.getOwnPropertyDescriptor(TestElement.prototype, 'value')?.set?.call(el, value);
  el.dispatchEvent(new TestEvent(eventType, { bubbles: true }));
}

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  showFeedback: vi.fn(),
}));

const stableT = (key: string, opts?: Record<string, unknown> | string) => {
  const source = key.includes(':') ? key.split(':')[1] : key;
  const resolved = source.split('.').reduce<unknown>((val, part) => (
    val && typeof val === 'object' ? (val as Record<string, unknown>)[part] : undefined
  ), enAdmin);
  if (typeof resolved !== 'string') return typeof opts === 'string' ? opts : key;
  if (opts && typeof opts === 'object') {
    return Object.entries(opts).reduce((text, [k, v]) => text.replaceAll(`{{${k}}}`, String(v)), resolved);
  }
  return resolved;
};
const stableI18n = { resolvedLanguage: 'en', language: 'en' };

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: stableT, i18n: stableI18n }),
}));
vi.mock('@/components/providers/action-feedback', () => ({
  useActionFeedback: () => ({ showFeedback: mocks.showFeedback }),
}));
vi.mock('@/hooks/use-visible-review-refresh', () => ({
  useVisibleReviewRefresh: () => ({ hasRefreshError: false, lastSuccessAt: null, refresh: vi.fn() }),
}));
vi.mock('@/components/admin/staff-step-up', () => ({
  StaffStepUp: ({ request, onVerified }: { request: { operation: string }; onVerified: (proofId: string | null) => void }) => (
    <button
      type="button"
      data-step-up-op={request.operation}
      onClick={() => onVerified('11111111-1111-4111-8111-111111111111')}
    >
      step-up:{request.operation}
    </button>
  ),
}));
vi.mock('@/components/admin/confirm-dialog', () => ({
  AdminConfirmDialog: ({ open, confirmControl, onCancel }: { open: boolean; confirmControl?: React.ReactNode; onCancel: () => void }) => (
    open ? (
      <div role="dialog">
        {confirmControl}
        <button type="button" onClick={onCancel}>Cancel confirm</button>
      </div>
    ) : null
  ),
}));

import { WithdrawalReviewDetail } from '../withdrawal-review-detail';

let document: TestDocument;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

function makeDetail(overrides?: Record<string, unknown>) {
  return {
    authorizationVersion: 'v1',
    id: 'wd-1',
    userId: 'user-1',
    amountSen: 28000,
    status: 'pending',
    requiresDualApproval: false,
    approvalCycle: 1,
    approvalCount: 0,
    riskLevel: 'low',
    riskOverridden: false,
    customer: {
      displayName: 'Ahmad',
      email: 'ahmad@example.com',
      kycStatus: 'approved',
      kycApprovedAt: '2026-12-01T00:00:00Z',
      kycVerifiedName: 'Ahmad Bin Ali',
    },
    wallet: {
      topupSen: 0,
      earningsSen: 12000,
      pendingEarningsSen: 0,
      reservedSen: 28000,
      withdrawnSen: 0,
    },
    destinationLabel: 'Stripe Connect ···8K42',
    createdAt: '2026-12-14T00:00:00Z',
    customerReason: null,
    approvals: [],
    riskSnapshot: {},
    reviewSources: { rewardSources: [], affiliateSources: [], walletTransactions: [], fraudFlags: [] },
    reviewSourcesStatus: 'ready',
    payoutFailure: {
      provider: null,
      eventId: null,
      code: null,
      message: null,
      category: null,
      occurredAt: null,
      retryable: null,
    },
    payoutExecution: { locked: false, claimedAt: null },
    settlementProof: null,
    availableActions: ['approve', 'hold', 'reject'],
    ...overrides,
  };
}

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import('react-dom/client'));
});

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.fetch = mocks.fetch as unknown as typeof fetch;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  if (container.parentNode) document.body.removeChild(container);
});

describe('WithdrawalReviewDetail retry-payout & failure recovery', () => {
  it('reloads updated approved state and exposes retry-payout without locking when approve payout fails with 422', async () => {
    let phase: 'pending' | 'approved_failed' = 'pending';
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/admin/withdrawals/wd-1') {
        const data = phase === 'pending'
          ? makeDetail()
          : makeDetail({
              status: 'approved',
              payoutFailure: {
                provider: 'stripe_connect',
                eventId: null,
                code: 'PAYOUTS_DISABLED',
                message: 'Stripe payouts are disabled for this customer.',
                category: 'account_disabled',
                occurredAt: '2026-12-14T01:00:00Z',
                retryable: true,
              },
              availableActions: ['retry-payout', 'hold', 'reject'],
            });
        return new Response(JSON.stringify({ data }), { status: 200 });
      }
      if (url === '/api/admin/withdrawals/wd-1/approve' && init?.method === 'POST') {
        phase = 'approved_failed';
        return new Response(JSON.stringify({ error: { code: 'PAYOUTS_DISABLED', message: 'Stripe payouts are disabled for this customer.' } }), { status: 422 });
      }
      return new Response('{}', { status: 404 });
    });

    await act(async () => {
      root.render(<WithdrawalReviewDetail withdrawalId="wd-1" />);
      await settle();
    });

    const approveBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decisions.approve.label)[0];
    await act(async () => {
      approveBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    const selectEl = findElements(container, (el) => el.tagName === 'SELECT')[0];
    const textareaEl = findElements(container, (el) => el.tagName === 'TEXTAREA')[0];
    await act(async () => {
      setControlValue(selectEl, 'payout_ready', 'change');
      setControlValue(textareaEl, 'Checked KYC and destination before first approval.', 'input');
      await settle();
    });

    const continueBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decision.continueToConfirmation)[0];
    await act(async () => {
      continueBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    const stepUpBtn = findElements(container, (el) => el.getAttribute('data-step-up-op') === 'approve')[0];
    await act(async () => {
      stepUpBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    expect(container.textContent).not.toContain(enAdmin.withdrawals.errors.actionOutcomeUnknown);
    expect(container.textContent).toContain(enAdmin.withdrawals.decisions.retryPayout.label);
    expect(container.textContent).toContain('Stripe payouts are disabled for this customer.');
    expect(findElements(container, (el) => el.getAttribute('role') === 'dialog')).toHaveLength(0);
  });

  it('wires StaffStepUp operation="retry-payout" and submits to /retry-payout', async () => {
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/admin/withdrawals/wd-1') {
        return new Response(JSON.stringify({
          data: makeDetail({
            status: 'approved',
            payoutFailure: {
              provider: 'stripe_connect',
              eventId: null,
              code: 'PAYOUTS_DISABLED',
              message: 'Stripe payouts are disabled.',
              category: 'account_disabled',
              occurredAt: '2026-12-14T01:00:00Z',
              retryable: true,
            },
            availableActions: ['retry-payout', 'hold', 'reject'],
          }),
        }), { status: 200 });
      }
      if (url === '/api/admin/withdrawals/wd-1/retry-payout' && init?.method === 'POST') {
        return new Response(JSON.stringify({ data: { status: 'processing', provider: 'stripe_connect' } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    await act(async () => {
      root.render(<WithdrawalReviewDetail withdrawalId="wd-1" />);
      await settle();
    });

    const retryBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decisions.retryPayout.label)[0];
    expect(retryBtn).toBeDefined();
    await act(async () => {
      retryBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    const selectEl = findElements(container, (el) => el.tagName === 'SELECT')[0];
    const textareaEl = findElements(container, (el) => el.tagName === 'TEXTAREA')[0];
    await act(async () => {
      setControlValue(selectEl, 'payout_ready', 'change');
      setControlValue(textareaEl, 'User confirmed Stripe Connect onboarding complete.', 'input');
      await settle();
    });

    const continueBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decision.continueToConfirmation)[0];
    await act(async () => {
      continueBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    const stepUpBtn = findElements(container, (el) => el.getAttribute('data-step-up-op') === 'retry-payout')[0];
    expect(stepUpBtn).toBeDefined();
    await act(async () => {
      stepUpBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    expect(mocks.fetch).toHaveBeenCalledWith(
      '/api/admin/withdrawals/wd-1/retry-payout',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          note: 'User confirmed Stripe Connect onboarding complete.',
          reasonCategory: 'payout_ready',
          proofId: '11111111-1111-4111-8111-111111111111',
        }),
      }),
    );
  });

  it('renders notify user button on account setup failure and sends email + notification alert', async () => {
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/admin/withdrawals/wd-1') {
        return new Response(JSON.stringify({
          data: makeDetail({
            status: 'approved',
            payoutFailure: {
              provider: 'stripe_connect',
              eventId: null,
              code: 'PAYOUT_ACCOUNT_MISSING',
              message: 'The customer has not completed Stripe Connect onboarding.',
              category: 'invalid_destination',
              occurredAt: '2026-12-14T01:00:00Z',
              retryable: true,
            },
            availableActions: ['retry-payout', 'hold', 'reject'],
          }),
        }), { status: 200 });
      }
      if (url === '/api/admin/withdrawals/wd-1/notify-payout-setup' && init?.method === 'POST') {
        return new Response(JSON.stringify({ data: { notified: true } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    await act(async () => {
      root.render(<WithdrawalReviewDetail withdrawalId="wd-1" />);
      await settle();
    });

    const notifyBtn = findElements(container, (el) =>
      el.tagName === 'BUTTON' && el.textContent.includes(enAdmin.withdrawals.payoutFailure.notifyUser),
    )[0];
    expect(notifyBtn).toBeDefined();

    await act(async () => {
      notifyBtn.dispatchEvent(new TestEvent('click', { bubbles: true }));
      await settle();
    });

    expect(mocks.fetch).toHaveBeenCalledWith(
      '/api/admin/withdrawals/wd-1/notify-payout-setup',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(mocks.showFeedback).toHaveBeenCalledWith('success', enAdmin.withdrawals.payoutFailure.notifyUserSent);
    expect(notifyBtn.disabled).toBe(true);
  });
});
