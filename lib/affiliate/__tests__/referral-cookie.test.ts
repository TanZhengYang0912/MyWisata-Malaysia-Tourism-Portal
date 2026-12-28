import { beforeEach, describe, expect, it, vi } from 'vitest';

type Click = { id: string; created_at: string; clicker_id: string | null; affiliate_links: { user_id: string; is_active: boolean } };

const mocks = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  buyer: null as string | null,
  existing: null as string | null,
  clicks: [] as unknown[],
  stamped: [] as unknown[],
  serviceCalls: 0,
  failReads: false,
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (mocks.cookie ? { value: mocks.cookie } : undefined) }) }));
vi.mock('../settings', () => ({ getAttributionCookieDays: async () => 7 }));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => {
    mocks.serviceCalls++;
    return {
      from: (table: string) => {
        if (table === 'orders') {
          return {
            select: () => ({ eq: () => ({ maybeSingle: async () => (mocks.failReads ? { data: null, error: { message: 'down' } } : { data: { user_id: mocks.buyer, affiliate_click_id: mocks.existing }, error: null }) }) }),
            update: (values: Record<string, unknown>) => ({ eq: () => ({ is: async (column: string, value: null) => { mocks.stamped.push([values.affiliate_click_id, column, value]); return { error: null }; } }) }),
          };
        }
        const read = (row: Click, path: string) => path.split('.').reduce<unknown>((value, key) => (value as Record<string, unknown>)[key], row);
        let rows = [...mocks.clicks] as Click[];
        const chain = {
          select: () => chain,
          eq: (path: string, value: unknown) => { rows = rows.filter((row) => read(row, path) === value); return chain; },
          neq: (path: string, value: unknown) => { rows = rows.filter((row) => read(row, path) !== value); return chain; },
          gte: (path: string, value: string) => { rows = rows.filter((row) => Date.parse(String(read(row, path))) >= Date.parse(value)); return chain; },
          order: () => { rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)); return chain; },
          limit: (count: number) => { rows = rows.slice(0, count); return chain; },
          maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        };
        return chain;
      },
    };
  },
}));

import { stampReferral } from '../referral-cookie';

const BUYER = 'buyer-1';
const COOKIE_CLICK = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_CLICK = '22222222-2222-4222-8222-222222222222';
const OLDER_CLICK = '33333333-3333-4333-8333-333333333333';

function click(id: string, daysAgo: number, overrides: { clicker?: string | null; owner?: string; active?: boolean } = {}): Click {
  return {
    id,
    created_at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
    clicker_id: overrides.clicker === undefined ? BUYER : overrides.clicker,
    affiliate_links: { user_id: overrides.owner ?? 'affiliate-1', is_active: overrides.active ?? true },
  };
}
const stampedIds = () => mocks.stamped.map((entry) => (entry as unknown[])[0]);

describe('stampReferral', () => {
  beforeEach(() => {
    mocks.cookie = undefined;
    mocks.buyer = BUYER;
    mocks.existing = null;
    mocks.clicks = [];
    mocks.stamped = [];
    mocks.serviceCalls = 0;
    mocks.failReads = false;
  });

  it('saves the cookie click without overwriting an existing one', async () => {
    mocks.cookie = COOKIE_CLICK;
    mocks.clicks = [click(COOKIE_CLICK, 1, { clicker: null })];
    await stampReferral('order-1');
    expect(mocks.stamped).toEqual([[COOKIE_CLICK, 'affiliate_click_id', null]]);
  });

  it('leaves an order that already has a click alone', async () => {
    mocks.cookie = COOKIE_CLICK;
    mocks.existing = OLDER_CLICK;
    mocks.clicks = [click(COOKIE_CLICK, 1)];
    await stampReferral('order-1');
    expect(mocks.stamped).toEqual([]);
  });

  it('uses a click the signed-in buyer made on another device', async () => {
    mocks.clicks = [click(ACCOUNT_CLICK, 2)];
    await stampReferral('order-1');
    expect(stampedIds()).toEqual([ACCOUNT_CLICK]);
  });

  it('ignores an account click older than the window', async () => {
    mocks.clicks = [click(ACCOUNT_CLICK, 8)];
    await stampReferral('order-1');
    expect(mocks.stamped).toEqual([]);
  });

  it.each([
    ['the account click', 3, 1, ACCOUNT_CLICK],
    ['the cookie click', 1, 3, COOKIE_CLICK],
  ])('takes the later of the two: %s', async (_label, cookieAge, accountAge, expected) => {
    mocks.cookie = COOKIE_CLICK;
    mocks.clicks = [click(COOKIE_CLICK, cookieAge, { clicker: null }), click(ACCOUNT_CLICK, accountAge)];
    await stampReferral('order-1');
    expect(stampedIds()).toEqual([expected]);
  });

  it('uses only the cookie for a guest order', async () => {
    mocks.buyer = null;
    mocks.clicks = [click(ACCOUNT_CLICK, 1, { clicker: null })];
    await stampReferral('order-1');
    expect(mocks.stamped).toEqual([]);

    mocks.cookie = COOKIE_CLICK;
    mocks.clicks = [click(COOKIE_CLICK, 1, { clicker: null })];
    await stampReferral('order-1');
    expect(stampedIds()).toEqual([COOKIE_CLICK]);
  });

  it('never uses the click of another customer', async () => {
    mocks.clicks = [click(ACCOUNT_CLICK, 1, { clicker: 'someone-else' })];
    await stampReferral('order-1');
    expect(mocks.stamped).toEqual([]);
  });

  it.each([
    ["the buyer's own link", { owner: BUYER }],
    ['a link that is switched off', { active: false }],
  ])('skips %s and uses the valid click before it', async (_label, bad) => {
    mocks.clicks = [click(ACCOUNT_CLICK, 1, bad), click(OLDER_CLICK, 2)];
    await stampReferral('order-1');
    expect(stampedIds()).toEqual([OLDER_CLICK]);

    mocks.stamped = [];
    mocks.cookie = COOKIE_CLICK;
    mocks.clicks = [click(COOKIE_CLICK, 1, { clicker: null, ...bad }), click(OLDER_CLICK, 2)];
    await stampReferral('order-1');
    expect(stampedIds()).toEqual([OLDER_CLICK]);
  });

  it('still stamps an invalid cookie click when there is nothing better, so the refusal is recorded', async () => {
    mocks.cookie = COOKIE_CLICK;
    mocks.clicks = [click(COOKIE_CLICK, 1, { clicker: null, owner: BUYER })];
    await stampReferral('order-1');
    expect(stampedIds()).toEqual([COOKIE_CLICK]);
  });

  it('ignores an unknown or malformed cookie', async () => {
    mocks.cookie = COOKIE_CLICK;
    await stampReferral('order-1');
    mocks.cookie = 'not-a-uuid';
    await stampReferral('order-1');
    expect(mocks.stamped).toEqual([]);
  });

  it('does nothing without an order and never throws', async () => {
    mocks.cookie = COOKIE_CLICK;
    await stampReferral(undefined);
    expect(mocks.serviceCalls).toBe(0);
    mocks.failReads = true;
    await expect(stampReferral('order-1')).resolves.toBeUndefined();
    expect(mocks.stamped).toEqual([]);
  });
});
