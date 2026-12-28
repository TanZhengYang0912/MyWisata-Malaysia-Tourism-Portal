import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Name similarity (0 to 1) from which a listing is shown to the reviewer. Measured by scripts/evaluate-similar-listings.mjs:
 * names that differ in one choice (Adult or Child) score as high as real duplicates, so no threshold reached 80% precision.
 * A lower one finds more duplicates but marks far more pairs of different listings.
 */
export const SIMILAR_LISTING_THRESHOLD = 0.6;

export type SimilarListing = {
  id: string;
  display_id: string | null;
  name: string;
  status: string;
  review_status: string;
  score: number;
};

/** Up to five listings of the same shop and outlet with a similar name. Null when the check failed: a review never depends on it. */
export async function findSimilarListings(db: SupabaseClient, productId: string, proposedName?: string): Promise<SimilarListing[] | null> {
  const { data, error } = await db.rpc('find_similar_listings', {
    p_product_id: productId,
    p_threshold: SIMILAR_LISTING_THRESHOLD,
    p_name: proposedName ?? null,
  });
  if (error) {
    console.error('[similar-listings] check failed', { productId, error: error.message });
    return null;
  }
  return (data ?? []) as SimilarListing[];
}
