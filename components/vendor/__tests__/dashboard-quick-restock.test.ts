import { describe, expect, it } from 'vitest';
import { clampRestockQuantity } from '@/components/vendor/dashboard-quick-restock';

describe('clampRestockQuantity', () => {
  it('keeps on-hand stock at or above the reserved quantity', () => {
    expect(clampRestockQuantity(2, 5, 8)).toBe(5);
    expect(clampRestockQuantity(-10, 0, 3)).toBe(0);
  });

  it('rounds to whole units and caps at the API maximum', () => {
    expect(clampRestockQuantity(12.6, 0, 3)).toBe(13);
    expect(clampRestockQuantity(5_000_000, 0, 3)).toBe(999_999);
  });

  it('falls back to the current quantity when the input is empty or invalid', () => {
    expect(clampRestockQuantity(Number.NaN, 2, 7)).toBe(7);
  });
});
