import { describe, expect, it, vi } from 'vitest';
import { findCollectedLines } from '../refund-collection';

function database(rows: unknown[], error: { message: string } | null = null) {
  const is = vi.fn(async () => ({ data: rows, error }));
  const inFilter = vi.fn((_column: string, _ids: string[]) => ({ is }));
  const from = vi.fn(() => ({ select: () => ({ in: inFilter }) }));
  return { db: { from } as never, inFilter, is };
}

const line = (overrides: Record<string, unknown>) => ({
  order_id: 'o1', product_name: 'Item', quantity: 1, fulfil_status: 'pending', fulfilled_at: null,
  vendors: { name: 'Shop' }, bookings: [], ...overrides,
});

describe('findCollectedLines', () => {
  it('counts handed-over lines and checked-in bookings, not waiting ones', async () => {
    const { db, is } = database([
      line({ product_name: 'Waiting' }),
      line({ product_name: 'Booked', bookings: [{ check_in_at: null }] }),
      line({ product_name: 'Food', fulfil_status: 'fulfilled', fulfilled_at: '2026-12-26T01:00:00Z' }),
      line({ product_name: 'Part-used ticket', bookings: { check_in_at: '2026-12-26T02:00:00Z' }, vendors: null }),
    ]);
    const { lines, error } = await findCollectedLines(db, ['o1']);
    expect(error).toBeNull();
    expect(lines.get('o1')).toEqual([
      { name: 'Food', quantity: 1, vendor: 'Shop', collectedAt: '2026-12-26T01:00:00Z' },
      { name: 'Part-used ticket', quantity: 1, vendor: null, collectedAt: '2026-12-26T02:00:00Z' },
    ]);
    expect(is).toHaveBeenCalledWith('event_location_id', null);
  });

  it('reads ten orders at a time so no read is cut off', async () => {
    const { db, inFilter } = database([]);
    await findCollectedLines(db, [...Array.from({ length: 25 }, (_, i) => `o${i}`), 'o0']);
    expect(inFilter.mock.calls.map(([, ids]) => ids.length)).toEqual([10, 10, 5]);
  });

  it('reports a failed read', async () => {
    const { db } = database([], { message: 'down' });
    expect((await findCollectedLines(db, ['o1'])).error).toEqual({ message: 'down' });
  });
});
