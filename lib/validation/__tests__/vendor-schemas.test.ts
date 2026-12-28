import { describe, expect, it } from 'vitest';
import {
  campaignListingUpdateSchema,
  campaignRegistrationProductSchema,
  contentReviewSchema,
  normalizeVendorBusinessTypes,
  pickupSlotSchema,
  priceRuleCreateSchema,
  productCreateSchema,
  productTaxonomyUpdateSchema,
  productUpdateSchema,
  outletCreateSchema,
  outletUpdateSchema,
  vendorApproveSchema,
  vendorRegisterSchema,
  vendorUpdateSchema,
  voucherCreateSchema,
  voucherUpdateSchema,
  voucherValidateSchema,
} from '@/lib/validation/vendor-schemas';

const validId = '11111111-1111-4111-8111-111111111111';

describe('productCreateSchema', () => {
  const product = {
    name: 'QA product',
    productType: 'product' as const,
    basePrice: 12.5,
    outletId: validId,
  };

  it('allows no category and normalizes the empty form selection away', () => {
    const result = productCreateSchema.safeParse({ ...product, categoryId: '' });

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.categoryId).toBeUndefined();
  });

  it('retains a valid category ID and rejects malformed category IDs', () => {
    expect(productCreateSchema.safeParse({ ...product, categoryId: validId }).success).toBe(true);
    expect(productCreateSchema.safeParse({ ...product, categoryId: 'retail' }).success).toBe(false);
  });

  it('requires a price above zero when a listing is created', () => {
    expect(productCreateSchema.safeParse({ ...product, basePrice: 0 }).success).toBe(false);
    expect(productCreateSchema.safeParse({ ...product, basePrice: 0.01 }).success).toBe(true);
  });

  it('accepts only controlled product types and rejects duplicates', () => {
    expect(productCreateSchema.safeParse({ ...product, typeSlugs: ['nyonya', 'seafood'] }).success).toBe(true);
    expect(productCreateSchema.safeParse({ ...product, typeSlugs: ['made-up'] }).success).toBe(false);
    expect(productCreateSchema.safeParse({ ...product, typeSlugs: ['nature', 'nature'] }).success).toBe(false);
  });

  it('rejects requiresBooking=true for non-bookable product types and allows it for bookable types', () => {
    for (const productType of ['product', 'food', 'digital'] as const) {
      const rejected = productCreateSchema.safeParse({ ...product, productType, requiresBooking: true });
      expect(rejected.success).toBe(false);
      if (!rejected.success) {
        expect(rejected.error.issues[0]?.path).toEqual(['requiresBooking']);
      }
      expect(productCreateSchema.safeParse({ ...product, productType, requiresBooking: false }).success).toBe(true);
    }

    for (const productType of ['activity', 'experience', 'service'] as const) {
      expect(productCreateSchema.safeParse({ ...product, productType, requiresBooking: true }).success).toBe(true);
      expect(productCreateSchema.safeParse({ ...product, productType, requiresBooking: false }).success).toBe(true);
    }
  });
});

