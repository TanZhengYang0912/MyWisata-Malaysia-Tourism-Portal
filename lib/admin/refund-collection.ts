import type { SupabaseClient } from '@supabase/supabase-js';

/** A checkout holds at most 100 lines, so one read stays under the 1000-row limit. */
const ORDER_ID_BATCH = 10;

export type CollectedLine = { name: string; quantity: number; vendor: string | null; collectedAt: string | null };

type Row = {
  order_id: string;
  product_name: string;
  quantity: number;
  fulfil_status: string;
  fulfilled_at: string | null;
  vendors: { name: string } | { name: string }[] | null;
  bookings: { check_in_at: string | null } | { check_in_at: string | null }[] | null;
};

const many = <T>(value: T | T[] | null): T[] => (value === null ? [] : Array.isArray(value) ? value : [value]);

/**
 * Lines the customer has already received or started to use, per order: handed
 * over, or checked in (a part-used ticket or a stay). Event lines are left out;
 * the event refund evidence already carries them.
 */
export async function findCollectedLines(
  db: SupabaseClient,
  orderIds: string[],
): Promise<{ lines: Map<string, CollectedLine[]>; error: { message: string } | null }> {
  const lines = new Map<string, CollectedLine[]>();
  const ids = [...new Set(orderIds)];
  for (let index = 0; index < ids.length; index += ORDER_ID_BATCH) {
    const { data, error } = await db.from('order_items')
      .select('order_id,product_name,quantity,fulfil_status,fulfilled_at,vendors(name),bookings(check_in_at)')
      .in('order_id', ids.slice(index, index + ORDER_ID_BATCH))
      .is('event_location_id', null);
    if (error) return { lines, error };
    for (const row of (data ?? []) as unknown as Row[]) {
      const checkedInAt = many(row.bookings).find((booking) => booking.check_in_at)?.check_in_at ?? null;
      if (row.fulfil_status !== 'fulfilled' && !checkedInAt) continue;
      lines.set(row.order_id, [...(lines.get(row.order_id) ?? []), {
        name: row.product_name,
        quantity: row.quantity,
        vendor: many(row.vendors)[0]?.name ?? null,
        collectedAt: row.fulfilled_at ?? checkedInAt,
      }]);
    }
  }
  return { lines, error: null };
}
