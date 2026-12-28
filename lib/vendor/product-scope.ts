import type { SupabaseClient } from '@supabase/supabase-js';
import type { OutletPageDocument } from '@/lib/vendor/outlet-page-schema';

type OutletSummary = { id: string; name?: string | null };

export type ProductOutletCandidate = {
  outlet_id: string | null;
  status?: string | null;
  outlets?: OutletSummary | OutletSummary[] | null;
  outlet_offers?: Array<{
    outlet_id: string;
    status?: string | null;
    price?: number | string | null;
    outlets?: OutletSummary | OutletSummary[] | null;
  }> | null;
};

function relation<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

export function resolveProductOutlet(product: ProductOutletCandidate, outletIds: string[]): OutletSummary | null {
  const allowed = new Set(outletIds);
  const directOutlet = relation(product.outlets);
  if (product.outlet_id && allowed.has(product.outlet_id)) return directOutlet || { id: product.outlet_id };

  const offer = (product.outlet_offers || []).find((candidate) => allowed.has(candidate.outlet_id) && candidate.status !== 'inactive');
  return offer ? relation(offer.outlets) || { id: offer.outlet_id } : null;
}

/**
 * A product shared between outlets (no outlet_id) is sold at each outlet's own offer price, which is
 * what customers see and pay; products.base_price is only its catalogue default.
 */
export function outletSellingPrice(product: ProductOutletCandidate & { base_price?: unknown }, outletId: string): number {
  const offer = product.outlet_id ? null : product.outlet_offers?.find((candidate) => candidate.outlet_id === outletId && candidate.price != null);
  return Number(offer ? offer.price : product.base_price);
}

export function isVisibleActiveProduct(product: ProductOutletCandidate, outletIds: string[]) {
  return product.status === 'active' && resolveProductOutlet(product, outletIds) !== null;
}

export function isRatingEligibleProduct(product: ProductOutletCandidate, outletIds: string[]) {
  return isVisibleActiveProduct(product, outletIds);
}

export function filterProductsByOutlet<T extends ProductOutletCandidate>(products: T[], outletId: string): T[] {
  return products.filter((product) => resolveProductOutlet(product, [outletId]) !== null);
}

export function sanitizeOutletPageProductSelections(
  document: OutletPageDocument,
  availableProductIds: Set<string>,
): OutletPageDocument {
  return {
    ...document,
    featuredIds: document.featuredIds.filter((id) => availableProductIds.has(id)),
    blocks: document.blocks.map((block) =>
      block.productIds
        ? { ...block, productIds: block.productIds.filter((id) => availableProductIds.has(id)) }
        : block,
    ),
  };
}

/** Listings shared with outlets the caller does not manage. Taking one off sale would close it for those outlets too. */
export async function findListingsSoldElsewhere(serviceDb: SupabaseClient, productIds: string[], outletIds: string[]): Promise<Set<string>> {
  if (!productIds.length || !outletIds.length) return new Set();
  const { data, error } = await serviceDb.from('outlet_offers')
    .select('product_id,products!inner(outlet_id)')
    .in('product_id', productIds)
    .neq('status', 'inactive')
    .not('outlet_id', 'in', `(${outletIds.join(',')})`)
    .is('products.outlet_id', null);
  if (error) throw error;
  return new Set((data ?? []).map((offer) => offer.product_id as string));
}

/** The same for one listing. The id comes from the URL, so it may be written differently from the stored one. */
export async function isListingSoldElsewhere(serviceDb: SupabaseClient, productId: string, outletIds: string[]): Promise<boolean> {
  return (await findListingsSoldElsewhere(serviceDb, [productId], outletIds)).size > 0;
}

/** Price and stock belong to one outlet, so a listing sold at several outlets of the caller needs the outlet named. */
export function needsOutletChoice(product: ProductOutletCandidate, outletIds: string[]): boolean {
  if (product.outlet_id) return false;
  const allowed = new Set(outletIds);
  return new Set((product.outlet_offers ?? []).filter((offer) => allowed.has(offer.outlet_id) && offer.status !== 'inactive').map((offer) => offer.outlet_id)).size > 1;
}

