import { describe, expect, it } from 'vitest';
import { outletUpdateSchema } from '../vendor-schemas';

const ok = (value: Record<string, unknown>) => outletUpdateSchema.safeParse(value).success;

describe('outlet contact details shown to customers', () => {
  it('accepts numbers people can call and an empty field', () => {
    for (const phone of ['', '03-1234 5678', '012-345 6789', '+60 12-345 6789', '1300-88-1234', '+65 6123 4567']) expect(ok({ phone }), phone).toBe(true);
  });
  it('refuses text and numbers that are too short', () => {
    for (const phone of ['abc', 'call me', '12', '+60 1']) expect(ok({ phone }), phone).toBe(false);
  });
  it('needs a 5-digit postcode when one is given', () => {
    expect(ok({ postcode: '50450' })).toBe(true);
    expect(ok({ postcode: '' })).toBe(true);
    for (const postcode of ['ABC', '504', '504500']) expect(ok({ postcode }), postcode).toBe(false);
  });
});
