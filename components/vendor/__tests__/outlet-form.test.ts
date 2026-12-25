import { describe, expect, it } from 'vitest';
import { outletFormDefaults, optionalBoolean, optionalNumber } from '@/components/vendor/outlet-form';
import { outletCreateSchema } from '@/lib/validation/vendor-schemas';

const savedOutlet = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Flow Kopi',
  address: '12 Jalan Genting Klang',
  welcomeEnabled: false,
  wheelchairAccessible: true,
  petFriendly: false,
  foodServiceModes: ['takeaway' as const],
  badgeSlugs: [],
  accommodationTypeSlugs: [],
};

describe('outlet form values', () => {
  it('opens a saved outlet with values the save schema accepts, so an edit can be saved', () => {
    const parsed = outletCreateSchema.safeParse(outletFormDefaults(savedOutlet));
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(parsed.data).toMatchObject({ wheelchairAccessible: true, petFriendly: false, foodServiceModes: ['takeaway'], welcomeEnabled: false });
  });

  it('starts a new outlet in Malaysia with the welcome message on', () => {
    expect(outletFormDefaults(undefined)).toEqual({ country: 'Malaysia', welcomeEnabled: true });
  });

  it('keeps a saved yes or no when the select was not touched', () => {
    expect([true, 'true', false, 'false', '', null, undefined].map(optionalBoolean)).toEqual([true, true, false, false, null, null, null]);
  });

  it('treats an empty coordinate as not given and keeps zero and real numbers', () => {
    expect(optionalNumber('')).toBeUndefined();
    expect(optionalNumber(null)).toBeUndefined();
    expect(optionalNumber('0')).toBe(0);
    expect(optionalNumber('101.7169')).toBe(101.7169);
    expect(outletCreateSchema.safeParse({ name: 'New branch', lat: optionalNumber(''), lng: optionalNumber('') }).success).toBe(true);
  });
});
