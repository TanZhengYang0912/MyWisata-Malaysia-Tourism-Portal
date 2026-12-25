import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  buildProductFormDefaults,
  canProductKeepPrice,
  canProductRequireBooking,
  defaultRequiresBookingForType,
  usesBookingCapacity,
  usesStockInventory,
  validateProductReviewReadiness,
} from '@/lib/vendor/product-form-helpers';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/components/providers/action-feedback', () => ({
  useActionFeedback: () => ({ showFeedback: vi.fn() }),
}));
vi.mock('@/components/providers/app-dialog', () => ({
  useAppDialog: () => ({ confirm: vi.fn(async () => true) }),
}));
vi.mock('@/components/vendor/product-media-uploader', () => ({
  default: () => <div data-testid="media-uploader" />,
}));
vi.mock('@/components/vendor/ai-writing-assistant', () => ({
  default: () => <div data-testid="ai-assistant" />,
}));
vi.mock('@/components/vendor/product-type-selector', () => ({
  ProductTypeSelector: () => <div data-testid="type-selector" />,
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          in: () => Promise.resolve({ data: [] }),
          order: () => Promise.resolve({ data: [] }),
          then: (resolve: (value: { data: unknown[] }) => unknown) => Promise.resolve({ data: [] }).then(resolve),
        }),
      }),
    }),
  }),
}));

import { productUpdateBaseSchema } from '@/lib/validation/vendor-schemas';
import ProductForm from '../product-form';

describe('product-form booking and availability helpers', () => {
  it('allows booking timeslots only for activities, experiences, and services', () => {
    expect(canProductRequireBooking('activity')).toBe(true);
    expect(canProductRequireBooking('experience')).toBe(true);
    expect(canProductRequireBooking('service')).toBe(true);
    expect(canProductRequireBooking('product')).toBe(false);
    expect(canProductRequireBooking('food')).toBe(false);
    expect(canProductRequireBooking('digital')).toBe(false);
    expect(defaultRequiresBookingForType('activity')).toBe(true);
    expect(defaultRequiresBookingForType('product')).toBe(false);
  });

  it('routes every product type and booking mode between stock, capacity, or digital delivery', () => {
    expect(usesStockInventory('product', false)).toBe(true);
    expect(usesBookingCapacity('product', false)).toBe(false);
    expect(usesStockInventory('product', true)).toBe(true);
    expect(usesBookingCapacity('product', true)).toBe(false);
    expect(usesStockInventory('food', false)).toBe(true);
    expect(usesStockInventory('digital', false)).toBe(false);
    expect(usesBookingCapacity('digital', true)).toBe(false);

    expect(usesBookingCapacity('activity', true)).toBe(true);
    expect(usesStockInventory('activity', true)).toBe(false);
    expect(usesBookingCapacity('activity', false)).toBe(false);
    expect(usesStockInventory('activity', false)).toBe(true);
  });

  it('keeps a free listing free but never turns a priced one free', () => {
    expect(canProductKeepPrice(0, 0)).toBe(true);
    expect(canProductKeepPrice(0, '0.00')).toBe(true);
    expect(canProductKeepPrice(12, 0)).toBe(true);
    expect(canProductKeepPrice(0, 25)).toBe(false);
    expect(canProductKeepPrice(0, undefined)).toBe(false);
    expect(canProductKeepPrice(-1, 0)).toBe(false);
    expect(canProductKeepPrice(Number.NaN, 0)).toBe(false);
  });

  it('clamps legacy non-bookable products with requiresBooking=true back to stock mode', () => {
    const defaults = buildProductFormDefaults({
      id: 'legacy-retail-1',
      productType: 'product',
      requiresBooking: true,
      ticketEntryPolicy: 'multi_entry',
      ticketEntryLimit: 5,
      ticketValidityDays: 60,
    });

    expect(defaults.requiresBooking).toBe(false);
    expect(defaults.ticketEntryPolicy).toBe('single_entry');
    expect(defaults.ticketEntryLimit).toBe(1);
    expect(defaults.ticketValidityDays).toBe(30);
  });

  it('keeps what only the page needs out of the form, or the strict check blocks every edit', () => {
    const { tags: _tags, ...defaults } = buildProductFormDefaults({
      id: '90cb5983-6de3-4b92-80d1-0e712d2167d3', outletId: '3d5a2eee-987f-4cb8-8802-827d3af64014', name: 'Workshop', productType: 'activity', requiresBooking: true,
      basePrice: 88, defaultCapacity: 4, inventoryConfigured: false, inventorySetupSingleEntry: true, reviewStatus: 'approved', listingStatus: 'active',
    });
    const result = productUpdateBaseSchema.safeParse(defaults);
    expect(result.error?.issues ?? []).toEqual([]);
  });

  it('checks booking capacity for bookable activities and stock for non-bookable activities', () => {
    const coverUrl = 'https://cdn.example.invalid/cover.jpg';
    expect(validateProductReviewReadiness({
      productType: 'activity',
      requiresBooking: true,
      coverUrl,
      defaultCapacity: 0,
    })).toEqual({
      defaultCapacity: 'Add a booking capacity before submitting this product for review.',
    });

    expect(validateProductReviewReadiness({
      productType: 'activity',
      requiresBooking: false,
      coverUrl,
      availableStock: 0,
    })).toEqual({
      availableStock: 'Add stock before submitting this product for review.',
    });

    expect(validateProductReviewReadiness({
      productType: 'activity',
      requiresBooking: false,
      coverUrl,
      availableStock: 25,
    })).toEqual({});
  });
});

