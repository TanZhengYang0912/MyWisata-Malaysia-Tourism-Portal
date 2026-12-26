/**
 * An event sale is an order line with no outlet: the shop sells it at an event
 * location. It belongs to the owner's totals, never to one outlet's figures, so
 * callers only read these lines for an owner looking at the whole business.
 */
export const EVENT_SALES_ID = 'events';
export const EVENT_SALES_LABEL = 'Event sales';
