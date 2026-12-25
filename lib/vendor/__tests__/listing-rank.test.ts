import { describe, expect, it } from 'vitest';
import { rankListingIds, type ListingRankRow } from '../listing-rank';

const rows: ListingRankRow[] = [
  { id: 'old', created_at: '2026-01-01', base_price: 10, outlet_id: 'a', outlet_offers: [] },
  { id: 'shared', created_at: '2026-02-01', base_price: 5, outlet_id: null, tags: ['featured'], outlet_offers: [{ outlet_id: 'a', status: 'active', price: 30 }, { outlet_id: 'b', status: 'active', price: 1 }] },
  { id: 'new', created_at: '2026-03-01', base_price: 20, outlet_id: 'a', outlet_offers: [] },
  { id: 'elsewhere', created_at: '2026-04-01', base_price: 1, outlet_id: 'b', outlet_offers: [] },
];
const metrics = new Map([['old', { rating: 5, reviews: 1 }], ['shared', { rating: 4.5, reviews: 4 }]]);

describe('rankListingIds', () => {
  it('ranks by rating and by number of reviews, newest first when equal', () => {
    expect(rankListingIds(rows, 'rating', ['a'], metrics)).toEqual(['old', 'shared', 'new']);
    expect(rankListingIds(rows, 'reviews', ['a'], metrics)).toEqual(['shared', 'old', 'new']);
    expect(rankListingIds(rows, 'rating', ['a'], new Map())).toEqual(['new', 'shared', 'old']);
  });

  it('sorts by the price this outlet sells at, not the catalogue default', () => {
    expect(rankListingIds(rows, 'price_low', ['a'], metrics)).toEqual(['old', 'new', 'shared']);
    expect(rankListingIds(rows, 'price_high', ['a'], metrics)).toEqual(['shared', 'new', 'old']);
  });

  it('counts only outlets the caller may see', () => {
    expect(rankListingIds(rows, 'outlets', ['a', 'b'], metrics)[0]).toBe('shared');
    expect(rankListingIds(rows, 'outlets', ['a'], metrics)).not.toContain('elsewhere');
  });
});
