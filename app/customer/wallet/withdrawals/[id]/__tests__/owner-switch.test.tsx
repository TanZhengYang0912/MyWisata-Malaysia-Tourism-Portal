import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installTestDom,
  type TestDocument,
  type TestElement,
} from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  currentUser: { id: 'user-a', role: 'customer' },
  t: (key: string) => key,
}));

vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a>,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mocks.t, i18n: { resolvedLanguage: 'en' } }),
}));
vi.mock('lucide-react', () => ({
  ArrowRight: () => <span />,
  CheckCircle2: () => <span />,
  Printer: () => <span />,
  ReceiptText: () => <span />,
  ShieldCheck: () => <span />,
}));
vi.mock('@/components/providers/auth', () => ({
  useAuth: () => ({ currentUser: mocks.currentUser }),
}));
vi.mock('@/components/customer/customer-breadcrumbs', () => ({
  CustomerBackLink: () => <a>Back</a>,
}));
vi.mock('@/components/customer/guest-account-empty-state', () => ({
  GuestAccountEmptyState: () => null,
}));
vi.mock('@/components/customer/customer-page-shell', () => ({
  CUSTOMER_ROW_CLASS: '',
  CustomerPageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
  CustomerPageTitle: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock('@/components/shared/status-badge', () => ({
  StatusBadge: ({ status }: { status: string }) => <span>{status}</span>,
}));
vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props}>{children}</button>,
}));

import WithdrawalReceiptPage from '../page';

let document: TestDocument;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;
let resolveUserB: ((response: Response) => void) | null = null;

const receipt = (reference: string) => ({
  id: reference,
  reference,
  amountRm: 50,
  status: 'processing',
  createdAt: '2026-12-28T12:00:00.000Z',
  updatedAt: '2026-12-28T12:00:00.000Z',
  destinationLabel: 'Maybank •••• 1234',
  payoutProvider: 'stripe_connect',
  payoutReference: null,
  customerReason: null,
  statusGuidanceCode: null,
  settlementProof: null,
});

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
  resolveUserB = null;
  mocks.currentUser = { id: 'user-a', role: 'customer' };
  vi.stubGlobal('fetch', mocks.fetch);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  window.location.pathname = '/customer/wallet/withdrawals/withdrawal-1';
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.removeChild(container);
  vi.unstubAllGlobals();
});

describe('withdrawal receipt account isolation', () => {
  it('removes user A receipt before loading user B receipt in the same mounted route', async () => {
    mocks.fetch.mockImplementationOnce(async () => Response.json({ data: receipt('ACCOUNT_A_PRIVATE_RECEIPT') }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveUserB = resolve; }));

    await act(async () => root.render(<WithdrawalReceiptPage />));
    await act(flush);
    expect(container.textContent).toContain('ACCOUNT_A_PRIVATE_RECEIPT');

    mocks.currentUser = { id: 'user-b', role: 'customer' };
    await act(async () => root.render(<WithdrawalReceiptPage />));
    expect(container.textContent).not.toContain('ACCOUNT_A_PRIVATE_RECEIPT');
    expect(container.textContent).toContain('ui.states.loadingReceipt');

    await act(async () => resolveUserB?.(Response.json({ data: receipt('ACCOUNT_B_PRIVATE_RECEIPT') })));
    await act(flush);
    expect(container.textContent).toContain('ACCOUNT_B_PRIVATE_RECEIPT');
    expect(container.textContent).not.toContain('ACCOUNT_A_PRIVATE_RECEIPT');
  });
});
