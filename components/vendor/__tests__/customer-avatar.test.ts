import { describe, expect, it } from 'vitest';
import { CUSTOMER_AVATAR_HUES, customerAvatarHue } from '@/components/vendor/vendor-primitives';

describe('customerAvatarHue', () => {
  it('returns a deterministic palette hue for the same customer regardless of casing or whitespace', () => {
    const first = customerAvatarHue('Customer1@demo.local');
    const second = customerAvatarHue('  customer1@demo.local  ');

    expect(first).toBe(second);
    expect(CUSTOMER_AVATAR_HUES).toContain(first);
  });

  it('falls back to the primary palette hue when the seed is empty or missing', () => {
    expect(customerAvatarHue(undefined)).toBe(CUSTOMER_AVATAR_HUES[0]);
    expect(customerAvatarHue('')).toBe(CUSTOMER_AVATAR_HUES[0]);
    expect(customerAvatarHue('   ')).toBe(CUSTOMER_AVATAR_HUES[0]);
  });

  it('distributes distinct customers across valid hues within the curated pastel palette', () => {
    const hues = new Set([
      customerAvatarHue('alice@example.com'),
      customerAvatarHue('bob@example.com'),
      customerAvatarHue('chloe@example.com'),
      customerAvatarHue('dan@example.com'),
      customerAvatarHue('elena@example.com'),
      customerAvatarHue('farah@example.com'),
    ]);

    for (const hue of hues) {
      expect(CUSTOMER_AVATAR_HUES).toContain(hue);
    }
    expect(hues.size).toBeGreaterThan(1);
  });
});
