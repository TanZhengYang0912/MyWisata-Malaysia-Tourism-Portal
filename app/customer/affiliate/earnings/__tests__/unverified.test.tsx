import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { installTestDom, type TestDocument, type TestElement } from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({ replace: vi.fn(), user: { id: 'A' }, translate: (key: string) => key }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mocks.translate }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock('@/components/providers/auth', () => ({ useAuth: () => ({ currentUser: mocks.user, loading: false }) }));
vi.mock('@/components/customer/customer-page-shell', () => ({ CustomerPageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, CustomerPageHeader: () => null }));
vi.mock('@/components/customer/affiliate-earnings-history', () => ({ AffiliateEarningsHistory: () => null }));
vi.mock('@/components/shared/empty-state', () => ({ EmptyState: () => null }));
import Page from '../page';

let document: TestDocument;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;
beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import('react-dom/client')); });
beforeEach(() => {
  mocks.replace.mockReset();
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container as unknown as HTMLElement);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.removeChild(container); vi.unstubAllGlobals(); });

async function render(status: number) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: null }), { status })));
  await act(async () => root.render(<Page />));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

it('sends an unverified account to the dashboard that explains how to unlock it', async () => {
  await render(403);
  expect(mocks.replace).toHaveBeenCalledWith('/customer/affiliate');
});

it('stays on the page for a temporary failure', async () => {
  await render(503);
  expect(mocks.replace).not.toHaveBeenCalled();
});
