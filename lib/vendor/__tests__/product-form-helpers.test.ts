import { describe, expect, it } from 'vitest';
import { buildProductFormDefaults, listingDisplayStatus, dropHiddenProductFields, pickChangedFields } from '@/lib/vendor/product-form-helpers';

describe('buildProductFormDefaults inventory configuration', () => {
  it('leaves stock blank for an unconfigured legacy listing instead of suggesting zero', () => {
    const defaults = buildProductFormDefaults({
      id: 'legacy-product',
      productType: 'food',
      availableStock: 0,
      lowStockThreshold: 5,
      inventoryConfigured: false,
    });

    expect(defaults.availableStock).toBeUndefined();
    expect(defaults.lowStockThreshold).toBeUndefined();
  });

  it('keeps the actual quantity and threshold for a configured single-stock listing', () => {
    const defaults = buildProductFormDefaults({
      id: 'configured-product',
      productType: 'food',
      availableStock: 12,
      lowStockThreshold: 4,
      inventoryConfigured: true,
    });

    expect(defaults.availableStock).toBe(12);
    expect(defaults.lowStockThreshold).toBe(4);
  });
});

describe('buildProductFormDefaults form fields', () => {
  it('hands the form only fields its schema knows', () => {
    const defaults = buildProductFormDefaults({
      id: 'p', outletId: 'o', productType: 'food', reviewStatus: 'approved', listingStatus: 'active',
      soldElsewhere: true, inventoryConfigured: true, inventorySetupSingleEntry: true,
    });
    for (const key of ['id', 'outletId', 'reviewStatus', 'listingStatus', 'soldElsewhere', 'inventoryConfigured', 'inventorySetupSingleEntry']) {
      expect(defaults).not.toHaveProperty(key);
    }
  });
});

describe('pickChangedFields', () => {
  const values = {
    name: 'Tour', basePrice: 60, coverUrl: 'https://cdn/cover.jpg', typeSlugs: [], productType: 'activity',
    requiresBooking: true, ticketEntryPolicy: 'single_entry', ticketEntryLimit: 1, ticketValidityDays: 30, submissionMode: 'review',
  };

  it('sends only the price when only the price changed', () => {
    expect(pickChangedFields(values, { basePrice: true })).toEqual({ basePrice: 60, submissionMode: 'review' });
  });

  it('sends the admission settings together', () => {
    expect(Object.keys(pickChangedFields(values, { ticketEntryLimit: true })).sort())
      .toEqual(['productType', 'requiresBooking', 'submissionMode', 'ticketEntryLimit', 'ticketEntryPolicy', 'ticketValidityDays']);
  });
});

describe('listingDisplayStatus', () => {
  it('names the review step that keeps a listing off sale', () => {
    expect(listingDisplayStatus({ status: 'inactive', review_status: 'pending_review' })).toBe('pending_review');
    expect(listingDisplayStatus({ status: 'inactive', review_status: 'change_requested' })).toBe('change_requested');
    expect(listingDisplayStatus({ status: 'inactive', review_status: 'draft' })).toBe('draft');
  });

  it('keeps the plain status when review is not the reason', () => {
    expect(listingDisplayStatus({ status: 'inactive', review_status: 'approved' })).toBe('inactive');
    expect(listingDisplayStatus({ status: 'active', review_status: 'pending_review' })).toBe('active');
    expect(listingDisplayStatus({ status: 'archived', review_status: 'rejected' })).toBe('archived');
  });
});

describe('dropHiddenProductFields', () => {
  it('ignores stock typed before the listing became an activity', () => {
    const values = dropHiddenProductFields({ productType: 'activity', requiresBooking: true, availableStock: 2.5, lowStockThreshold: -1, defaultCapacity: 8 });
    expect(values).toMatchObject({ availableStock: undefined, lowStockThreshold: undefined, defaultCapacity: 8 });
  });

  it('keeps the stock of a physical product and drops booking and download values', () => {
    const values = dropHiddenProductFields({ productType: 'product', requiresBooking: false, availableStock: 5, defaultCapacity: 0, ticketEntryLimit: 0, digitalAssetUrl: 'x' });
    expect(values).toMatchObject({ availableStock: 5, defaultCapacity: undefined, ticketEntryLimit: 1, digitalAssetUrl: undefined });
  });
});
