/** True while a booked visit has not been checked in yet. Accepts the `bookings` relation of an order item. */
export function hasOpenBooking(bookings: unknown): boolean {
  const rows = Array.isArray(bookings) ? bookings : bookings ? [bookings] : [];
  return rows.some((row) => ["confirmed", "in_use"].includes(String((row as { status?: unknown }).status ?? "")));
}

export function canUseGenericFoodFulfilment(input: {
  categorySlug: string | null | undefined;
  scannedAt: string | null | undefined;
  retailScannedAt?: string | null | undefined;
  requiresBooking?: boolean | null | undefined;
  productType?: string | null | undefined;
  isEventPickup?: boolean | null | undefined;
  /** A booked visit is completed by checking the guest in, never by hand before the visit. */
  awaitsCheckIn?: boolean | null | undefined;
}): boolean {
  if (input.categorySlug === "food") return Boolean(input.scannedAt);
  if (input.awaitsCheckIn) return false;
  if (input.categorySlug === "retail" && input.productType === "product" && input.requiresBooking === false && input.isEventPickup !== true) return Boolean(input.retailScannedAt);
  return true;
}