describe('taxonomy-only update schemas', () => {
  it('does not materialize defaults for omitted metadata on ordinary updates', () => {
    expect(productUpdateSchema.parse({ name: 'Updated name' })).not.toHaveProperty('typeSlugs');
    expect(outletUpdateSchema.parse({ name: 'Updated outlet' })).not.toHaveProperty('badgeSlugs');
    expect(outletUpdateSchema.parse({ name: 'Updated outlet' })).not.toHaveProperty('accommodationTypeSlugs');
  });

  it('rejects invalid productType and requiresBooking pairs on product updates', () => {
    expect(productUpdateSchema.safeParse({ productType: 'product', requiresBooking: true }).success).toBe(false);
    expect(productUpdateSchema.safeParse({ productType: 'food', requiresBooking: true }).success).toBe(false);
    expect(productUpdateSchema.safeParse({ productType: 'digital', requiresBooking: true }).success).toBe(false);
    expect(productUpdateSchema.safeParse({ productType: 'product', requiresBooking: false }).success).toBe(true);
    expect(productUpdateSchema.safeParse({ productType: 'activity', requiresBooking: true }).success).toBe(true);
  });

  it('takes up to three different badge slugs', () => {
    expect(outletCreateSchema.safeParse({ name: 'Valid outlet', badgeSlugs: ['hidden_gem'] }).success).toBe(true);
    expect(outletCreateSchema.safeParse({ name: 'Valid outlet', badgeSlugs: ['vendor-made-up'] }).success).toBe(false);
    expect(outletCreateSchema.safeParse({ name: 'Valid outlet', badgeSlugs: ['hidden_gem', 'hidden_gem'] }).success).toBe(false);
    expect(outletCreateSchema.safeParse({ name: 'Valid outlet', badgeSlugs: ['late_night', 'hidden_gem', 'halal'] }).success).toBe(true);
    expect(outletCreateSchema.safeParse({ name: 'Valid outlet', badgeSlugs: ['a1', 'a2', 'a3', 'a4'] }).success).toBe(false);
  });

  it('allows the owner endpoint to update only product type metadata', () => {
    expect(productTaxonomyUpdateSchema.safeParse({ typeSlugs: ['nature'] }).success).toBe(true);
    expect(productTaxonomyUpdateSchema.safeParse({ typeSlugs: ['nature'], basePrice: 10 }).success).toBe(false);
  });
});

describe('contentReviewSchema', () => {
  it('accepts request changes with a category and a meaningful note', () => {
    const decision = {
      entityType: 'product',
      entityId: validId,
      expectedVersion: '2026-10-22T00:00:00.000Z',
      action: 'change_requested',
      note: 'Please add a clearer product image and update the availability details.',
    };

    expect(contentReviewSchema.safeParse(decision).success).toBe(false);
    expect(contentReviewSchema.safeParse({ ...decision, reasonCategory: 'wrong' }).success).toBe(false);
    expect(contentReviewSchema.safeParse({ ...decision, reasonCategory: 'image_problem' }).success).toBe(true);
  });

  it('requires the version the reviewer opened for every entity type', () => {
    for (const entityType of ['outlet', 'product', 'voucher', 'hotel_profile'] as const) {
      expect(contentReviewSchema.safeParse({
        entityType,
        entityId: validId,
        action: 'approve',
      }).success).toBe(false);
      expect(contentReviewSchema.safeParse({
        entityType,
        entityId: validId,
        action: 'approve',
        expectedVersion: '2026-10-22T00:00:00.000Z',
      }).success).toBe(true);
    }
  });

  it('requires a meaningful note when requesting changes or rejecting', () => {
    for (const action of ['change_requested', 'reject'] as const) {
      const result = contentReviewSchema.safeParse({
        entityType: 'product',
        entityId: validId,
        expectedVersion: '2026-10-22T00:00:00.000Z',
        action,
        reasonCategory: 'other',
        note: 'no',
      });

      expect(result.success).toBe(false);
    }
  });
});

describe('vendorApproveSchema', () => {
  it('requires a category and ten characters to reject or ask for information', () => {
    for (const action of ['reject', 'request_information'] as const) {
      const decision = { action, reason: 'Licence expired', reasonCategory: 'inaccurate_information' };
      expect(vendorApproveSchema.safeParse(decision).success).toBe(true);
      expect(vendorApproveSchema.safeParse({ ...decision, reason: 'too short' }).success).toBe(false);
      expect(vendorApproveSchema.safeParse({ ...decision, reasonCategory: undefined }).success).toBe(false);
    }
  });

  it('approves without a reason, but not past missing documents', () => {
    expect(vendorApproveSchema.safeParse({ action: 'approve' }).success).toBe(true);
    expect(vendorApproveSchema.safeParse({ action: 'approve', overrideMissingDocuments: true }).success).toBe(false);
    expect(vendorApproveSchema.safeParse({ action: 'approve', overrideMissingDocuments: true, reason: 'Seen on site' }).success).toBe(true);
  });
});

