import { normalizeVendorBusinessTypes } from '@/lib/validation/vendor-schemas';

export type ScannerDomain = 'tickets' | 'vouchers' | 'retail' | 'food';

export const ALL_SCANNER_DOMAINS: readonly ScannerDomain[] = [
  'tickets',
  'vouchers',
  'retail',
  'food',
] as const;

const BUSINESS_TYPE_DOMAINS: Record<string, readonly ScannerDomain[]> = {
  restaurant: ['food', 'vouchers'],
  retail: ['retail', 'vouchers'],
  tour_operator: ['tickets', 'vouchers'],
  adventure: ['tickets', 'vouchers'],
  wellness: ['tickets', 'vouchers'],
  accommodation: ['tickets', 'vouchers'],
  other: ['tickets', 'vouchers', 'retail', 'food'],
};

const CATEGORY_SLUG_DOMAINS: Record<string, ScannerDomain> = {
  food: 'food',
  'food-beverage': 'food',
  dining: 'food',
  retail: 'retail',
  shopping: 'retail',
  souvenirs: 'retail',
  merchandise: 'retail',
  tours: 'tickets',
  activities: 'tickets',
  attractions: 'tickets',
  experiences: 'tickets',
  tickets: 'tickets',
  wellness: 'tickets',
  accommodation: 'tickets',
  hotels: 'tickets',
  events: 'tickets',
};

const PRODUCT_TYPE_DOMAINS: Record<string, ScannerDomain> = {
  food: 'food',
  product: 'retail',
  activity: 'tickets',
  experience: 'tickets',
  service: 'tickets',
};

export interface ScannerCapabilities {
  businessTypes: string[];
  productCategorySlugsByOutlet: Record<string, string[]>;
  productTypesByOutlet?: Record<string, string[]>;
}

/**
 * Determines which scanner KPI counters are relevant for a shop vendor/outlet
 * from the union of the vendor's business categories and the outlet's active
 * product categories/types.
 *
 * Fallback: when a new merchant has neither categories nor active products yet,
 * all four domains remain visible so the station never renders an empty bar.
 */
export function resolveScannerDomains(input: {
  businessTypes?: readonly string[] | null;
  businessType?: string | null;
  productCategorySlugs?: readonly string[] | null;
  productTypes?: readonly string[] | null;
}): ScannerDomain[] {
  const normalizedBusinessTypes = normalizeVendorBusinessTypes({
    businessTypes: input.businessTypes,
    businessType: input.businessType,
  });
  const categorySlugs = (input.productCategorySlugs ?? [])
    .map((slug) => slug.trim().toLowerCase())
    .filter(Boolean);
  const productTypes = (input.productTypes ?? [])
    .map((type) => type.trim().toLowerCase())
    .filter(Boolean);

  if (
    normalizedBusinessTypes.length === 0 &&
    categorySlugs.length === 0 &&
    productTypes.length === 0
  ) {
    return [...ALL_SCANNER_DOMAINS];
  }

  const domains = new Set<ScannerDomain>(['vouchers']);

  for (const type of normalizedBusinessTypes) {
    for (const domain of BUSINESS_TYPE_DOMAINS[type] ?? []) {
      domains.add(domain);
    }
  }

  for (const slug of categorySlugs) {
    const mapped = CATEGORY_SLUG_DOMAINS[slug];
    if (mapped) domains.add(mapped);
  }

  for (const productType of productTypes) {
    const mapped = PRODUCT_TYPE_DOMAINS[productType];
    if (mapped) domains.add(mapped);
  }

  return ALL_SCANNER_DOMAINS.filter((domain) => domains.has(domain));
}

export type RedemptionKind =
  | 'voucher'
  | 'ticket'
  | 'retail_pickup'
  | 'event_pickup'
  | 'food_order';

export type RedemptionFilterKind = 'all' | RedemptionKind;

export const ALL_REDEMPTION_KINDS: readonly RedemptionKind[] = [
  'voucher',
  'ticket',
  'retail_pickup',
  'event_pickup',
  'food_order',
] as const;

export interface RedemptionKindCounts {
  voucherCount?: number;
  ticketCount?: number;
  retailCount?: number;
  eventPickupCount?: number;
  foodOrderCount?: number;
}

const DOMAIN_TO_REDEMPTION_KIND: Record<ScannerDomain, RedemptionKind> = {
  vouchers: 'voucher',
  tickets: 'ticket',
  retail: 'retail_pickup',
  food: 'food_order',
};

/**
 * Determines which Redemption & Scan Log category tabs are relevant for the
 * active vendor (and optional selected outlet).
 *
 * - Event-only vendors see `event_pickup` plus any historical non-zero kinds.
 * - Shop vendors see only kinds supported by their business types / active
 *   products (via `resolveScannerDomains`), hiding irrelevant zero-count tabs
 *   like `retail_pickup`, `food_order`, or `event_pickup` for tour-only vendors.
 * - Any kind with recorded historical activity (`count > 0`) or currently
 *   selected is always preserved so existing logs are never hidden.
 */
export function resolveVisibleRedemptionKinds(input: {
  isEventVendor?: boolean;
  capabilities?: ScannerCapabilities;
  capabilitiesReady?: boolean;
  outletId?: string;
  counts?: RedemptionKindCounts;
  selectedKind?: RedemptionFilterKind;
}): RedemptionKind[] {
  const counts = input.counts ?? {};
  const visible = new Set<RedemptionKind>();

  const countByKind: Record<RedemptionKind, number> = {
    voucher: counts.voucherCount ?? 0,
    ticket: counts.ticketCount ?? 0,
    retail_pickup: counts.retailCount ?? 0,
    event_pickup: counts.eventPickupCount ?? 0,
    food_order: counts.foodOrderCount ?? 0,
  };

  if (input.isEventVendor) {
    visible.add('event_pickup');
  } else if (input.capabilities) {
    const outletId = input.outletId?.trim();
    const productCategorySlugs = outletId
      ? input.capabilities.productCategorySlugsByOutlet?.[outletId]
      : Object.values(input.capabilities.productCategorySlugsByOutlet ?? {}).flat();
    const productTypes = outletId
      ? input.capabilities.productTypesByOutlet?.[outletId]
      : Object.values(input.capabilities.productTypesByOutlet ?? {}).flat();

    const domains = resolveScannerDomains({
      businessTypes: input.capabilities.businessTypes,
      productCategorySlugs,
      productTypes,
    });
    for (const domain of domains) {
      visible.add(DOMAIN_TO_REDEMPTION_KIND[domain]);
    }
  } else if (input.capabilitiesReady) {
    // Only fall back to all shop domains after capability loading completed with no metadata.
    for (const domain of ALL_SCANNER_DOMAINS) {
      visible.add(DOMAIN_TO_REDEMPTION_KIND[domain]);
    }
  }

  // Always preserve any category that has recorded historical scans.
  for (const kind of ALL_REDEMPTION_KINDS) {
    if (countByKind[kind] > 0) visible.add(kind);
  }

  // Preserve the currently selected filter tab while the user is viewing it.
  if (input.selectedKind && input.selectedKind !== 'all') {
    visible.add(input.selectedKind);
  }

  return ALL_REDEMPTION_KINDS.filter((kind) => visible.has(kind));
}
