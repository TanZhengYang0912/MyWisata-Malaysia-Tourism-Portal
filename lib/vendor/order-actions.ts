import { canUseGenericFoodFulfilment } from '@/lib/food/generic-fulfil-policy';

export type FulfilmentAction = 'ready' | 'fulfilled';
export type OrderLevelAction = FulfilmentAction | 'review' | null;

export type FulfilmentContext = {
  categorySlug?: string | null;
  foodQrScannedAt?: string | null;
  retailQrScannedAt?: string | null;
  productType?: string | null;
  requiresBooking?: boolean | null;
  isEventPickup?: boolean | null;
};
type FulfilmentItem = FulfilmentContext & { fulfilStatus: string };

const PAYABLE_ORDER_STATES = new Set(['paid', 'completed']);

function canFulfilDirectly(context?: FulfilmentContext): boolean {
  return canUseGenericFoodFulfilment({
    categorySlug: context?.categorySlug,
    scannedAt: context?.foodQrScannedAt,
    retailScannedAt: context?.retailQrScannedAt,
    productType: context?.productType,
    requiresBooking: context?.requiresBooking,
    isEventPickup: context?.isEventPickup,
  });
}

export function requiresQrScanBeforeFulfilment(
  orderStatus: string,
  fulfilStatus: string,
  context?: FulfilmentContext,
): 'food' | 'retail' | null {
  if (!PAYABLE_ORDER_STATES.has(orderStatus)) return null;
  if (!['pending', 'ready'].includes(fulfilStatus)) return null;
  if (canFulfilDirectly(context)) return null;
  if (context?.categorySlug === 'food') return 'food';
  if (context?.categorySlug === 'retail' && (fulfilStatus === 'ready' || orderStatus === 'completed')) {
    return 'retail';
  }
  return null;
}

export function getItemFulfilmentAction(
  orderStatus: string,
  fulfilStatus: string,
  context?: FulfilmentContext,
): FulfilmentAction | null {
  if (!PAYABLE_ORDER_STATES.has(orderStatus)) return null;
  if (context?.categorySlug === 'food') {
    return context.foodQrScannedAt && ['pending', 'ready'].includes(fulfilStatus) ? 'fulfilled' : null;
  }
  if (fulfilStatus === 'pending') {
    if (orderStatus === 'paid') return 'ready';
    return canFulfilDirectly(context) ? 'fulfilled' : null;
  }
  if (fulfilStatus === 'ready') {
    return canFulfilDirectly(context) ? 'fulfilled' : null;
  }
  return null;
}

export function getOrderFulfilmentAction(
  orderStatus: string,
  items: Array<string | FulfilmentItem>,
): OrderLevelAction {
  if (!items.length) return null;
  const actions = new Set(
    items
      .map((item) => typeof item === 'string'
        ? getItemFulfilmentAction(orderStatus, item)
        : getItemFulfilmentAction(orderStatus, item.fulfilStatus, item))
      .filter((action): action is FulfilmentAction => Boolean(action)),
  );
  if (actions.size === 1) return [...actions][0];
  if (actions.size > 1) return 'review';
  return null;
}

export function getBatchFulfilmentActions(
  items: Array<FulfilmentItem & { orderStatus: string }>,
) {
  return items.reduce(
    (counts, item) => {
      const action = getItemFulfilmentAction(item.orderStatus, item.fulfilStatus, item);
      if (action) counts[action] += 1;
      return counts;
    },
    { ready: 0, fulfilled: 0 },
  );
}

/** Fulfilment hands goods over and always asks first; quick panels may skip the dialog for "mark ready". */
export function requiresFulfilmentConfirmation(action: FulfilmentAction, confirmReady = true): boolean {
  return action === 'fulfilled' || confirmReady;
}
