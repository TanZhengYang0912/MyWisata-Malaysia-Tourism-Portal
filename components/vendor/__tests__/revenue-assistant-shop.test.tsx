import React, { act } from 'react';
import { expect, it, vi } from 'vitest';
import { installTestDom } from '@/components/shared/__tests__/render-test-dom';

const auth = vi.hoisted(() => ({ activeWorkspaceKey: 'outlet:batik' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: 'en' } }) }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/components/providers/auth', () => ({ useAuth: () => ({ currentUser: { id: 'user-1' }, ...auth }) }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

import { VendorRevenueAssistantCard } from '../revenue-assistant-card';

it('never shows the suggestions of one shop on the dashboard of another', async () => {
  const document = installTestDom();
  const saved = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', { configurable: true, value: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) } });
  const ask = vi.fn(async () => Response.json({ data: { mode: 'rule-based', actions: [{ kind: 'restock', message: `Restock for ${auth.activeWorkspaceKey}` }] } }));
  vi.stubGlobal('fetch', ask);
  const { createRoot } = await import('react-dom/client');
  const open = async (shop: string) => {
    auth.activeWorkspaceKey = shop;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    await act(async () => { root.render(<VendorRevenueAssistantCard />); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const text = container.textContent;
    await act(async () => { root.unmount(); });
    return text;
  };

  expect(await open('outlet:batik')).toContain('Restock for outlet:batik');
  expect(await open('outlet:durian')).toContain('Restock for outlet:durian');
  expect(await open('outlet:batik')).toContain('Restock for outlet:batik');
  expect(ask).toHaveBeenCalledTimes(2);
  vi.unstubAllGlobals();
});
