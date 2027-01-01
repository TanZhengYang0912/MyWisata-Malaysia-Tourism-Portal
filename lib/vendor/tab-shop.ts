import { TAB_SHOP_HEADER } from '@/lib/vendor/workspace-key';

// Kept per tab, not in a cookie: a cookie is one choice for all tabs, so choosing a shop in one tab
// changed where the others saved. It survives a reload and a tab the browser has put to sleep.
const STORE = 'mw_shop';
const KEY = /^(owner|outlet):[\w-]+$/;
const INSTALLED = Symbol.for('mw.tab-shop-header');

export type TabShop = { userId: string; key: string };

/** The shop this tab works for. Null without one, and where the browser blocks storage. */
export function readTabShop(): TabShop | null {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(STORE) ?? 'null') as Partial<TabShop> | null;
    return typeof saved?.userId === 'string' && typeof saved.key === 'string' && KEY.test(saved.key)
      ? { userId: saved.userId, key: saved.key } : null;
  } catch {
    return null;
  }
}

/** Follow it with a full page load, so nothing of the previous shop stays on screen. */
export function setTabShop(userId: string, key: string): void {
  try { window.sessionStorage.setItem(STORE, JSON.stringify({ userId, key })); } catch { /* blocked storage: nothing to remember */ }
}

export function clearTabShop(): void {
  try { window.sessionStorage.removeItem(STORE); } catch { /* blocked storage: nothing to forget */ }
}

/**
 * Names the tab's shop on every request to this site: API calls, and the page changes of the Next.js
 * router, which use the same fetch. Done once here, so a new call cannot forget it. The server refuses
 * a request that should have named an outlet and did not.
 */
export function installTabShopHeader(): void {
  const scope = globalThis as typeof globalThis & { [INSTALLED]?: boolean };
  if (typeof window === 'undefined' || scope[INSTALLED]) return;
  scope[INSTALLED] = true;

  const send = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const shop = readTabShop();
    const isRequest = typeof input === 'object' && 'url' in input;
    // Another site, such as Supabase, would have to allow the header before it accepts any request.
    if (!shop || new URL(isRequest ? input.url : input, window.location.href).origin !== window.location.origin) return send(input, init);
    const headers = new Headers(init?.headers ?? (isRequest ? input.headers : undefined));
    if (!headers.has(TAB_SHOP_HEADER)) headers.set(TAB_SHOP_HEADER, shop.key);
    return send(input, { ...init, headers });
  };
}
