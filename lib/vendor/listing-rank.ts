import type { SupabaseClient } from '@supabase/supabase-js';
import { outletSellingPrice, resolveProductOutlet, type ProductOutletCandidate } from './product-scope';

/** Orders the products table cannot answer by itself: ratings, outlet prices, outlet counts and the featured tag. */
export const RANKED_LISTING_SORTS = new Set(['rating', 'reviews', 'outlets', 'featured', 'price_low', 'price_high']);

export type ReviewMetric = { rating: number; reviews: number };
export type ListingRankRow = ProductOutletCandidate & {
  id: string;
  created_at?: string | null;
  base_price?: number | string | null;
  tags?: string[] | null;
};

const METRIC_BATCH = 150;

export async function loadReviewMetrics(db: SupabaseClient, productIds: string[]): Promise<Map<string, ReviewMetric>> {
  const batches: string[][] = [];
  for (let from = 0; from < productIds.length; from += METRIC_BATCH) batches.push(productIds.slice(from, from + METRIC_BATCH));
  const results = await Promise.all(batches.map((ids) => (
    db.from('product_review_metrics').select('product_id,rating,reviews').in('product_id', ids)
  )));
  return new Map(results.flatMap(({ data }) => data ?? []).map((row) => (
    [row.product_id, { rating: Number(row.rating) || 0, reviews: Number(row.reviews) || 0 }]
  )));
}

/** Newest first within equal figures, so a listing keeps its place from page to page. */
export function rankListingIds(rows: ListingRankRow[], sort: string, outletIds: string[], metrics: Map<string, ReviewMetric>): string[] {
  const allowed = new Set(outletIds);
  const ranked = rows.flatMap((row) => {
    const outlet = resolveProductOutlet(row, outletIds);
    if (!outlet) return [];
    const outlets = new Set((row.outlet_offers ?? []).map((offer) => offer.outlet_id).filter((id) => allowed.has(id)));
    if (row.outlet_id && allowed.has(row.outlet_id)) outlets.add(row.outlet_id);
    return [{
      id: row.id,
      createdAt: row.created_at ?? '',
      featured: row.tags?.includes('featured') ? 1 : 0,
      outlets: outlets.size,
      price: outletSellingPrice(row, outlet.id),
      ...(metrics.get(row.id) ?? { rating: 0, reviews: 0 }),
    }];
  });
  type Ranked = (typeof ranked)[number];
  const compare: Record<string, (a: Ranked, b: Ranked) => number> = {
    rating: (a, b) => b.rating - a.rating || b.reviews - a.reviews,
    reviews: (a, b) => b.reviews - a.reviews || b.rating - a.rating,
    outlets: (a, b) => b.outlets - a.outlets,
    featured: (a, b) => b.featured - a.featured,
    price_low: (a, b) => a.price - b.price,
    price_high: (a, b) => b.price - a.price,
  };
  return ranked
    .sort((a, b) => compare[sort]?.(a, b) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    .map((row) => row.id);
}
