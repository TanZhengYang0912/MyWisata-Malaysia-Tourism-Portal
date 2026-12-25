import { beforeEach, describe, expect, it, vi } from 'vitest';

const now = Date.now();
const slot = (id: string, days: number) => ({ id, starts_at: new Date(now + days * 86_400_000).toISOString(), ends_at: new Date(now + days * 86_400_000 + 3_600_000).toISOString(), outlets: null });
const rows = [slot('past-old', -20), slot('past-new', -2), slot('next', 1), slot('later', 5), slot('last', 9)];

function query(head: boolean) {
  let list = [...rows];
  const chain: Record<string, unknown> = {
    in: () => chain, eq: () => chain, or: () => chain,
    gte: (_: string, value: string) => { list = list.filter((row) => row.starts_at >= value); return chain; },
    gt: (_: string, value: string) => { list = list.filter((row) => row.ends_at > value); return chain; },
    lte: (column: 'starts_at' | 'ends_at', value: string) => { list = list.filter((row) => row[column] <= value); return chain; },
    order: (column: string, options?: { ascending?: boolean }) => {
      if (column === 'starts_at') list.sort((a, b) => a.starts_at.localeCompare(b.starts_at) * (options?.ascending === false ? -1 : 1));
      return chain;
    },
    range: async (from: number, to: number) => ({ data: list.slice(from, to + 1), count: list.length, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: head ? null : list, count: list.length, error: null }).then(resolve),
  };
  return chain;
}
vi.mock('@/lib/vendor-authorization', () => ({
  authorizeVendor: vi.fn(async () => ({ ok: true, access: { outletIds: ['o1'], serviceDb: { from: () => ({ select: (_: string, options: { head?: boolean }) => query(Boolean(options.head)) }) } } })),
}));

import { GET } from '../route';

async function list(params: string) {
  const response = await GET(new Request(`http://localhost/api/vendors/v1/slots?${params}`), { params: Promise.resolve({ vendorId: 'v1' }) });
  const { data } = await response.json() as { data: { items: Array<{ id: string }>; pagination: { total: number; totalPages: number } } };
  return { ids: data.items.map((item) => item.id), ...data.pagination };
}

describe('time slot list', () => {
  beforeEach(() => vi.clearAllMocks());

  it('starts with what comes next and ends with the past, newest first', async () => {
    expect(await list('page=1&pageSize=2')).toMatchObject({ ids: ['next', 'later'], total: 5, totalPages: 3 });
    expect((await list('page=2&pageSize=2')).ids).toEqual(['last', 'past-new']);
    expect((await list('page=3&pageSize=2')).ids).toEqual(['past-old']);
  });

  it('keeps plain date order when the shop chose dates', async () => {
    const from = new Date(now - 30 * 86_400_000).toISOString().slice(0, 10);
    expect((await list(`page=1&pageSize=3&from=${from}`)).ids).toEqual(['past-old', 'past-new', 'next']);
  });
});
