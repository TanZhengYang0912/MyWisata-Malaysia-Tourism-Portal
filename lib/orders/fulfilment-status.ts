/** Order states in which nothing more can be handed over. */
export const CLOSED_ORDER_STATUSES = ['cancelled', 'refunded'];

/**
 * A checkout that expires or fails cancels the order but leaves its items on
 * `pending`. Unfinished items of a closed order are cancelled, not work to do.
 */
export function effectiveFulfilStatus(orderStatus: string | null | undefined, fulfilStatus: string): string {
  return CLOSED_ORDER_STATUSES.includes(orderStatus ?? '') && fulfilStatus !== 'fulfilled' ? 'cancelled' : fulfilStatus;
}

/** Status of a group of items: open work first, then done; cancelled only when nothing else is left. */
export function summarizeFulfilStatus(orderStatus: string | null | undefined, fulfilStatuses: string[]): 'pending' | 'fulfilled' | 'cancelled' {
  const open = fulfilStatuses.map((status) => effectiveFulfilStatus(orderStatus, status)).filter((status) => status !== 'cancelled');
  if (!open.length) return fulfilStatuses.length ? 'cancelled' : 'pending';
  return open.every((status) => status === 'fulfilled') ? 'fulfilled' : 'pending';
}
