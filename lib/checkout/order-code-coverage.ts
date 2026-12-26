/**
 * One order QR (O- code) covers an order's counter pickups and its tickets, with one
 * exception: an outlet that also hands over food or shop goods from the order keeps
 * the ticket on its own code, so staff never have to choose what the customer meant.
 * The customer page and the scanner must both use this rule.
 */
type Relation<T> = T | T[] | null | undefined;

export interface CounterPickupCandidate {
  fulfil_status: string;
  event_location_id?: string | null;
  event_listing_id?: string | null;
  slot_starts_at?: string | null;
  products?: Relation<{
    requires_booking?: boolean | null;
    product_type?: string | null;
    categories?: Relation<{ slug: string }>;
  }>;
}

const one = <T,>(value: Relation<T>): T | null => (Array.isArray(value) ? value[0] : value) ?? null;

export function isCounterPickupItem(item: CounterPickupCandidate): boolean {
  if (item.fulfil_status === "cancelled") return false;
  const product = one(item.products);
  const category = one(product?.categories)?.slug;
  if (category === "food") return true;
  return category === "retail" && product?.requires_booking === false && product.product_type === "product"
    && !item.event_location_id && !item.event_listing_id && !item.slot_starts_at;
}
