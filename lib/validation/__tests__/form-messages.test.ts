import { describe, expect, it } from 'vitest';
import { vendorFormResolver } from '@/lib/validation/form-messages';
import { outletCreateSchema, productCreateSchema, slotFormSchema, voucherCreateSchema } from '@/lib/validation/vendor-schemas';
import en from '@/app/i18n/locales/en/vendor.json';
import ms from '@/app/i18n/locales/ms/vendor.json';
import zh from '@/app/i18n/locales/zh-CN/vendor.json';

const locales = { en, ms, zh } as unknown as Record<string, { formErrors: Record<string, string> }>;

async function messages(schema: unknown, values: Record<string, unknown>, locale = 'en') {
  const t = (key: string, options?: Record<string, unknown>) => {
    const text = locales[locale].formErrors[key.replace('formErrors.', '')];
    if (!text) throw new Error(`Missing ${locale} ${key}`);
    return text.replace(/\{\{(\w+)\}\}/g, (_match, name) => String(options?.[name]));
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await vendorFormResolver(schema as any, t)(values, undefined, { fields: {}, shouldUseNativeValidation: false });
  return Object.fromEntries(Object.entries(result.errors).map(([field, error]) => [field, (error as { message?: string }).message]));
}

const technical = /too small|too big|invalid (input|uuid|number|string|option|local)|expected|received|NaN|undefined|unrecognized/i;

describe('vendor form messages', () => {
  it('tells a shop in plain words what to correct on a product', async () => {
    const errors = await messages(productCreateSchema, { name: 'A', basePrice: NaN, outletId: '', productType: 'food', availableStock: 1.5 });
    expect(errors).toMatchObject({ name: 'Enter at least 2 characters.', basePrice: 'Enter a number.', outletId: 'Choose an option.', availableStock: 'Enter a whole number.' });
    expect((await messages(productCreateSchema, { basePrice: 100_001 })).basePrice).toBe('Enter 100000 or less.');
    expect((await messages(productCreateSchema, { basePrice: 1.234 })).basePrice).toBe('Use no more than 2 decimal places.');
    expect((await messages(productCreateSchema, { basePrice: -5 })).basePrice).toBe('Enter 0 or more.');
  });

  it.each(['en', 'ms', 'zh'])('never shows validator wording on any vendor form (%s)', async (locale) => {
    const cases: Array<[unknown, Record<string, unknown>]> = [
      [productCreateSchema, {}],
      [productCreateSchema, { name: 'x'.repeat(300), basePrice: 'abc', outletId: 'x', productType: 'nope', coverUrl: 'x', requiresBooking: true }],
      [slotFormSchema, {}],
      [slotFormSchema, { outletId: '', productId: '', startsAt: '', endsAt: '', capacity: NaN }],
      [voucherCreateSchema, {}],
      [voucherCreateSchema, { code: 'A', name: 'B', voucherType: 'percent', discountValue: 101, maxUses: 0, perCustomerLimit: 1.5 }],
      [voucherCreateSchema, { code: 'ABC', name: 'BOGO', voucherType: 'bogo' }],
      [outletCreateSchema, { name: '', email: 'x', lat: 200 }],
    ];
    for (const [schema, values] of cases) {
      const shown = Object.values(await messages(schema, values, locale));
      expect(shown.length).toBeGreaterThan(0);
      for (const message of shown) {
        expect(message).toBeTruthy();
        expect(message).not.toMatch(technical);
      }
    }
  });
});
