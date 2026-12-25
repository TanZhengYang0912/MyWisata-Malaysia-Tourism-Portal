import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('vendor mobile record lists and outlet cards', () => {
  it('shows redemption history as responsive mobile/tablet cards and keeps the desktop table', () => {
    const source = read('app/vendor/redemptions/page.tsx');
    expect(source).toContain('data-mobile-redemption-list');
    expect(source).toContain('sm:grid-cols-2 xl:hidden');
    expect(source).toContain('hidden overflow-x-auto xl:block');
  });

  it('shows event pickup orders as responsive mobile/tablet cards and keeps the desktop table', () => {
    const source = read('app/vendor/event-orders/page.tsx');
    expect(source).toContain('data-mobile-event-order-list');
    expect(source).toContain('sm:grid-cols-2 xl:hidden');
    expect(source).toContain('hidden overflow-x-auto xl:block');
  });

  it('uses one shared mobile card frame across all vendor and outlet list pages', () => {
    const routePaths = [
      'app/vendor/orders/page.tsx',
      'app/vendor/products/page.tsx',
      'app/vendor/vouchers/page.tsx',
      'app/vendor/redemptions/page.tsx',
      'app/vendor/bookings/page.tsx',
      'app/vendor/announcements/page.tsx',
      'app/vendor/events/page.tsx',
      'app/vendor/event-orders/page.tsx',
      'app/vendor/wallet/page.tsx',
      'app/vendor/listings/page.tsx',
      'app/vendor/outlets/page.tsx',
      'components/vendor/recent-transactions.tsx',
      'components/vendor/vendor-settlement-panel.tsx',
    ];

    for (const routePath of routePaths) {
      expect(read(routePath).includes('VendorMobileRecordCard'), `${routePath} should use VendorMobileRecordCard`).toBe(true);
    }
  });

  it('shows responsive mobile/tablet card grids and keeps desktop tables on remaining portal pages', () => {
    const cases: Array<[string, string]> = [
      ['app/vendor/bookings/page.tsx', 'data-mobile-booking-list'],
      ['app/vendor/bookings/page.tsx', 'data-mobile-slot-list'],
      ['app/vendor/announcements/page.tsx', 'data-mobile-announcement-list'],
      ['app/vendor/events/page.tsx', 'data-mobile-event-list'],
      ['app/vendor/wallet/page.tsx', 'data-mobile-wallet-tx-list'],
      ['app/vendor/listings/page.tsx', 'data-mobile-listing-list'],
      ['app/vendor/outlets/page.tsx', 'data-mobile-outlet-list'],
      ['components/vendor/recent-transactions.tsx', 'data-mobile-recent-orders-list'],
      ['components/vendor/vendor-settlement-panel.tsx', 'data-mobile-settlement-list'],
    ];

    for (const [filePath, marker] of cases) {
      const source = read(filePath);
      expect(source.includes(marker), `${filePath} should contain ${marker}`).toBe(true);
      expect(source.includes('sm:grid-cols-2'), `${filePath} should use sm:grid-cols-2`).toBe(true);
      expect(source.includes('xl:hidden'), `${filePath} should hide cards at xl`).toBe(true);
      expect(/xl:(block|grid)\b/.test(source), `${filePath} should show desktop layout at xl`).toBe(true);
    }
  });

  it('shows a responsive mobile/tablet products card grid and keeps the desktop table', () => {
    const source = read('app/vendor/products/page.tsx');

    expect(source.includes('data-mobile-product-list')).toBe(true);
    expect(source.includes('sm:grid-cols-2 xl:hidden')).toBe(true);
    expect(source.includes('hidden overflow-x-auto xl:block')).toBe(true);
  });

  it('shows a responsive mobile/tablet vouchers card grid and keeps the desktop table', () => {
    const source = read('app/vendor/vouchers/page.tsx');

    expect(source.includes('data-mobile-voucher-list')).toBe(true);
    expect(source.includes('sm:grid-cols-2 xl:hidden')).toBe(true);
    expect(source.includes('hidden overflow-x-auto xl:block')).toBe(true);
  });

  it('shows a responsive mobile/tablet orders card grid and preserves the desktop grid', () => {
    const source = read('app/vendor/orders/page.tsx');

    expect(source.includes('data-mobile-order-list')).toBe(true);
    expect(source.includes('sm:grid-cols-2 xl:hidden')).toBe(true);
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
