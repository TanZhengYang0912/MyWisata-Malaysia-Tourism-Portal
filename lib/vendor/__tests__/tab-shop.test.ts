import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const origin = 'https://shop.test';
const installed = Symbol.for('mw.tab-shop-header');
const stored = new Map<string, string>();
let send: ReturnType<typeof vi.fn>;
let tab: typeof import('../tab-shop');

const named = (call = 0) => new Headers(send.mock.calls[call][1]?.headers).get('x-mw-shop');

beforeEach(async () => {
  stored.clear();
  send = vi.fn(async () => new Response());
  vi.stubGlobal('fetch', send);
  vi.stubGlobal('window', {
    location: { href: `${origin}/vendor/products`, origin },
    sessionStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) },
  });
  Reflect.deleteProperty(globalThis, installed);
  tab = await import('../tab-shop');
  tab.installTabShopHeader();
});
afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(globalThis, installed); });

describe('the shop of a tab', () => {
  it('is remembered with the person it belongs to, until it is cleared', () => {
    tab.setTabShop('user-1', 'outlet:batik');
    expect(tab.readTabShop()).toEqual({ userId: 'user-1', key: 'outlet:batik' });
    tab.clearTabShop();
    expect(tab.readTabShop()).toBeNull();
  });

  it.each(['{', '"text"', '{"userId":"user-1"}', '{"userId":"user-1","key":"outlet:a\\nb"}'])('treats %s as nothing', (value) => {
    stored.set('mw_shop', value);
    expect(tab.readTabShop()).toBeNull();
  });
});

describe('requests of a tab with a shop', () => {
  beforeEach(() => tab.setTabShop('user-1', 'outlet:batik'));

  it.each([
    ['an API call', '/api/vendors/x'],
    ['a page change inside the app', '/vendor/dashboard?_rsc=1'],
    ['a URL', new URL(`${origin}/api/vendors/x`)],
  ])('name it on %s', async (_label, input) => {
    await fetch(input);
    expect(named()).toBe('outlet:batik');
  });

  it('keep method, body and the other headers', async () => {
    await fetch('/api/vendors/x', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
    expect(send.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{}' });
    expect(new Headers(send.mock.calls[0][1].headers).get('content-type')).toBe('application/json');

    const request = new Request(`${origin}/api/vendors/x`, { method: 'PUT', headers: { 'X-Step-Up': 'yes' } });
    await fetch(request);
    expect(send.mock.calls[1][0]).toBe(request);
    expect(named(1)).toBe('outlet:batik');
    expect(new Headers(send.mock.calls[1][1].headers).get('x-step-up')).toBe('yes');
  });

  it('follow the tab when it chooses another shop, and leave a name that is already there', async () => {
    tab.setTabShop('user-1', 'outlet:durian');
    await fetch('/api/vendors/x');
    await fetch('/api/vendors/x', { headers: { 'x-mw-shop': 'outlet:own' } });
    expect([named(0), named(1)]).toEqual(['outlet:durian', 'outlet:own']);
  });

  it('say nothing to another site', async () => {
    const init = { method: 'POST' };
    await fetch('https://project.supabase.test/rest/v1/orders', init);
    expect(send).toHaveBeenCalledWith('https://project.supabase.test/rest/v1/orders', init);
  });
});

it('sends requests unchanged without a shop, or when the browser blocks storage', async () => {
  await fetch('/api/places');
  Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('denied'); } });
  tab.setTabShop('user-1', 'outlet:batik');
  tab.clearTabShop();
  await fetch('/api/places');
  expect(send.mock.calls).toEqual([['/api/places', undefined], ['/api/places', undefined]]);
});

it('is installed once, also after a hot reload', async () => {
  const wrapped = globalThis.fetch;
  tab.installTabShopHeader();
  expect(globalThis.fetch).toBe(wrapped);
});
