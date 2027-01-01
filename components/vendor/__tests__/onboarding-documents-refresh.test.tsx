import React, { act } from 'react';
import { expect, it, vi } from 'vitest';
import { findOne, installTestDom, type TestNode } from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({ refreshUser: vi.fn(async () => undefined), t: (key: string) => key, router: { refresh: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mocks.t, i18n: { language: 'en' } }) }));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ refreshUser: mocks.refreshUser }) }));

import VendorOnboardingDocumentsPanel from '../vendor-onboarding-documents-panel';

it('asks for the person again after an upload, so the reminder on every page goes', async () => {
  const document = installTestDom();
  const { createRoot } = await import('react-dom/client');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: { items: [], request: null } })));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  await act(async () => { root.render(<VendorOnboardingDocumentsPanel vendorId="v1" />); });
  expect(mocks.refreshUser).not.toHaveBeenCalled();

  const input = findOne(container as unknown as TestNode, (element) => element.nodeName === 'INPUT') as unknown as Record<string, unknown>;
  const props = input[Object.keys(input).find((key) => key.startsWith('__reactProps'))!] as { onChange: (event: unknown) => void };
  await act(async () => { props.onChange({ target: { files: [new File(['x'], 'ssm.pdf', { type: 'application/pdf' })] } }); });
  expect(mocks.refreshUser).toHaveBeenCalledTimes(1);
  await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});
