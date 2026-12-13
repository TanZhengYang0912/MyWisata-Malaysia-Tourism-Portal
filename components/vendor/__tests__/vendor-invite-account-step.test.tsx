import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  findOne,
  installTestDom,
  TestEvent,
  type TestDocument,
  type TestElement,
  type TestNode,
} from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  takeToken: vi.fn(),
}));

const stableT = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key;
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: stableT }),
}));
vi.mock('@/components/shared/human-verification', () => ({
  HumanVerification: () => <div data-testid="human-verification" />,
  useHumanVerification: () => ({ takeToken: mocks.takeToken }),
}));
vi.mock('@/lib/auth/google-sign-in', () => ({
  startGoogleSignIn: vi.fn().mockResolvedValue('started'),
}));

import { VendorInviteAccountStep } from '@/components/vendor/vendor-invite-account-step';

let document: TestDocument;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

function setInputValue(el: TestElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set?.call(el, value);
  el.dispatchEvent(new TestEvent('input', { bubbles: true }));
}

describe('VendorInviteAccountStep email OTP state handling', () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import('react-dom/client'));
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', mocks.fetch);
    mocks.fetch.mockReset();
    mocks.takeToken.mockReset();
    mocks.takeToken.mockReturnValue('turnstile-token');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container as unknown as HTMLElement);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.removeChild(container as unknown as TestNode);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('stays on email-code screen on 429 rate limit and clears stale code when a new code is sent', async () => {
    mocks.fetch
      .mockResolvedValueOnce(Response.json({ data: { sent: true }, error: null }, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ data: null, error: { message: 'Too many sign-in codes were requested.' } }, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ data: { sent: true }, error: null }, { status: 200 }));

    await act(async () => {
      root.render(
        <VendorInviteAccountStep
          token="invite-token-123456"
          account={{
            authenticated: false,
            emailMatched: false,
            phoneVerified: false,
            maskedInviteEmail: 'o***@example.com',
            maskedVerifiedPhone: null,
          }}
          onContinue={vi.fn()}
          onReload={vi.fn().mockResolvedValue(undefined)}
        />,
      );
    });
    await flush();

    // Send initial code
    const sendBtn = findOne(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'invite.account.sendCode');
    await act(async () => { sendBtn.dispatchEvent(new TestEvent('click', { bubbles: true })); });
    await flush();

    // Enter a stale 6-digit code
    const otpInput = () => findOne(container, (el) => el.tagName === 'INPUT') as TestElement & { value: string };
    await act(async () => { setInputValue(otpInput(), '709498'); });
    expect(otpInput().value).toBe('709498');

    // Wait out the 60s countdown so resend button is clickable
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await flush();

    // Trigger 429 on resend — must stay on email-code view with error shown
    const resendBtn = () => findOne(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'invite.account.sendNewCode');
    await act(async () => { resendBtn().dispatchEvent(new TestEvent('click', { bubbles: true })); });
    await flush();

    expect(container.textContent).toContain('invite.account.checkEmail');
    expect(container.textContent).toContain('Too many sign-in codes were requested.');
    expect(container.textContent).not.toContain('invite.account.confirmAccount');

    // Resend succeeds — must clear old 709498 and notify user
    await act(async () => { resendBtn().dispatchEvent(new TestEvent('click', { bubbles: true })); });
    await flush();

    expect(otpInput().value).toBe('');
    expect(container.textContent).toContain('invite.account.newCodeSent');
    expect(container.textContent).toContain('invite.phone.resendIn');

    // User can explicitly switch back to choose another sign-in method (e.g. Google)
    const switchBtn = findOne(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'invite.account.useAnotherMethod');
    await act(async () => { switchBtn.dispatchEvent(new TestEvent('click', { bubbles: true })); });
    await flush();

    expect(container.textContent).toContain('invite.account.confirmAccount');
  });
});
