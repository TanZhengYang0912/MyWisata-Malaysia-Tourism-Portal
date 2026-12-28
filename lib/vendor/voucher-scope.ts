export type VoucherProductOutletOffer = {
  outletId: string;
  status?: string | null;
};

export type VoucherProductScope = {
  productOutletId: string | null;
  offers: VoucherProductOutletOffer[];
  selectedOutletId: string;
};

/** Every manager voucher belongs to one assigned outlet. With a single outlet there is nothing to choose. */
export function managerVoucherOutlet(assignedOutletIds: string[], requestedOutletId?: string | null): { outletId: string } | { error: "missing" | "forbidden" } {
  if (requestedOutletId) return assignedOutletIds.includes(requestedOutletId) ? { outletId: requestedOutletId } : { error: "forbidden" };
  if (assignedOutletIds.length === 1) return { outletId: assignedOutletIds[0] };
  return { error: assignedOutletIds.length ? "missing" : "forbidden" };
}

/** The database repeats the assignment check, so an outlet taken away meanwhile is refused as well. */
export function isUnassignedVoucherOutletError(error: { message?: string } | null | undefined): boolean {
  return error?.message === "voucher_outlet_not_assigned";
}

/**
 * A product target is valid only where the vendor actually sells it: either
 * directly from the outlet or through an active shared-product offer.
 */
export function isProductEligibleForVoucherOutlet(scope: VoucherProductScope): boolean {
  if (scope.productOutletId === scope.selectedOutletId) return true;
  return scope.offers.some((offer) => offer.outletId === scope.selectedOutletId && offer.status === "active");
}