describe('ProductForm booking and availability sections', () => {
  it('hides Requires Booking and Ticket admission for physical products and renders stock inputs', () => {
    const markup = renderToStaticMarkup(<ProductForm vendorId="vendor-1" />);

    expect(markup).not.toContain('productForm.requiresBooking');
    expect(markup).not.toContain('productForm.ticketAdmission');
    expect(markup).toContain('productForm.initialStock');
    expect(markup).toContain('productForm.lowStockAlert');
    expect(markup).not.toContain('productForm.defaultCapacity');
    expect(markup).toContain('productForm.types.product');
  });

  it('clamps legacy non-bookable products with requiresBooking=true so Availability is never blank', () => {
    const markup = renderToStaticMarkup(
      <ProductForm
        vendorId="vendor-1"
        initialData={{
          id: 'prod-1',
          productType: 'food',
          requiresBooking: true,
          basePrice: 18,
          availableStock: 12,
        }}
      />,
    );

    expect(markup).not.toContain('productForm.requiresBooking');
    expect(markup).not.toContain('productForm.ticketAdmission');
    expect(markup).toContain('productForm.initialStock');
    expect(markup).toContain('productForm.types.food');
  });

  it('shows Requires Booking, Ticket admission, and Default booking capacity for bookable activities', () => {
    const markup = renderToStaticMarkup(
      <ProductForm
        vendorId="vendor-1"
        initialData={{
          id: 'act-1',
          productType: 'activity',
          requiresBooking: true,
          basePrice: 65,
          defaultCapacity: 15,
        }}
      />,
    );

    expect(markup).toContain('productForm.requiresBooking');
    expect(markup).toContain('productForm.ticketAdmission');
    expect(markup).toContain('productForm.defaultCapacity');
    expect(markup).not.toContain('productForm.initialStock');
    expect(markup).toContain('productForm.types.activity');
  });

  it('shows stock inputs instead of booking capacity when an activity does not require booking timeslots', () => {
    const markup = renderToStaticMarkup(
      <ProductForm
        vendorId="vendor-1"
        initialData={{
          id: 'act-2',
          productType: 'activity',
          requiresBooking: false,
          basePrice: 88,
          availableStock: 30,
        }}
      />,
    );

    expect(markup).toContain('productForm.requiresBooking');
    expect(markup).not.toContain('productForm.ticketAdmission');
    expect(markup).toContain('productForm.initialStock');
    expect(markup).not.toContain('productForm.defaultCapacity');
  });

  it('hides Requires Booking and renders download asset controls for digital products', () => {
    const markup = renderToStaticMarkup(
      <ProductForm
        vendorId="vendor-1"
        initialData={{
          id: 'dig-1',
          productType: 'digital',
          requiresBooking: true,
          basePrice: 12,
        }}
      />,
    );

    expect(markup).not.toContain('productForm.requiresBooking');
    expect(markup).not.toContain('productForm.ticketAdmission');
    expect(markup).toContain('productForm.downloadUrl');
    expect(markup).not.toContain('productForm.initialStock');
    expect(markup).not.toContain('productForm.defaultCapacity');
  });
});
