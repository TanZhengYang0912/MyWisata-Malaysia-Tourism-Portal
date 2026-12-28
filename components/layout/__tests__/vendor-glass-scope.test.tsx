import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import VendorPortalShell, { resolveVendorGlassScope } from '../vendor-portal-shell';

let currentPath = '';
vi.mock('next/navigation', () => ({ usePathname: () => currentPath }));
vi.mock('../vendor-header', () => ({ default: () => <header /> }));
vi.mock('../vendor-sidebar', () => ({ default: () => <aside /> }));
vi.mock('../vendor-access-gate', () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock('../workspace-guard', () => ({ WorkspaceGuard: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/components/vendor/vendor-primitives', () => ({ VendorRouteStage: ({ children }: { children: ReactNode }) => children }));

function shell(route: string) {
  currentPath = route;
  return renderToStaticMarkup(<VendorPortalShell>workspace</VendorPortalShell>);
}

it.each([
  // P2
  ['/vendor/bookings', 'bookings'],
  // P3
  ['/vendor/orders', 'orders'],
  ['/vendor/products', 'products'],
  ['/vendor/vouchers', 'vouchers'],
  ['/vendor/redemptions', 'redemptions'],
  ['/vendor/scanner', 'scanner'],
  // P4A
  ['/vendor/dashboard', 'dashboard'],
  ['/vendor/analytics', 'analytics'],
  ['/vendor/wallet', 'wallet'],
  // P4B
  ['/vendor/events', 'events'],
  ['/vendor/events/event-123', 'events-detail'],
  ['/vendor/event-orders', 'event-orders'],
  ['/vendor/event-promotions', 'event-promotions'],
  // P4C
  ['/vendor/inbox', 'inbox'],
  ['/vendor/announcements', 'announcements'],
  ['/vendor/announcements/ann-456', 'announcements-detail'],
  // P4D
  ['/vendor/outlets', 'outlets'],
  ['/vendor/listings', 'listings'],
  ['/vendor/profile', 'profile'],
  ['/vendor/register', 'register'],
])('opts in %s with pure optical glass scope %s and zero decorative scenery', (route, scope) => {
  expect(resolveVendorGlassScope(route)).toBe(scope);
  const html = shell(route);
  expect(html).toContain(`data-vp-shell="${scope}"`);
  expect(html).toContain('data-vp-material="solid"');
  expect(html).toContain(`data-vp-workspace="${scope}"`);
  expect(html).not.toContain('vp-landscape');
  expect(html).not.toContain('vp-ridge');
  expect(html).not.toContain('vp-cabin');
});

it.each([
  '/vendor',
  '/vendor/bookings/archive',
  '/vendor/outlets/studio',
  '/vendor/outlets/studio/preview',
  '/vendor/events/a/nested',
  '/vendor/announcements/a/nested',
  '/vendor/unknown-route',
  '/admin/dashboard',
  '/customer/orders',
])('keeps protected and unknown route %s off the glass shell', (route) => {
  expect(resolveVendorGlassScope(route)).toBeNull();
  const html = shell(route);
  expect(html).not.toContain('data-vp-');
  expect(html.includes('data-vendor-canvas')).toBe(!route.startsWith('/vendor/outlets/studio'));
  expect(html).toContain('workspace');
});

it('keeps Shop Basic Info entry points and scanner viewfinder isolated as solid surfaces without scenery CSS', () => {
  const root = process.cwd();
  const globalsCss = fs.readFileSync(path.join(root, 'app/globals.css'), 'utf8');
  expect(globalsCss).not.toContain('.vp-landscape');
  expect(globalsCss).not.toContain('--vp-window');
  expect(globalsCss).toContain('[data-vp-solid-surface="true"]');

  const outletsSource = fs.readFileSync(path.join(root, 'app/vendor/outlets/page.tsx'), 'utf8');
  const solidMatches = outletsSource.match(/data-vp-solid-surface="true"/g) ?? [];
  expect(solidMatches.length).toBeGreaterThanOrEqual(2);

  const scannerSource = fs.readFileSync(path.join(root, 'components/vendor/redemption-scanner.tsx'), 'utf8');
  expect(scannerSource).toContain('data-vp-solid-surface="true"');
});
