import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildVendorLocationRows,
  getVendorProductTypeLabelKey,
  selectFeaturedVendorProducts,
  summarizeVendorReviews,
  vendorProductDetailHref,
} from '@/lib/customer/vendor-page';

const pageSource = readFileSync(join(process.cwd(), 'app/customer/vendor/[vendorId]/page.tsx'), 'utf8');

describe('buildVendorLocationRows', () => {
  const outlet = { id: 'o1', name: 'Fort Cornwallis Cafe', city: 'George Town', state: 'Penang', address: null, lat: null, lng: null, operating_hours: null, outlet_pages: [{ hero_url: 'https://e.test/hero.jpg' }] };
  const media = { outlet_id: 'o1', url: 'https://e.test/own.jpg', alt_text: null, media_type: 'gallery', sort_order: 0 };
  const place = { name: 'Fort Cornwallis', image_url: 'https://e.test/place.jpg' };
  const input = { vendorId: 'v1', vendorName: 'Kopi Co', fallbackImageUrl: 'https://e.test/cover.jpg', outlets: [outlet], outletMedia: [media], managedPlaces: [place], ratings: new Map([['o1', { value: 4.4, count: 5 }]]) };
  const image = (patch: Partial<Parameters<typeof buildVendorLocationRows>[0]>) => buildVendorLocationRows({ ...input, ...patch })[0].imageUrl;

  it("prefers the outlet's own photo, then its page hero, then the managed place, then the fallback", () => {
    const noHero = [{ ...outlet, outlet_pages: null }];
    expect(image({})).toBe('https://e.test/own.jpg');
    expect(image({ outletMedia: [{ ...media, outlet_id: 'other' }] })).toBe('https://e.test/hero.jpg');
    expect(image({ outletMedia: [], outlets: noHero })).toBe('https://e.test/place.jpg');
    expect(image({ outletMedia: [], outlets: noHero, managedPlaces: [] })).toBe('https://e.test/cover.jpg');
    expect(image({ outletMedia: [], outlets: noHero, managedPlaces: [], fallbackImageUrl: null })).toBeNull();
  });

  it('never uses a logo as the photo', () => {
    expect(image({ outletMedia: [{ ...media, media_type: 'logo', sort_order: -1 }] })).toBe('https://e.test/hero.jpg');
  });

  it('tells no reviews (null) apart from a failed rating lookup (undefined)', () => {
    expect(buildVendorLocationRows(input)[0]).toMatchObject({ id: 'o1', name: 'Fort Cornwallis Cafe', vendorId: 'v1', vendorName: 'Kopi Co', city: 'George Town', state: 'Penang', operatingHours: null, href: '/customer/outlets/o1', rating: { value: 4.4, count: 5 } });
    expect(buildVendorLocationRows({ ...input, ratings: new Map() })[0].rating).toBeNull();
    expect(buildVendorLocationRows({ ...input, ratings: null })[0].rating).toBeUndefined();
  });
});

describe('vendor storefront presentation', () => {
  it('leaves the outlet unselected for multi-outlet products', () => {
    const url = new URL(vendorProductDetailHref('p1', 'v1'), 'https://example.invalid');
    expect(url.searchParams.get('source')).toBe('vendor');
    expect(url.searchParams.has('outletId')).toBe(false);
    expect(url.searchParams.get('returnTo')).toBe('/customer/vendors/v1');
  });
  it('calculates one vendor rating from real product review metrics', () => {
    expect(summarizeVendorReviews([
      { rating: 5, reviews: 2 },
      { rating: 4, reviews: 1 },
    ])).toEqual({ rating: 4.7, reviews: 3 });
    expect(summarizeVendorReviews([])).toEqual({ rating: null, reviews: 0 });
  });

  it('orders unfeatured products by name', () => {
    const products = [
      { id: 'plain', name: 'Plain', coverUrl: null, soldAt: [{ id: 'one' }] },
      { id: 'popular', name: 'Popular', coverUrl: 'popular.jpg', soldAt: [{ id: 'one' }, { id: 'two' }] },
      { id: 'pictured', name: 'Pictured', coverUrl: 'pictured.jpg', soldAt: [{ id: 'one' }] },
    ];

    expect(selectFeaturedVendorProducts(products, 2).map((product) => product.id)).toEqual(['pictured', 'plain']);
  });

  it('uses customer-friendly product type labels', () => {
    expect(getVendorProductTypeLabelKey('experience')).toBe('ui.vendor.productTypes.experience');
    expect(getVendorProductTypeLabelKey('retail')).toBe('ui.vendor.productTypes.product');
    expect(getVendorProductTypeLabelKey('unknown')).toBe('ui.vendor.productTypes.other');
  });

  it('prioritises vendor-owner selected products when provided', () => {
    const products = [
      { id: 'p1', name: 'Product 1', coverUrl: '1.jpg', soldAt: [{ id: 'o1' }] },
      { id: 'p2', name: 'Product 2', coverUrl: '2.jpg', soldAt: [{ id: 'o1' }] },
      { id: 'p3', name: 'Product 3', coverUrl: '3.jpg', soldAt: [{ id: 'o1' }] },
      { id: 'p4', name: 'Product 4', coverUrl: '4.jpg', soldAt: [{ id: 'o1' }] },
      { id: 'p5', name: 'Product 5', coverUrl: '5.jpg', soldAt: [{ id: 'o1' }] },
    ];

    expect(selectFeaturedVendorProducts(products, 4, ['p3', 'p5', 'p1']).map((p) => p.id)).toEqual(['p3', 'p5', 'p1', 'p2']);
  });

  it('keeps the vendor page as a fixed storefront information architecture', () => {
    for (const id of ['outlets', 'locations', 'gallery', 'reviews']) expect(pageSource).toContain(`id="${id}"`);
    expect(pageSource).toContain('selectFeaturedVendorProducts(catalogue, catalogue.length, explicitFeaturedIds)');
    expect(pageSource).not.toContain("t('ui.vendor.policiesSupport')");
  });

  it('routes vendor shares back to the vendor storefront', () => {
    const shareSource = readFileSync(join(process.cwd(), 'components/shared/share-button.tsx'), 'utf8');
    expect(shareSource).toContain("vendor: (id) => `/customer/vendors/${id}`");
  });
});