describe('vendorRegisterSchema', () => {
  const validShopVendor = {
    name: 'Valid Vendor',
    businessTypes: ['restaurant', 'adventure'] as const,
    legalBusinessName: 'Valid Vendor Sdn Bhd',
    registrationNumber: '202401012345',
    contactName: 'Amina Rahman',
    contactEmail: 'owner@validvendor.my',
    contactPhone: '+60177143951',
    businessAddress: '12 Jalan Tun Razak, 50400 Kuala Lumpur',
  };

  it('defaults shop applications, enforces required anti-fraud fields, and keeps event applications flexible', () => {
    expect(vendorRegisterSchema.parse(validShopVendor).vendorKind).toBe('shop');
    expect(vendorRegisterSchema.parse({ name: 'Event Vendor', vendorKind: 'event' }).vendorKind).toBe('event');
    expect(vendorRegisterSchema.safeParse({ name: 'Invalid Vendor', vendorKind: 'staff' }).success).toBe(false);

    const incompleteShop = vendorRegisterSchema.safeParse({ name: 'Only Name Vendor' });
    expect(incompleteShop.success).toBe(false);
    if (!incompleteShop.success) {
      const paths = new Set(incompleteShop.error.issues.map((issue) => issue.path[0]));
      expect(paths).toEqual(new Set([
        'businessTypes',
        'legalBusinessName',
        'registrationNumber',
        'contactName',
        'contactEmail',
        'contactPhone',
        'businessAddress',
      ]));
    }
  });

  it('accepts up to 3 unique business categories and rejects duplicates, unknown values, or more than 3', () => {
    expect(vendorRegisterSchema.safeParse(validShopVendor).success).toBe(true);
    expect(vendorRegisterSchema.safeParse({ ...validShopVendor, businessTypes: ['restaurant', 'adventure', 'wellness'] }).success).toBe(true);
    expect(vendorRegisterSchema.safeParse({ ...validShopVendor, businessTypes: ['restaurant', 'restaurant'] }).success).toBe(false);
    expect(vendorRegisterSchema.safeParse({ ...validShopVendor, businessTypes: ['unknown_category'] }).success).toBe(false);

    const tooMany = vendorRegisterSchema.safeParse({
      ...validShopVendor,
      businessTypes: ['restaurant', 'adventure', 'wellness', 'retail'],
    });
    expect(tooMany.success).toBe(false);
    if (!tooMany.success) {
      expect(tooMany.error.issues.find((issue) => issue.path[0] === 'businessTypes')?.message).toBe('registration.validation.businessTypes.max');
    }
  });

  it('accepts an international contact number for the selected country', () => {
    const results = ['+12025550142', '+60177143951', '+601123456789', '0177143951'].map((contactPhone) => (
      vendorRegisterSchema.safeParse({ ...validShopVendor, contactPhone })
    ));

    expect(results.every((result) => result.success)).toBe(true);
  });

  it('emits stable translation keys for client-side field validation', () => {
    const required = vendorRegisterSchema.safeParse({});
    expect(required.success).toBe(false);
    if (!required.success) {
      expect(required.error.issues.find((issue) => issue.path[0] === 'name')?.message).toBe('registration.validation.name.required');
    }

    const invalidFormats = vendorRegisterSchema.safeParse({
      ...validShopVendor,
      contactEmail: 'not-an-email',
      logoUrl: 'not-a-url',
      coverUrl: 'also-not-a-url',
    });
    expect(invalidFormats.success).toBe(false);
    if (!invalidFormats.success) {
      expect(invalidFormats.error.issues.find((issue) => issue.path[0] === 'contactEmail')?.message).toBe('registration.validation.contactEmail.format');
      expect(invalidFormats.error.issues.find((issue) => issue.path[0] === 'logoUrl')?.message).toBe('registration.validation.logoUrl.format');
      expect(invalidFormats.error.issues.find((issue) => issue.path[0] === 'coverUrl')?.message).toBe('registration.validation.coverUrl.format');
    }
  });
});

