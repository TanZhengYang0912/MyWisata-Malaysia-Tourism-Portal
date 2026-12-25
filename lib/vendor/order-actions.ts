import { canUseGenericFoodFulfilment } from '@/lib/food/generic-fulfil-policy';

export type FulfilmentAction = 'fulfilled';
export type OrderLevelAction = FulfilmentAction | 'review' | null;

export type FulfilmentContext = {
  categorySlug?: string | null;
  foodQrScannedAt?: string | null;
  retailQrScannedAt?: string | null;
  productType?: string | null;
  requiresBooking?: boolean | null;
  isEventPickup?: boolean | null;
  awaitsCheckIn?: boolean | null;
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
    awaitsCheckIn: context?.awaitsCheckIn,
  });
}

export function requiresQrScanBeforeFulfilment(
  orderStatus: string,
  fulfilStatus: string,
  context?: FulfilmentContext,
): 'food' | 'retail' | 'booking' | null {
  if (!PAYABLE_ORDER_STATES.has(orderStatus)) return null;
  if (!['pending', 'ready'].includes(fulfilStatus)) return null;
  if (canFulfilDirectly(context)) return null;
  if (context?.categorySlug === 'food') return 'food';
  if (context?.awaitsCheckIn) return 'booking';
  if (context?.categorySlug === 'retail') {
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
  if (!['pending', 'ready'].includes(fulfilStatus)) return null;
  return canFulfilDirectly(context) ? 'fulfilled' : null;
}

export function getOrderFulfilmentAction(
  orderStatus: string,
  items: Array<string | FulfilmentItem>,
): OrderLevelAction {
  if (!items.length) return null;
  let eligible = 0;
  let needsScan = false;
  for (const item of items) {
    const context = typeof item === 'string' ? { fulfilStatus: item } : item;
    if (getItemFulfilmentAction(orderStatus, context.fulfilStatus, context)) eligible++;
    else if (requiresQrScanBeforeFulfilment(orderStatus, context.fulfilStatus, context)) needsScan = true;
  }
  if (!eligible) return null;
  return needsScan ? 'review' : 'fulfilled';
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
    { fulfilled: 0 },
  );
}
