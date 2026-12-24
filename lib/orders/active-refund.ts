import type { SupabaseClient } from '@supabase/supabase-js';

/** Order ids per lookup, so the `in.(...)` filter keeps a sane URL length. */
const ORDER_ID_BATCH = 100;

/**
 * Orders whose goods must not be handed over because a refund is open or done.
 * Same rule as the food, retail and event fulfilment RPCs: only a rejected
 * refund releases the order again.
 */
export async function findOrdersWithActiveRefund(
  db: SupabaseClient,
  orderIds: string[],
): Promise<{ orderIds: Set<string>; error: { message: string } | null }> {
  const active = new Set<string>();
  const ids = [...new Set(orderIds)];
  for (let index = 0; index < ids.length; index += ORDER_ID_BATCH) {
    const { data, error } = await db.from('refunds').select('order_id')
      .in('order_id', ids.slice(index, index + ORDER_ID_BATCH))
      .in('status', ['pending', 'approved', 'processed']);
    if (error) return { orderIds: active, error };
    for (const row of (data ?? []) as { order_id: string }[]) active.add(row.order_id);
  }
  return { orderIds: active, error: null };
}