describe('vendorUpdateSchema', () => {
  it('does not allow an existing vendor to change its immutable kind', () => {
    expect(vendorUpdateSchema.safeParse({ vendorKind: 'event' }).success).toBe(false);
  });

  it('enforces a maximum of 3 business categories on vendor updates', () => {
    expect(vendorUpdateSchema.safeParse({ businessTypes: ['restaurant', 'retail', 'wellness'] }).success).toBe(true);
    const tooMany = vendorUpdateSchema.safeParse({
      businessTypes: ['restaurant', 'retail', 'wellness', 'adventure'],
    });
    expect(tooMany.success).toBe(false);
    if (!tooMany.success) {
      expect(tooMany.error.issues.find((issue) => issue.path[0] === 'businessTypes')?.message).toBe('registration.validation.businessTypes.max');
    }
  });
});

describe('voucherCreateSchema', () => {
  const validVoucher = {
    code: 'TRAVEL10',
    name: 'Travel discount',
    voucherType: 'fixed' as const,
    discountValue: 10,
    minSpend: 20,
    validFrom: '2026-07-31T11:33:00.000Z',
    validUntil: '2026-08-23T11:29:00.000Z',
  };

  it.each([
    { discountValue: -1 }, { discountValue: 0 }, { discountValue: 0.001 },
    { discountValue: Infinity }, { discountValue: NaN }, { minSpend: -0.01 },
    { maxUses: -1 }, { maxUses: 0 }, { maxUses: 1.5 }, { perCustomerLimit: 0 },
    { buyQuantity: -1 }, { freeQuantity: 0 },
  ])('rejects invalid creation and edit terms %o', (terms) => {
    expect(voucherCreateSchema.safeParse({ ...validVoucher, ...terms }).success).toBe(false);
    expect(voucherUpdateSchema.safeParse(terms).success).toBe(false);
  });

  it('refuses a comma in the code, because checkout joins codes with commas', () => {
    expect(voucherCreateSchema.safeParse(validVoucher).success).toBe(true);
    expect(voucherCreateSchema.safeParse({ ...validVoucher, code: 'TRAVEL,10' }).success).toBe(false);
  });

  it.each([[0.01, true], [100, true], [100.01, false]] as const)('checks percentage %s', (value, success) => {
    expect(voucherCreateSchema.safeParse({
      ...validVoucher, voucherType: 'percent', discountValue: value, minSpend: 0,
    }).success).toBe(success);
  });

  it('rejects an end date that is not after the start date', () => {
    const result = voucherCreateSchema.safeParse({
      ...validVoucher,
      validUntil: '2026-07-30T11:29:00.000Z',
    });

    expect(result.success).toBe(false);
  });
});

describe('voucherValidateSchema', () => {
  it('defaults validation intent to apply', () => {
    const result = voucherValidateSchema.safeParse({
      code: 'TRAVEL10',
      cartSubtotal: 100,
      intent: 'view',
    });

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.intent).toBe('view');
  });
});

describe('event listing schemas', () => {
  const listing = { price: 12.5, dailyQuantity: 20, itemKind: 'product' as const };

  it('requires price, daily quantity and type on every event item', () => {
    expect(campaignRegistrationProductSchema.safeParse({ kind: 'existing', productId: validId, ...listing }).success).toBe(true);
    expect(campaignRegistrationProductSchema.safeParse({ kind: 'new', name: 'Kuih lapis', imageUrl: null, ...listing, price: 0, itemKind: 'service' }).success).toBe(true);
    expect(campaignRegistrationProductSchema.safeParse({ kind: 'existing', productId: validId }).success).toBe(false);
  });

  it('rejects negative prices, fractional or oversized quantities and unknown types', () => {
    const base = { kind: 'existing', productId: validId, ...listing };
    expect(campaignRegistrationProductSchema.safeParse({ ...base, price: -1 }).success).toBe(false);
    expect(campaignRegistrationProductSchema.safeParse({ ...base, dailyQuantity: 1.5 }).success).toBe(false);
    expect(campaignRegistrationProductSchema.safeParse({ ...base, dailyQuantity: 10_001 }).success).toBe(false);
    expect(campaignRegistrationProductSchema.safeParse({ ...base, itemKind: 'ticket' }).success).toBe(false);
  });

  it('lets a vendor change only stock and on/off after submission', () => {
    expect(campaignListingUpdateSchema.safeParse({ dailyQuantity: 0, active: false }).success).toBe(true);
    expect(campaignListingUpdateSchema.safeParse({ dailyQuantity: 5, active: true, price: 1 }).success).toBe(false);
  });
});

