import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { productImageUrl } from '@/lib/storage/product-image';
import { laterTimestamp, loadNewestListingVersions, splitListingEdit, withOpenUpdate, type ListingVersion } from '../listing-version';

const live = { name: 'Walk', description: null, category_id: 'tours', type_slugs: ['nature'], requires_booking: true, default_capacity: 4, tags: ['hill', 'featured'], cover_url: 'products/a.jpg', base_price: 20 };
const split = (edit: Record<string, unknown>, open: Record<string, unknown> | null = null, routine = { isLiveRoutine: false, isNextRoutine: false }) => (
  splitListingEdit({ live, open, edit, ...routine })
);

describe('splitListingEdit', () => {
  it('lets price, capacity and types through at once and holds back the text', () => {
    expect(split({ name: 'Night walk', base_price: 25, default_capacity: 6, type_slugs: ['water'] }))
      .toEqual({ proposed: { name: 'Night walk' }, immediate: { base_price: 25, default_capacity: 6, type_slugs: ['water'] }, photos: [] });
  });

  it('holds back the capacity and types that belong to a waiting booking or category change', () => {
    expect(split({ category_id: 'food', type_slugs: ['malay'], requires_booking: false, default_capacity: null }))
      .toEqual({ proposed: { category_id: 'food', type_slugs: ['malay'], requires_booking: false, default_capacity: null }, immediate: {}, photos: [] });
  });

  it('keeps the types a new category was chosen with, even when they match the live ones', () => {
    expect(split({ category_id: 'activity' }).proposed).toEqual({ category_id: 'activity', type_slugs: ['nature'] });
  });

  it('sees no change in the same cover, an emptied empty field or the storefront tag', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://x');
    expect(split({ description: '', tags: ['hill'], cover_url: productImageUrl(live.cover_url) })).toEqual({ proposed: {}, immediate: {}, photos: [] });
    vi.unstubAllEnvs();
  });

  it('publishes a routine listing at once with its storefront tag, open update included', () => {
    const open = { name: 'Old proposal', gallery: [{ url: 'https://x/1.jpg' }] };
    expect(split({ tags: ['view'] }, open, { isLiveRoutine: true, isNextRoutine: true }))
      .toEqual({ proposed: {}, immediate: { name: 'Old proposal', tags: ['view', 'featured'] }, photos: [{ url: 'https://x/1.jpg' }] });
  });
});

describe('the shop view of an update', () => {
  const version = (status: ListingVersion['status'], proposed: Record<string, unknown> = {}): ListingVersion => ({ id: 'u', status, proposed, review_note: null, updated_at: 't' });

  it('starts the form from an open update, never from a rejected one', () => {
    const listing = { name: 'Walk', media_assets: [{ id: 'm', url: 'https://x/live.jpg' }] };
    const proposed = { name: 'Night walk', gallery: [{ url: 'https://x/new.jpg', alt: 'New' }] };
    const merged = withOpenUpdate({ ...listing, listing_update: version('change_requested', proposed) });
    expect([merged.name, merged.media_assets.map(({ url }) => url)]).toEqual(['Night walk', ['https://x/live.jpg', 'https://x/new.jpg']]);
    expect(withOpenUpdate({ ...listing, listing_update: version('rejected', proposed) })).toMatchObject(listing);
  });

  it('leaves out decided updates that need nothing from the shop and names a proposed category', async () => {
    const rows = {
      products: [{ id: 'a', product_versions: [version('pending_review', { category_id: 'c' })] }, { id: 'b', product_versions: [version('approved')] }, { id: 'c', product_versions: [] }, { id: 'd', product_versions: [version('withdrawn')] }],
      categories: [{ id: 'c', name: 'Food', slug: 'food' }],
    };
    const db = { from: vi.fn((table: keyof typeof rows) => {
      const query = { select: () => query, in: () => query, order: () => query, limit: () => query, then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows[table], error: null }).then(resolve) };
      return query;
    }) } as unknown as SupabaseClient;
    const versions = await loadNewestListingVersions(db, ['a', 'b', 'c', 'd']);
    expect([...versions.keys()]).toEqual(['a']);
    expect(versions.get('a')?.proposed).toEqual({ category_id: 'c', categories: { name: 'Food', slug: 'food' } });
  });

  it('orders database times whose fractions differ in length', () => {
    expect(laterTimestamp('2026-12-01T00:00:00.5+00:00', '2026-12-01T00:00:00+00:00')).toBe('2026-12-01T00:00:00.5+00:00');
    expect(laterTimestamp('2026-12-01T00:00:00.123456+00:00', '2026-12-01T00:00:00.13+00:00')).toBe('2026-12-01T00:00:00.13+00:00');
  });
});
