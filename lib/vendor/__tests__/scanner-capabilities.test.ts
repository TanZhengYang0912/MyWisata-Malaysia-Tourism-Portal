import { describe, expect, it } from 'vitest';
import { ALL_SCANNER_DOMAINS, resolveScannerDomains } from '@/lib/vendor/scanner-capabilities';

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
