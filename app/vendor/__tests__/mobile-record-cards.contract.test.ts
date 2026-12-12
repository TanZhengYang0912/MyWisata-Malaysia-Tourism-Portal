import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('vendor mobile record lists and outlet cards', () => {
  it('shows redemption history as readable cards on phones and keeps the desktop table', () => {
    const source = read('app/vendor/redemptions/page.tsx');
    expect(source).toContain('data-mobile-redemption-list');
    expect(source).toContain('md:hidden');
    expect(source).toContain('hidden md:block');
  });

  it('shows event pickup orders as readable cards on phones and keeps the desktop table', () => {
    const source = read('app/vendor/event-orders/page.tsx');
    expect(source).toContain('data-mobile-event-order-list');
    expect(source).toContain('md:hidden');
    expect(source).toContain('hidden md:block');
  });

  it('uses one shared mobile card frame across orders, redemptions, and outlets', () => {
    const routePaths = [
      'app/vendor/orders/page.tsx',
      'app/vendor/redemptions/page.tsx',
      'app/vendor/outlets/page.tsx',
    ];

    for (const routePath of routePaths) {
      expect(read(routePath).includes('VendorMobileRecordCard')).toBe(true);
    }
  });

  it('shows a compact mobile orders list and preserves the desktop grid', () => {
    const source = read('app/vendor/orders/page.tsx');

    expect(source.includes('data-mobile-order-list')).toBe(true);
    expect(source.includes('xl:hidden')).toBe(true);
    expect(source.includes('hidden overflow-x-auto xl:block')).toBe(true);
    expect(source.includes('xl:grid-cols-[32px_minmax(145px,1.1fr)_minmax(190px,1.5fr)')).toBe(true);
  });

  it('uses normal mobile bottom spacing without the floating chat launcher', () => {
    const shell = read('components/layout/vendor-portal-shell.tsx');
    expect(shell.includes('pb-8')).toBe(true);
    expect(shell.includes('pb-24')).toBe(false);

    for (const routePath of [
      'app/vendor/orders/page.tsx',
      'app/vendor/redemptions/page.tsx',
    ]) {
      expect(read(routePath).includes('pb-0 lg:pb-24')).toBe(true);
    }

    const eventOrders = read('app/vendor/event-orders/page.tsx');
    expect(eventOrders.includes('pb-8')).toBe(true);
    expect(eventOrders.includes('pb-24')).toBe(false);
  });
});
