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

function clickEl(el: TestElement) {
  const propsKey = Object.keys(el).find((key) => key.startsWith('__reactProps$'));
  if (propsKey) {
    const props = (el as unknown as Record<string, { onClick?: () => void }>)[propsKey];
    props.onClick?.();
    return;
  }
  el.dispatchEvent(new TestEvent('click', { bubbles: true }));
}

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  showFeedback: vi.fn(),
  capturedRefresh: null as null | ((signal?: AbortSignal) => Promise<void>),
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
  useVisibleReviewRefresh: ({ onRefresh }: { onRefresh: (signal?: AbortSignal) => Promise<void> }) => {
    mocks.capturedRefresh = onRefresh;
    return { hasRefreshError: false, lastSuccessAt: null, refresh: vi.fn() };
  },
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
  mocks.capturedRefresh = null;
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

describe('WithdrawalReviewDetail chaotic admin interaction guards', () => {
  it('blocks rapid double-clicks on approve confirmation with a synchronous ref lock', async () => {
    let resolveApprove: ((res: Response) => void) | undefined;
    mocks.fetch.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/admin/withdrawals/wd-1') {
        return Promise.resolve(new Response(JSON.stringify({ data: makeDetail() }), { status: 200 }));
      }
      if (url === '/api/admin/withdrawals/wd-1/approve' && init?.method === 'POST') {
        return new Promise<Response>((resolve) => { resolveApprove = resolve; });
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    await act(async () => {
      root.render(<WithdrawalReviewDetail withdrawalId="wd-1" />);
      await settle();
    });

    const approveBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decisions.approve.label)[0];
    await act(async () => { clickEl(approveBtn); await settle(); });

    const selectEl = findElements(container, (el) => el.tagName === 'SELECT')[0];
    const textareaEl = findElements(container, (el) => el.tagName === 'TEXTAREA')[0];
    await act(async () => {
      setControlValue(selectEl, 'payout_ready', 'change');
      setControlValue(textareaEl, 'Verified KYC and payout destination before approval.', 'input');
      await settle();
    });

    const continueBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decision.continueToConfirmation)[0];
    await act(async () => { clickEl(continueBtn); await settle(); });

    const stepUpBtn = findElements(container, (el) => el.getAttribute('data-step-up-op') === 'approve')[0];
    await act(async () => {
      clickEl(stepUpBtn);
      clickEl(stepUpBtn);
      clickEl(stepUpBtn);
      await settle();
    });

    const approveCalls = mocks.fetch.mock.calls.filter(([url, init]) => String(url) === '/api/admin/withdrawals/wd-1/approve' && init?.method === 'POST');
    expect(approveCalls).toHaveLength(1);

    await act(async () => {
      resolveApprove?.(new Response(JSON.stringify({ data: { status: 'processing' } }), { status: 200 }));
      await settle();
    });
  });

  it('preserves actionOutcomeUnknown banner across post-500 reload and background auto-refresh', async () => {
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/admin/withdrawals/wd-1') {
        return new Response(JSON.stringify({ data: makeDetail({ status: 'approved', availableActions: ['retry-payout', 'hold'] }) }), { status: 200 });
      }
      if (url === '/api/admin/withdrawals/wd-1/retry-payout' && init?.method === 'POST') {
        return new Response(JSON.stringify({ error: { message: 'Upstream timeout' } }), { status: 500 });
      }
      return new Response('{}', { status: 404 });
    });

    await act(async () => {
      root.render(<WithdrawalReviewDetail withdrawalId="wd-1" />);
      await settle();
    });

    const retryBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decisions.retryPayout.label)[0];
    await act(async () => { clickEl(retryBtn); await settle(); });

    const selectEl = findElements(container, (el) => el.tagName === 'SELECT')[0];
    const textareaEl = findElements(container, (el) => el.tagName === 'TEXTAREA')[0];
    await act(async () => {
      setControlValue(selectEl, 'payout_ready', 'change');
      setControlValue(textareaEl, 'Attempting payout retry after provider outage cleared.', 'input');
      await settle();
    });

    const continueBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decision.continueToConfirmation)[0];
    await act(async () => { clickEl(continueBtn); await settle(); });

    const stepUpBtn = findElements(container, (el) => el.getAttribute('data-step-up-op') === 'retry-payout')[0];
    await act(async () => { clickEl(stepUpBtn); await settle(); });

    // Safety banner MUST remain visible after the automatic post-500 reload!
    expect(container.textContent).toContain(enAdmin.withdrawals.errors.actionOutcomeUnknown);

    // Background auto-refresh MUST also preserve the banner.
    await act(async () => {
      await mocks.capturedRefresh?.(new AbortController().signal);
      await settle();
    });
    expect(container.textContent).toContain(enAdmin.withdrawals.errors.actionOutcomeUnknown);

    // Action buttons remain locked while outcome is unknown.
    const actionBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decisions.retryPayout.label)[0];
    expect(actionBtn.disabled).toBe(true);
  });

  it('blocks rapid double-clicks on notify payout setup button', async () => {
    let resolveNotify: ((res: Response) => void) | undefined;
    mocks.fetch.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/admin/withdrawals/wd-1') {
        return Promise.resolve(new Response(JSON.stringify({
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
        }), { status: 200 }));
      }
      if (url === '/api/admin/withdrawals/wd-1/notify-payout-setup' && init?.method === 'POST') {
        return new Promise<Response>((resolve) => { resolveNotify = resolve; });
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    await act(async () => {
      root.render(<WithdrawalReviewDetail withdrawalId="wd-1" />);
      await settle();
    });

    const notifyBtn = findElements(container, (el) => (
      el.tagName === 'BUTTON' && el.textContent.includes(enAdmin.withdrawals.payoutFailure.notifyUser)
    ))[0];
    await act(async () => {
      clickEl(notifyBtn);
      clickEl(notifyBtn);
      clickEl(notifyBtn);
      await settle();
    });

    const notifyCalls = mocks.fetch.mock.calls.filter(([url, init]) => String(url) === '/api/admin/withdrawals/wd-1/notify-payout-setup' && init?.method === 'POST');
    expect(notifyCalls).toHaveLength(1);

    await act(async () => {
      resolveNotify?.(new Response(JSON.stringify({ data: { notified: true } }), { status: 200 }));
      await settle();
    });
  });

  it('blocks rapid double-clicks on reject reason moderation review', async () => {
    let resolveReview: ((res: Response) => void) | undefined;
    mocks.fetch.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/admin/withdrawals/wd-1') {
        return Promise.resolve(new Response(JSON.stringify({ data: makeDetail() }), { status: 200 }));
      }
      if (url === '/api/admin/withdrawals/wd-1/review-reason' && init?.method === 'POST') {
        return new Promise<Response>((resolve) => { resolveReview = resolve; });
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    await act(async () => {
      root.render(<WithdrawalReviewDetail withdrawalId="wd-1" />);
      await settle();
    });

    const rejectBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decisions.reject.label)[0];
    await act(async () => { clickEl(rejectBtn); await settle(); });

    const selectEl = findElements(container, (el) => el.tagName === 'SELECT')[0];
    const textareaEl = findElements(container, (el) => el.tagName === 'TEXTAREA')[0];
    await act(async () => {
      setControlValue(selectEl, 'bank_details_mismatch', 'change');
      setControlValue(textareaEl, 'The bank account holder name does not match verified KYC.', 'input');
      await settle();
    });

    const continueBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decision.continueToConfirmation)[0];
    await act(async () => {
      clickEl(continueBtn);
      clickEl(continueBtn);
      clickEl(continueBtn);
      await settle();
    });

    const reviewCalls = mocks.fetch.mock.calls.filter(([url, init]) => String(url) === '/api/admin/withdrawals/wd-1/review-reason' && init?.method === 'POST');
    expect(reviewCalls).toHaveLength(1);

    await act(async () => {
      resolveReview?.(new Response(JSON.stringify({
        data: { verdict: 'clear', advisory: null, moderationCredential: 'cred-1' },
      }), { status: 200 }));
      await settle();
    });
  });

  it('locks out duplicate actions on 502 retryable:false (unknown provider outcome)', async () => {
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/admin/withdrawals/wd-1') {
        return new Response(JSON.stringify({ data: makeDetail({ status: 'approved', availableActions: ['retry-payout', 'hold'] }) }), { status: 200 });
      }
      if (url === '/api/admin/withdrawals/wd-1/retry-payout' && init?.method === 'POST') {
        return new Response(JSON.stringify({
          error: { code: 'TNG_PAYOUT_RESULT_UNKNOWN', message: 'Result unknown at TNG', retryable: false },
        }), { status: 502 });
      }
      return new Response('{}', { status: 404 });
    });

    await act(async () => {
      root.render(<WithdrawalReviewDetail withdrawalId="wd-1" />);
      await settle();
    });

    const retryBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decisions.retryPayout.label)[0];
    await act(async () => { clickEl(retryBtn); await settle(); });

    const selectEl = findElements(container, (el) => el.tagName === 'SELECT')[0];
    const textareaEl = findElements(container, (el) => el.tagName === 'TEXTAREA')[0];
    await act(async () => {
      setControlValue(selectEl, 'payout_ready', 'change');
      setControlValue(textareaEl, 'Retrying payout after checking provider queue.', 'input');
      await settle();
    });

    const continueBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decision.continueToConfirmation)[0];
    await act(async () => { clickEl(continueBtn); await settle(); });

    const stepUpBtn = findElements(container, (el) => el.getAttribute('data-step-up-op') === 'retry-payout')[0];
    await act(async () => { clickEl(stepUpBtn); await settle(); });

    expect(container.textContent).toContain(enAdmin.withdrawals.errors.actionOutcomeUnknown);
    const retryBtnAfter = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decisions.retryPayout.label)[0];
    expect(retryBtnAfter.disabled).toBe(true);
  });

  it('locks out duplicate actions on 409 RECONCILIATION_REQUIRED with retryable:false', async () => {
    mocks.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/admin/withdrawals/wd-1') {
        return new Response(JSON.stringify({ data: makeDetail({ status: 'approved', availableActions: ['retry-payout', 'hold'] }) }), { status: 200 });
      }
      if (url === '/api/admin/withdrawals/wd-1/retry-payout' && init?.method === 'POST') {
        return new Response(JSON.stringify({
          error: { code: 'RECONCILIATION_REQUIRED', message: 'May already exist at provider', retryable: false },
        }), { status: 409 });
      }
      return new Response('{}', { status: 404 });
    });

    await act(async () => {
      root.render(<WithdrawalReviewDetail withdrawalId="wd-1" />);
      await settle();
    });

    const retryBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decisions.retryPayout.label)[0];
    await act(async () => { clickEl(retryBtn); await settle(); });

    const selectEl = findElements(container, (el) => el.tagName === 'SELECT')[0];
    const textareaEl = findElements(container, (el) => el.tagName === 'TEXTAREA')[0];
    await act(async () => {
      setControlValue(selectEl, 'payout_ready', 'change');
      setControlValue(textareaEl, 'Retrying payout after verifying account details.', 'input');
      await settle();
    });

    const continueBtn = findElements(container, (el) => el.tagName === 'BUTTON' && el.textContent === enAdmin.withdrawals.decision.continueToConfirmation)[0];
    await act(async () => { clickEl(continueBtn); await settle(); });

    const stepUpBtn = findElements(container, (el) => el.getAttribute('data-step-up-op') === 'retry-payout')[0];
    await act(async () => { clickEl(stepUpBtn); await settle(); });

    expect(container.textContent).toContain(enAdmin.withdrawals.errors.actionOutcomeUnknown);
  });
});