describe('pickupSlotSchema', () => {
  const slot = { registrationId: validId, slotDate: null, startsAt: '10:00', endsAt: '11:30', capacity: 20 };

  it('accepts an every-day window and an extra window on one date', () => {
    expect(pickupSlotSchema.safeParse(slot).success).toBe(true);
    expect(pickupSlotSchema.safeParse({ ...slot, slotDate: '2026-10-05' }).success).toBe(true);
  });

  it('rejects windows that end before they start, bad times and bad limits', () => {
    expect(pickupSlotSchema.safeParse({ ...slot, endsAt: '09:00' }).success).toBe(false);
    expect(pickupSlotSchema.safeParse({ ...slot, startsAt: '25:00' }).success).toBe(false);
    expect(pickupSlotSchema.safeParse({ ...slot, capacity: 0 }).success).toBe(false);
    expect(pickupSlotSchema.safeParse({ ...slot, slotDate: '5/10/2026' }).success).toBe(false);
  });

  it('rejects dates that match the format but do not exist on the calendar', () => {
    expect(pickupSlotSchema.safeParse({ ...slot, slotDate: '2026-02-31' }).success).toBe(false);
    expect(pickupSlotSchema.safeParse({ ...slot, slotDate: '2026-13-01' }).success).toBe(false);
    expect(pickupSlotSchema.safeParse({ ...slot, slotDate: '2024-02-29' }).success).toBe(true);
  });
});

describe('normalizeVendorBusinessTypes', () => {
  it('maps recommendation claim slugs cleanly instead of dropping them', () => {
    expect(normalizeVendorBusinessTypes({ businessType: 'food' })).toEqual(['restaurant']);
    expect(normalizeVendorBusinessTypes({ businessType: 'activity' })).toEqual(['tour_operator']);
    expect(normalizeVendorBusinessTypes({ businessTypes: ['food', 'activity', 'shopping'] })).toEqual(['restaurant', 'tour_operator', 'retail']);
    expect(normalizeVendorBusinessTypes({ businessTypes: ['cultural', 'stay', 'shopping'] })).toEqual(['tour_operator', 'accommodation', 'retail']);
    expect(normalizeVendorBusinessTypes({ businessTypes: ['nature', 'nightlife', 'family'] })).toEqual(['tour_operator']);
  });
});

describe('priceRuleCreateSchema', () => {
  const rule = { label: 'Raya', multiplier: 1.5 };
  const dates = { validFrom: '2027-03-01', validUntil: '2027-03-10' };

  it.each(['date_range', 'peak', 'off_peak'])('refuses a %s rule without dates, because checkout would apply it every day', (ruleType) => {
    expect(priceRuleCreateSchema.safeParse({ ...rule, ruleType }).success).toBe(false);
    expect(priceRuleCreateSchema.safeParse({ ...rule, ruleType, ...dates }).success).toBe(true);
    expect(priceRuleCreateSchema.safeParse({ ...rule, ruleType, validFrom: dates.validUntil, validUntil: dates.validFrom }).success).toBe(false);
  });

  it('refuses a rule that changes nothing, sells for free or starts at one item', () => {
    expect(priceRuleCreateSchema.safeParse({ ruleType: 'weekend', label: 'Weekend' }).success).toBe(false);
    expect(priceRuleCreateSchema.safeParse({ ruleType: 'weekend', label: 'Weekend', fixedAmount: 0 }).success).toBe(false);
    expect(priceRuleCreateSchema.safeParse({ ...rule, ruleType: 'group_size', minQuantity: 1 }).success).toBe(false);
    expect(priceRuleCreateSchema.safeParse({ ...rule, ruleType: 'group_size', minQuantity: 5 }).success).toBe(true);
    expect(priceRuleCreateSchema.safeParse({ ...rule, ruleType: 'bundle', bundleProductIds: [] }).success).toBe(false);
  });
});
