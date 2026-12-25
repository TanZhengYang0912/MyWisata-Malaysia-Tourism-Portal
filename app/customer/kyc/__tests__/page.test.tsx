import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement, type TestNode } from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({
  refreshUser: vi.fn(),
  showFeedback: vi.fn(),
  fetch: vi.fn(),
  cropToTwoDocumentSides: vi.fn(),
}));

const stableT = (key: string) => key;
const stableI18n = { language: 'en' };
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: stableT, i18n: stableI18n }),
}));
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children?: React.ReactNode; href: string }) => <a href={href} {...props}>{children}</a>,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/providers/auth', () => ({
  useAuth: () => ({
    currentUser: { id: '11111111-1111-4111-8111-111111111111' },
    refreshUser: mocks.refreshUser,
    verificationFacts: { kycStatus: 'unverified', emailVerified: true, accountStatus: 'active' },
  }),
}));
vi.mock('@/components/providers/action-feedback', () => ({
  useActionFeedback: () => ({ showFeedback: mocks.showFeedback }),
}));
vi.mock('@/components/shared/image-crop-dialog', () => ({
  useImageCrop: () => ({ cropToTwoDocumentSides: mocks.cropToTwoDocumentSides, cropDialog: null }),
}));
vi.mock('@/components/customer/kyc-liveness-recorder-dialog', () => ({
  KycLivenessRecorderDialog: () => null,
}));
vi.mock('@/components/customer/customer-page-shell', () => ({
  CustomerField: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  CustomerPageShell: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  CustomerPageTitle: ({ title }: { title?: React.ReactNode }) => <h1>{title}</h1>,
}));
vi.mock('@/backend/domains/identity', () => ({
  KYC_ACCEPTED_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  validateKycFile: () => null,
}));
vi.mock('@/components/shared/back-link', () => ({
  BackLink: ({ children, fallbackHref }: { children?: React.ReactNode; fallbackHref: string }) => <a href={fallbackHref}>{children}</a>,
}));

import KycPage from '../page';

let document: TestDocument;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

function setCheckbox(checkbox: TestElement, checked: boolean) {
  (checkbox as TestElement & { checked: boolean }).checked = checked;
  checkbox.dispatchEvent(new TestEvent('click', { bubbles: true }));
}

function setControlValue(el: TestElement, value: string, eventType: 'input' | 'change') {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set?.call(el, value);
  el.dispatchEvent(new TestEvent(eventType, { bubbles: true }));
}

function selectFile(input: TestElement, file: File) {
  const fileList = Object.assign([file], { item: (index: number) => (index === 0 ? file : null) });
  Object.defineProperty(input, 'files', { configurable: true, value: fileList });
  input.dispatchEvent(new TestEvent('change', { bubbles: true }));
}