export async function getScopedProduct<T extends Record<string, unknown>>(
  serviceDb: SupabaseClient,
  vendorId: string,
  productId: string,
  outletIds: string[],
  select: string,
  /** One of `outletIds`: the outlet whose price and stock are meant. The listing itself may belong to another of them. */
  outletId?: string,
): Promise<{ data: (T & ProductOutletCandidate) | null; outlet: OutletSummary | null; error: unknown }> {
  if (!outletIds.length) return { data: null, outlet: null, error: null };

  // resolveProductOutlet() needs outlet_id; without it a product owned by the caller's outlet looks out of scope.
  const fields = select.trim();
  let ownColumns = fields;
  while (/\([^()]*\)/.test(ownColumns)) ownColumns = ownColumns.replace(/\([^()]*\)/g, '');
  const hasOutletId = ownColumns.split(',').some((column) => ['*', 'outlet_id'].includes(column.trim()));
  const selection = `${fields}${hasOutletId ? '' : ',outlet_id'},outlet_offers(outlet_id,status,price,outlets(id,name,city,state))`;
  const { data, error } = await serviceDb
    .from('products')
    .select(selection)
    .eq('id', productId)
    .eq('vendor_id', vendorId)
    .or(`outlet_id.in.(${outletIds.join(',')}),outlet_id.is.null`)
    .maybeSingle();

  if (error || !data) return { data: null, outlet: null, error };
  const product = data as unknown as T & ProductOutletCandidate;
  const outlet = resolveProductOutlet(product, outletId ? [outletId] : outletIds);
  if (!outlet) return { data: null, outlet: null, error: null };
  const scoped = scopeProductOutletData(product, outletIds);
  if ('base_price' in scoped) Object.assign(scoped, { base_price: outletSellingPrice(scoped, outlet.id) });
  return { data: scoped, outlet, error: null };
}


export function scopeProductOutletData<T extends Record<string, unknown> & ProductOutletCandidate>(product: T, outletIds: string[]): T {
  const allowed = new Set(outletIds);
  const scoped = { ...product, outlet_offers: product.outlet_offers?.filter((offer) => allowed.has(offer.outlet_id)) };
  if (Array.isArray(product.booking_slots)) {
    Object.assign(scoped, { booking_slots: product.booking_slots.filter((slot) => allowed.has(slot.outlet_id)) });
  }
  if (Array.isArray(product.product_variants)) {
    Object.assign(scoped, { product_variants: product.product_variants.map((variant) => ({
      ...variant,
      ...(Array.isArray(variant.inventory) ? { inventory: variant.inventory.filter((row: { outlet_id: string }) => allowed.has(row.outlet_id)) } : {}),
    })) });
  }
  return scoped;
}

export function scopeVariantInventory<T extends { inventory?: Array<{ outlet_id: string }> | null }>(variant: T, outletIds: string[]): T {
  const allowed = new Set(outletIds);
  return {
    ...variant,
    ...(Array.isArray(variant.inventory) ? { inventory: variant.inventory.filter((row) => allowed.has(row.outlet_id)) } : {}),
  };
}

export function getOutletStock(variants: Array<{ is_active?: boolean | null; inventory?: Array<{ outlet_id: string; quantity?: number | string | null; reserved?: number | string | null; low_stock_threshold?: number | string | null }> | null }>, outletIds: string[]) {
  const allowed = new Set(outletIds);
  const rows = variants.filter((variant) => variant.is_active !== false).flatMap((variant) => variant.inventory ?? []).filter((row) => allowed.has(row.outlet_id));
  return {
    availableStock: rows.reduce((total, row) => total + Math.max(0, Number(row.quantity ?? 0) - Number(row.reserved ?? 0)), 0),
    lowStockThreshold: rows.reduce((threshold, row) => Math.max(threshold, Number(row.low_stock_threshold ?? 5)), 0),
  };
}

export function isInventoryConfiguredForOutlets(
  variants: Array<{ is_active?: boolean | null; inventory?: Array<{ outlet_id: string; quantity?: number | string | null; reserved?: number | string | null }> | null }>,
  outletIds: string[],
) {
  const activeVariants = variants.filter((variant) => variant.is_active !== false);
  if (!activeVariants.length || !outletIds.length) return false;
  return activeVariants.every((variant) =>
    outletIds.every((outletId) => (variant.inventory ?? []).some((row) => row.outlet_id === outletId)),
  );
}
