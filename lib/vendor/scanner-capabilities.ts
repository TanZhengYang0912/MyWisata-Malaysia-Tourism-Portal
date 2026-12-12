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
