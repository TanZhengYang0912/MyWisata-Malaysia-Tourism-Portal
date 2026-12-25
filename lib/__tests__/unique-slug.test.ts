import { describe, expect, it } from 'vitest';
import { uniqueSlug } from '@/lib/utils';

describe('uniqueSlug', () => {
  it('gives two shops with the same product name different slugs', () => {
    const [first, second] = [uniqueSlug('Nasi Lemak', 'product'), uniqueSlug('Nasi Lemak', 'product')];
    expect(first).toMatch(/^nasi-lemak-[0-9a-f]{8}$/);
    expect(second).not.toBe(first);
  });

  it('works for names without Latin letters', () => {
    expect(uniqueSlug('炒粿条', 'product')).toMatch(/^product-[0-9a-f]{8}$/);
    expect(uniqueSlug('云吞面', 'product')).not.toBe(uniqueSlug('云吞面', 'product'));
  });

  it('always fits the 100 character column', () => {
    const slug = uniqueSlug(`${'a'.repeat(90)} ${'long name '.repeat(20)}`, 'product');
    expect(slug.length).toBeLessThanOrEqual(100);
    expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(uniqueSlug('b'.repeat(255), 'shop', 80).length).toBe(80);
  });
});