describe('Customer KYC OCR adoption and retry recovery', () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import('react-dom/client'));
  });

  beforeEach(() => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:kyc-photo');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.stubGlobal('fetch', mocks.fetch);
    const localStorageMap = new Map<string, string>();
    const sessionStorageMap = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => localStorageMap.get(key) ?? null,
        setItem: (key: string, value: string) => { localStorageMap.set(key, value); },
        removeItem: (key: string) => { localStorageMap.delete(key); },
      },
    });
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => sessionStorageMap.get(key) ?? null,
        setItem: (key: string, value: string) => { sessionStorageMap.set(key, value); },
        removeItem: (key: string) => { sessionStorageMap.delete(key); },
      },
    });
    if (!window.crypto) {
      Object.defineProperty(window, 'crypto', {
        configurable: true,
        value: globalThis.crypto,
      });
    }
    mocks.fetch.mockReset();
    mocks.cropToTwoDocumentSides.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container as unknown as HTMLElement);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.removeChild(container as unknown as TestNode);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('allows adopting OCR holderName on partially unreadable MyKad and retries with saved draft version after failure', async () => {
    mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/kyc/submission') {
        return Response.json({ data: { submission: null, livenessRequiredForNewSubmission: false }, error: null });
      }
      if (url === '/api/kyc/draft' && (!init?.method || init.method === 'GET')) {
        return Response.json({
          data: {
            draft: null,
            capabilities: { documentCapture: false, qualityMode: 'off', cleanOcr: true, chinesePassportOcr: true },
          },
          error: null,
        });
      }
      if (url === '/api/kyc/draft' && init?.method === 'POST') {
        const draftCalls = mocks.fetch.mock.calls.filter(([u, opt]) => u === '/api/kyc/draft' && (opt as RequestInit | undefined)?.method === 'POST').length;
        if (draftCalls === 1) {
          return Response.json({
            data: null,
            error: { code: 'PREVIEW_BUSY', message: 'Draft was saved; try recognition again', details: { draft: { id: '22222222-2222-4222-8222-222222222222', version: 2 } } },
          }, { status: 429 });
        }
        return Response.json({
          data: {
            draft: { id: '22222222-2222-4222-8222-222222222222', version: 3 },
            preview: { status: 'unreadable', holderName: 'ALI BIN ABU', documentNumber: null, expiryDate: null },
          },
          error: null,
        });
      }
      return Response.json({ data: null, error: null }, { status: 404 });
    });

    await act(async () => { root.render(<KycPage />); });
    await flush();

    const frontInput = findOne(container, (el) => el.id === 'kyc-front-file');
    const clickFront = vi.spyOn(frontInput as unknown as { click: () => void }, 'click').mockImplementation(() => {});
    const backInput = findOne(container, (el) => el.id === 'kyc-back-file');
    await act(async () => {
      selectFile(frontInput, new File(['front'], 'front.jpg', { type: 'image/jpeg' }));
      selectFile(backInput, new File(['back'], 'back.jpg', { type: 'image/jpeg' }));
    });
    await flush();

    // No separate dashed filename box should appear once valid photos are selected; clicking the image replaces it.
    expect(container.textContent).not.toContain('front.jpg');
    expect(container.textContent).not.toContain('strictMigration.kyc.fileMeta');
    const replaceFrontImageBtn = findOne(container, (el) =>
      el.tagName === 'BUTTON' && el.getAttribute('aria-label') === 'ui.kyc.frontOf — ui.kyc.clickChange');
    expect(findOne(replaceFrontImageBtn, (el) => el.tagName === 'IMG').getAttribute('src')).toBe('blob:kyc-photo');
    await act(async () => { replaceFrontImageBtn.dispatchEvent(new TestEvent('click', { bubbles: true })); });
    expect(clickFront).toHaveBeenCalledTimes(1);
    clickFront.mockRestore();

    const checkboxes = findElements(container, (el) => el.tagName === 'INPUT' && el.type === 'checkbox');
    await act(async () => {
      for (const box of checkboxes) setCheckbox(box, true);
    });
    await flush();

    const recognizeBtn = () => findOne(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'ui.kyc.recognizeDocument');
    await act(async () => { recognizeBtn().dispatchEvent(new TestEvent('click', { bubbles: true })); });
    await flush();

    // Retry immediately after the post-save 429 error — must carry the saved draft id + version 2.
    await act(async () => { recognizeBtn().dispatchEvent(new TestEvent('click', { bubbles: true })); });
    await flush();

    const postCalls = mocks.fetch.mock.calls.filter(([u, opt]) => u === '/api/kyc/draft' && (opt as RequestInit | undefined)?.method === 'POST');
    expect(postCalls).toHaveLength(2);
    const secondForm = (postCalls[1][1] as RequestInit).body as FormData;
    expect(secondForm.get('draftId')).toBe('22222222-2222-4222-8222-222222222222');
    expect(secondForm.get('version')).toBe('2');
    expect(secondForm.get('operationId')).not.toBe(((postCalls[0][1] as RequestInit).body as FormData).get('operationId'));

    const adoptBtn = findOne(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'ui.kyc.useOcrName');
    await act(async () => { adoptBtn.dispatchEvent(new TestEvent('click', { bubbles: true })); });
    await flush();

    const nameInput = findOne(container, (el) => el.id === 'kyc-holder-name') as TestElement & { value: string };
    expect(nameInput.value).toBe('ALI BIN ABU');
  });

  it('allows adopting matched holderName on a Chinese passport even when visualComparisonStatus is incomplete', async () => {
    mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/kyc/submission') {
        return Response.json({ data: { submission: null, livenessRequiredForNewSubmission: false }, error: null });
      }
      if (url === '/api/kyc/draft' && (!init?.method || init.method === 'GET')) {
        return Response.json({
          data: {
            draft: null,
            capabilities: { documentCapture: false, qualityMode: 'off', cleanOcr: true, chinesePassportOcr: true },
          },
          error: null,
        });
      }
      if (url === '/api/kyc/draft' && init?.method === 'POST') {
        return Response.json({
          data: {
            draft: { id: '22222222-2222-4222-8222-222222222222', version: 1 },
            preview: {
              status: 'extracted',
              holderName: 'LI WEI MING',
              documentNumber: 'EA1234567',
              expiryDate: '2030-01-01',
              mrzStatus: 'valid',
              visualComparisonStatus: 'incomplete',
              passportFieldEvidence: { holderName: 'matched', documentNumber: 'missing' },
            },
          },
          error: null,
        });
      }
      return Response.json({ data: null, error: null }, { status: 404 });
    });

    await act(async () => { root.render(<KycPage />); });
    await flush();

    const docSelect = findOne(container, (el) => el.tagName === 'SELECT');
    await act(async () => {
      setControlValue(docSelect, 'passport', 'change');
    });
    await flush();

    const nameInput = findOne(container, (el) => el.id === 'kyc-holder-name');
    await act(async () => {
      setControlValue(nameInput, 'LI MING', 'input');
    });

    const frontInput = findOne(container, (el) => el.id === 'kyc-front-file');
    const backInput = findOne(container, (el) => el.id === 'kyc-back-file');
    await act(async () => {
      selectFile(frontInput, new File(['passport'], 'passport.jpg', { type: 'image/jpeg' }));
      selectFile(backInput, new File(['passport-back'], 'passport-back.jpg', { type: 'image/jpeg' }));
    });
    await flush();

    const checkboxes = findElements(container, (el) => el.tagName === 'INPUT' && el.type === 'checkbox');
    await act(async () => {
      for (const box of checkboxes) setCheckbox(box, true);
    });
    await flush();

    const recognizeBtn = findOne(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'ui.kyc.recognizeDocument');
    await act(async () => { recognizeBtn.dispatchEvent(new TestEvent('click', { bubbles: true })); });
    await flush();

    const adoptBtn = findOne(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'ui.kyc.useOcrName');
    await act(async () => { adoptBtn.dispatchEvent(new TestEvent('click', { bubbles: true })); });
    await flush();

    expect((findOne(container, (el) => el.id === 'kyc-holder-name') as TestElement & { value: string }).value).toBe('LI WEI MING');
  });

  it('allows choosing another combined MyKad photo to split even after a photo was already split', async () => {
    mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/kyc/submission') {
        return Response.json({ data: { submission: null, livenessRequiredForNewSubmission: false }, error: null });
      }
      if (url === '/api/kyc/draft' && (!init?.method || init.method === 'GET')) {
        return Response.json({
          data: {
            draft: null,
            capabilities: { documentCapture: false, qualityMode: 'off', cleanOcr: true, chinesePassportOcr: true },
          },
          error: null,
        });
      }
      return Response.json({ data: null, error: null }, { status: 404 });
    });

    const firstFront = new File(['front-1'], 'front-1.png', { type: 'image/png' });
    const firstBack = new File(['back-1'], 'back-1.png', { type: 'image/png' });
    const secondFront = new File(['front-2'], 'front-2.png', { type: 'image/png' });
    const secondBack = new File(['back-2'], 'back-2.png', { type: 'image/png' });
    mocks.cropToTwoDocumentSides
      .mockResolvedValueOnce({ front: firstFront, back: firstBack })
      .mockResolvedValueOnce({ front: secondFront, back: secondBack });

    await act(async () => { root.render(<KycPage />); });
    await flush();

    const combinedInput = findOne(container, (el) => el.id === 'kyc-combined-file');
    const clickCombined = vi.spyOn(combinedInput as unknown as { click: () => void }, 'click').mockImplementation(() => {});

    const useCombinedBtn = findOne(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'ui.kyc.useCombinedMyKadPhoto');
    await act(async () => { useCombinedBtn.dispatchEvent(new TestEvent('click', { bubbles: true })); });
    expect(clickCombined).toHaveBeenCalledTimes(1);

    const firstCombined = new File(['combined-1'], 'combined-1.jpg', { type: 'image/jpeg' });
    await act(async () => { selectFile(combinedInput, firstCombined); });
    await flush();

    expect(mocks.cropToTwoDocumentSides).toHaveBeenNthCalledWith(1, firstCombined);
    expect(findOne(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'ui.kyc.splitCurrentMyKadPhoto')).toBeTruthy();

    const chooseAnotherBtn = findOne(container, (el) => el.tagName === 'BUTTON' && el.textContent === 'ui.kyc.chooseAnotherCombinedMyKadPhoto');
    await act(async () => { chooseAnotherBtn.dispatchEvent(new TestEvent('click', { bubbles: true })); });
    expect(clickCombined).toHaveBeenCalledTimes(2);

    const secondCombined = new File(['combined-2'], 'combined-2.jpg', { type: 'image/jpeg' });
    await act(async () => { selectFile(combinedInput, secondCombined); });
    await flush();

    expect(mocks.cropToTwoDocumentSides).toHaveBeenNthCalledWith(2, secondCombined);
    clickCombined.mockRestore();
  });
});
