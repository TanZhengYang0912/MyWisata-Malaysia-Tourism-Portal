import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findOne, installTestDom, TestEvent, type TestNode } from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({ auth: { user: { id: 'user-1' }, workspaces: [] as unknown[], isCustomer: true }, next: null as string | null, setTabShop: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => ({ get: () => mocks.next }) }));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/vendor/tab-shop', () => ({ setTabShop: mocks.setTabShop }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/components/vendor/status-badge', () => ({ StatusBadge: ({ status }: { status: string }) => <span>{status}</span> }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { safeNextPath } from '@/lib/vendor/workspace-key';
import ChooseWorkspacePage from '../page';

const shop = { key: 'owner:v1', role: 'vendor_owner', vendorName: 'Zen Tea', vendorKind: 'shop', vendorStatus: 'approved', logoUrl: null, outletName: null, canEnter: true };

describe('the shop picker', () => {
  beforeEach(() => { mocks.auth.isCustomer = true; });

  it('names every shop and outlet, and locks the outlet of a suspended shop', () => {
    mocks.auth.workspaces = [shop, { ...shop, key: 'outlet:o1', role: 'outlet_manager', vendorName: 'Mei Bakery', outletName: 'Ipoh', vendorStatus: 'suspended', canEnter: false }];
    const rows = renderToStaticMarkup(<ChooseWorkspacePage />).split('<li').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Zen Tea');
    expect(rows[0]).toContain('shell.choose.owner');
    expect(rows[0]).not.toContain('disabled=""');
    expect(rows[1]).toContain('Mei Bakery, Ipoh');
    expect(rows[1]).toContain('shell.choose.manager');
    expect(rows[1]).toContain('suspended');
    expect(rows[1]).toContain('disabled=""');
  });

  it('offers the customer view only to customers, and always signing out', () => {
    mocks.auth.workspaces = [shop, shop];
    expect(renderToStaticMarkup(<ChooseWorkspacePage />)).toContain('href="/customer"');
    mocks.auth.isCustomer = false;
    const page = renderToStaticMarkup(<ChooseWorkspacePage />);
    expect(page).not.toContain('href="/customer"');
    expect(page).toContain('actions.signOut');
  });

  it.each([[null, 'shop', '/vendor/dashboard'], [null, 'event', '/vendor/events'], ['/vendor/orders', 'shop', '/vendor/orders']])('remembers the shop for this tab, then loads the page (next %s, %s)', async (next, vendorKind, destination) => {
    const document = installTestDom();
    const { createRoot } = await import('react-dom/client');
    const order: unknown[] = [];
    mocks.setTabShop.mockImplementation((...args) => order.push(args));
    Object.defineProperty(window, 'location', { configurable: true, value: { assign: (path: string) => order.push(path) } });
    mocks.next = next;
    mocks.auth.workspaces = [{ ...shop, vendorKind }, shop];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    await act(async () => { root.render(<ChooseWorkspacePage />); });
    act(() => { findOne(container as unknown as TestNode, (element) => element.nodeName === 'BUTTON').dispatchEvent(new TestEvent('click', { bubbles: true })); });
    expect(order).toEqual([['user-1', 'owner:v1'], destination]);
    await act(async () => { root.unmount(); });
  });

  it.each([
    ['/vendor/orders?tab=new', '/vendor/orders?tab=new'],
    [null, null], ['/customer', null], ['https://evil.example/vendor/', null], ['//evil.example/vendor/', null], ['/vendor/..\\evil', null], ['/vendor/choose?next=/vendor/choose', null],
  ])('goes on to %s only inside the portal', (next, expected) => {
    expect(safeNextPath(next)).toBe(expected);
  });
});
