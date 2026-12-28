import type { ProductCreate } from '@/lib/validation/vendor-schemas';

export const PRODUCT_TAG_LIMIT = 20;
export const BOOKABLE_PRODUCT_TYPES = ['activity', 'experience', 'service'] as const;
export const PRICE_REQUIRED_MESSAGE = 'Price must be at least RM0.01.';

/** Free public routes are stored at RM0 and stay editable; a priced listing cannot be changed to free. */
export function canProductKeepPrice(nextPrice: number, currentPrice: unknown): boolean {
  return nextPrice > 0 || (nextPrice === 0 && currentPrice != null && Number(currentPrice) === 0);
}

export const BOOKING_UNSUPPORTED_MESSAGE = 'Only activities, experiences, and services can require booking timeslots.';

export function canProductRequireBooking(productType: string | null | undefined): boolean {
  return typeof productType === 'string' && (BOOKABLE_PRODUCT_TYPES as readonly string[]).includes(productType);
}

export function defaultRequiresBookingForType(productType: string | null | undefined): boolean {
  return canProductRequireBooking(productType);
}

export function usesBookingCapacity(productType: string | null | undefined, requiresBooking: boolean | null | undefined): boolean {
  return canProductRequireBooking(productType) && Boolean(requiresBooking);
}

export function usesStockInventory(productType: string | null | undefined, requiresBooking: boolean | null | undefined): boolean {
  return Boolean(productType) && productType !== 'digital' && !usesBookingCapacity(productType, requiresBooking);
}

export function buildProductFormDefaults(initialData?: Partial<ProductCreate> & { id?: string; inventoryConfigured?: boolean; inventorySetupSingleEntry?: boolean; reviewStatus?: string; listingStatus?: string; soldElsewhere?: boolean; outletPrices?: { id: string; price?: number }[]; updateVersion?: string | null }) {
  if (!initialData) {
    return {
      requiresBooking: false,
      ticketEntryPolicy: 'single_entry' as const,
      ticketEntryLimit: 1,
      ticketValidityDays: 30,
      productType: 'product' as const,
      tags: '',
      submissionMode: 'review' as const,
      lowStockThreshold: 5,
    };
  }

  const productType = initialData.productType ?? 'product';
  const requiresBooking = canProductRequireBooking(productType) ? Boolean(initialData.requiresBooking) : false;
  // The form schema refuses fields it does not know, so facts about the listing never become form values.
  const { id: _id, outletId: _outletId, inventoryConfigured: _inventoryConfigured, inventorySetupSingleEntry: _singleStockEntry, reviewStatus: _reviewStatus, listingStatus: _listingStatus, soldElsewhere: _soldElsewhere, outletPrices: _outletPrices, updateVersion: _updateVersion, ...editableFields } = initialData;
  return {
    ...editableFields,
    ...(initialData.inventoryConfigured === false ? { availableStock: undefined, lowStockThreshold: undefined } : {}),
    productType,
    requiresBooking,
    ticketEntryPolicy: requiresBooking ? (initialData.ticketEntryPolicy ?? 'single_entry') : 'single_entry',
    ticketEntryLimit: requiresBooking ? (initialData.ticketEntryLimit ?? 1) : 1,
    ticketValidityDays: requiresBooking ? (initialData.ticketValidityDays ?? 30) : 30,
    tags: Array.isArray(initialData.tags) ? initialData.tags.join(', ') : '',
    submissionMode: 'review' as const,
  };
}

// These decide together how a customer gets in, so one change sends them all.
const ADMISSION_FIELDS = ['productType', 'requiresBooking', 'ticketEntryPolicy', 'ticketEntryLimit', 'ticketValidityDays'];

/** Keeps the submitted values of the fields the vendor touched, plus how the form is submitted. */
export function pickChangedFields<T extends Record<string, unknown>>(values: T, dirtyFields: Record<string, unknown>): Partial<T> {
  const changesAdmission = ADMISSION_FIELDS.some((field) => dirtyFields[field]);
  return Object.fromEntries(Object.entries(values).filter(([field]) => field === 'submissionMode'
    || (ADMISSION_FIELDS.includes(field) ? changesAdmission : Boolean(dirtyFields[field])))) as Partial<T>;
}

export function normalizeProductTags(value: unknown): string[] {
  const values = Array.isArray(value) ? value : String(value ?? '').split(',');
  const seen = new Set<string>();
  const tags: string[] = [];

  for (const value of values) {
    const tag = String(value).trim();
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    tags.push(tag.slice(0, 50));
    if (tags.length === PRODUCT_TAG_LIMIT) break;
  }

  return tags;
}

export type ProductReviewReadinessInput = {
  productType: string;
  requiresBooking?: boolean | null;
  coverUrl?: string | null;
  availableStock?: number | null;
  defaultCapacity?: number | null;
  digitalAssetUrl?: string | null;
};

export function validateProductReviewReadiness(input: ProductReviewReadinessInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!input.coverUrl?.trim()) errors.coverUrl = 'Add a cover image before submitting for review.';

  const effectiveRequiresBooking = canProductRequireBooking(input.productType)
    ? (input.requiresBooking ?? true)
    : false;

  if (usesStockInventory(input.productType, effectiveRequiresBooking) && (input.availableStock == null || input.availableStock <= 0)) {
    errors.availableStock = 'Add stock before submitting this product for review.';
  }

  if (usesBookingCapacity(input.productType, effectiveRequiresBooking) && (!input.defaultCapacity || input.defaultCapacity <= 0)) {
    errors.defaultCapacity = 'Add a booking capacity before submitting this product for review.';
  }

  if (input.productType === 'digital' && !input.digitalAssetUrl?.trim()) {
    errors.digitalAssetUrl = 'Add a digital download before submitting this product for review.';
  }

  return errors;
}

const REVIEW_STATES = ['draft', 'pending_review', 'change_requested', 'rejected'];

/** A listing that is off sale because of its review says so, instead of looking switched off. */
export function listingDisplayStatus(listing: { status: string; review_status?: string | null }): string {
  return listing.status === 'inactive' && listing.review_status && REVIEW_STATES.includes(listing.review_status)
    ? listing.review_status
    : listing.status;
}

/** Values typed before the listing type changed stay in the form; what the chosen type hides must not block saving. */
export function dropHiddenProductFields<T extends Record<string, unknown>>(values: T): T {
  const productType = values.productType as string | undefined;
  const requiresBooking = canProductRequireBooking(productType) && Boolean(values.requiresBooking);
  return {
    ...values,
    ...(usesStockInventory(productType, requiresBooking) ? {} : { availableStock: undefined, lowStockThreshold: undefined }),
    ...(requiresBooking ? {} : { defaultCapacity: undefined }),
    ...(requiresBooking && values.ticketEntryPolicy !== 'single_entry' ? {} : { ticketEntryLimit: 1 }),
    ...(requiresBooking && values.ticketEntryPolicy === 'multi_entry' ? {} : { ticketValidityDays: undefined }),
    ...(productType === 'digital' ? {} : { digitalAssetUrl: undefined, digitalAssetName: undefined, digitalAssetType: undefined, digitalAssetSize: undefined }),
  };
}
