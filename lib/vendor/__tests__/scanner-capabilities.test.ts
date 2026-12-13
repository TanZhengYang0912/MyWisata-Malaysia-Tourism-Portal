import { describe, expect, it } from 'vitest';
import {
  ALL_SCANNER_DOMAINS,
  resolveScannerDomains,
  resolveVisibleRedemptionKinds,
} from '@/lib/vendor/scanner-capabilities';

describe('resolveScannerDomains', () => {
  it('hides food and retail counters for an activity-only vendor without food or retail products', () => {
    expect(resolveScannerDomains({
      businessTypes: ['tour_operator'],
      productCategorySlugs: ['tours'],
    })).toEqual(['tickets', 'vouchers']);

    expect(resolveScannerDomains({
      businessTypes: ['adventure'],
      productCategorySlugs: [],
    })).toEqual(['tickets', 'vouchers']);
  });

  it('shows the union of domains for a hybrid restaurant + adventure vendor', () => {
    expect(resolveScannerDomains({
      businessTypes: ['restaurant', 'adventure'],
      productCategorySlugs: [],
    })).toEqual(['tickets', 'vouchers', 'food']);
  });

  it('automatically enables the food counter when an adventure outlet adds an active food product', () => {
    expect(resolveScannerDomains({
      businessTypes: ['adventure'],
      productCategorySlugs: ['food'],
    })).toEqual(['tickets', 'vouchers', 'food']);

    expect(resolveScannerDomains({
      businessTypes: ['accommodation'],
      productTypes: ['food'],
    })).toEqual(['tickets', 'vouchers', 'food']);
  });

  it('normalizes legacy single businessType values', () => {
    expect(resolveScannerDomains({
      businessType: 'food_and_tourism',
    })).toEqual(['vouchers', 'food']);

    expect(resolveScannerDomains({
      businessType: 'arts_and_crafts',
    })).toEqual(['vouchers', 'retail']);
  });

  it('falls back to showing all four domains when a new vendor has no categories or active products yet', () => {
    expect(resolveScannerDomains({
      businessTypes: [],
      productCategorySlugs: [],
      productTypes: [],
    })).toEqual([...ALL_SCANNER_DOMAINS]);
  });
});

describe('resolveVisibleRedemptionKinds', () => {
  it('hides retail, event pickup, and food tabs for a tour-only vendor with zero scans in those categories', () => {
    expect(resolveVisibleRedemptionKinds({
      isEventVendor: false,
      capabilities: {
        businessTypes: ['tour_operator'],
        productCategorySlugsByOutlet: { 'outlet-1': ['tours'] },
        productTypesByOutlet: { 'outlet-1': ['activity'] },
      },
      capabilitiesReady: true,
      counts: {
        voucherCount: 0,
        ticketCount: 13,
        retailCount: 0,
        eventPickupCount: 0,
        foodOrderCount: 0,
      },
    })).toEqual(['voucher', 'ticket']);
  });

  it('shows food scans for restaurant vendors and retail pickups for retail vendors', () => {
    expect(resolveVisibleRedemptionKinds({
      capabilities: {
        businessTypes: ['restaurant'],
        productCategorySlugsByOutlet: {},
      },
      capabilitiesReady: true,
      counts: { foodOrderCount: 4 },
    })).toEqual(['voucher', 'food_order']);

    expect(resolveVisibleRedemptionKinds({
      capabilities: {
        businessTypes: ['retail'],
        productCategorySlugsByOutlet: {},
      },
      capabilitiesReady: true,
      counts: { retailCount: 2 },
    })).toEqual(['voucher', 'retail_pickup']);
  });

  it('limits event-only vendors to event pickups plus any historical non-zero kinds', () => {
    expect(resolveVisibleRedemptionKinds({
      isEventVendor: true,
      capabilitiesReady: true,
      counts: {
        eventPickupCount: 5,
        voucherCount: 0,
        ticketCount: 0,
      },
    })).toEqual(['event_pickup']);
  });

  it('always retains categories that have recorded historical scans or are currently selected', () => {
    expect(resolveVisibleRedemptionKinds({
      capabilities: {
        businessTypes: ['tour_operator'],
        productCategorySlugsByOutlet: { 'outlet-1': ['tours'] },
      },
      capabilitiesReady: true,
      counts: {
        ticketCount: 10,
        retailCount: 2,
        eventPickupCount: 1,
      },
      selectedKind: 'food_order',
    })).toEqual(['voucher', 'ticket', 'retail_pickup', 'event_pickup', 'food_order']);
  });

  it('scopes visible kinds to the selected outlet when filtering multi-outlet vendors', () => {
    const capabilities = {
      businessTypes: [],
      productCategorySlugsByOutlet: {
        'outlet-tour': ['tours'],
        'outlet-cafe': ['food'],
      },
      productTypesByOutlet: {
        'outlet-tour': ['activity'],
        'outlet-cafe': ['food'],
      },
    };

    expect(resolveVisibleRedemptionKinds({
      capabilities,
      capabilitiesReady: true,
      outletId: 'outlet-cafe',
      counts: {},
    })).toEqual(['voucher', 'food_order']);

    expect(resolveVisibleRedemptionKinds({
      capabilities,
      capabilitiesReady: true,
      outletId: 'outlet-tour',
      counts: {},
    })).toEqual(['voucher', 'ticket']);
  });
});
