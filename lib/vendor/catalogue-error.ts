const ERROR_KEYS: Partial<Record<string, string>> = {
  VENDOR_NOT_APPROVED: 'catalogueErrors.vendorNotApproved',
  VENDOR_SUSPENDED: 'catalogueErrors.vendorSuspended',
  LISTING_CHANGED: 'catalogueErrors.listingChanged',
  OUTLET_REQUIRED: 'catalogueErrors.outletRequired',
  INVALID_BADGES: 'catalogueErrors.badgesUnavailable',
};

/** Vendor namespace key for a refusal the outlet and listing forms explain in the reader's language. */
export const catalogueErrorKey = (code: unknown) => ERROR_KEYS[String(code)];
