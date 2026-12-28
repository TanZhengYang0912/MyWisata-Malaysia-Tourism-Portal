import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth.value }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en', resolvedLanguage: 'en' } }) }));
vi.mock('@/components/providers/action-feedback', () => ({ useActionFeedback: () => ({ showFeedback: vi.fn() }) }));
vi.mock('@/components/providers/app-dialog', () => ({ useAppDialog: () => ({ confirm: vi.fn(), prompt: vi.fn() }) }));

import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';
import { EventListingsManager } from '../events/[id]/event-listings-manager';
import { PickupSlotsManager } from '../events/[id]/pickup-slots-manager';
import OutletManagerPanel from '@/components/vendor/outlet-manager-panel';

function signIn(role: 'owner' | 'event' | 'manager', status: string) {
  auth.value = { user: { activeVendorStatus: status }, isVendorOwner: role === 'owner', isEventVendor: role === 'event', isOutletManager: role === 'manager' };
}
const ReadOnly = () => <>{String(useVendorReadOnly())}</>;

describe('the portal of a suspended shop', () => {
  beforeEach(() => signIn('owner', 'suspended'));

  it.each([['owner', 'suspended', true], ['event', 'suspended', true], ['owner', 'approved', false], ['owner', 'pending', false], ['manager', 'suspended', false]] as const)(
    'for the %s of a shop that is %s: read-only is %s', (role, status, expected) => {
      signIn(role, status);
      expect(renderToStaticMarkup(<ReadOnly />)).toBe(String(expected));
    });

  const pickup = () => renderToStaticMarkup(<PickupSlotsManager vendorId="v" registrationId="r" onSaved={async () => undefined}
    slots={[{ id: 's', slotDate: null, startsAt: '10:00', endsAt: '11:00', capacity: 5 }]} location={{ startsOn: '2027-01-01', endsOn: '2027-01-02', opensAt: '10:00', closesAt: '20:00' }} />);
  const listings = () => renderToStaticMarkup(<EventListingsManager vendorId="v" onSaved={async () => undefined}
    listings={[{ id: 'l', name: 'Kaya bun', price: 5, imageUrl: null, productId: null, itemKind: 'product', dailyQuantity: 10, active: true }]} />);
  const managers = () => renderToStaticMarkup(<OutletManagerPanel vendorId="v" outletId="o" manager={{ id: 'm', fullName: 'Ali', email: 'ali@example.test' }} onChanged={() => undefined} />);

  it('shows pickup times, listings and managers without a way to change them', () => {
    expect(pickup()).toContain('ui.events.pickup.capacity');
    expect(pickup()).not.toContain('<button');
    expect(listings()).toContain('Kaya bun');
    expect(listings().match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(2);
    expect(managers()).toContain('Ali');
    expect(managers()).not.toContain('outletManager.removeAccess');
  });

  it('keeps those controls for an approved shop', () => {
    signIn('owner', 'approved');
    expect(pickup()).toContain('ui.events.pickup.addSlot');
    expect(listings()).not.toContain('disabled=""');
    expect(managers()).toContain('outletManager.removeAccess');
  });

  // The pages below are too large to render here; the server refuses these writes in any case.
  it.each([
    'app/vendor/bookings/page.tsx', 'app/vendor/products/page.tsx', 'app/vendor/vouchers/page.tsx', 'app/vendor/outlets/page.tsx', 'app/vendor/inbox/page.tsx',
    'app/vendor/event-promotions/page.tsx', 'app/vendor/profile/page.tsx', 'app/vendor/events/[id]/page.tsx', 'app/vendor/events/[id]/event-staff-manager.tsx', 'components/vendor/dashboard-quick-restock.tsx',
  ])('%s asks whether the shop is read-only', (file) => {
    expect(readFileSync(resolve(process.cwd(), file), 'utf8')).toMatch(/const readOnly = useVendorReadOnly\(\)/);
  });

  it('has no portal page that writes and was never checked for this', () => {
    const checked = new Set(['bookings', 'products', 'vouchers', 'outlets', 'inbox', 'event-promotions', 'profile', 'events/[id]',
      // Handing over paid orders stays open.
      'orders', 'scanner',
      // Reading an announcement, choosing a shop, appealing, and payouts, which the server pauses.
      'announcements', 'announcements/[id]', 'choose', 'suspension', 'wallet',
      // The gate keeps a suspended owner out of the page editor; registration is not for a shop that exists.
      'outlets/studio', 'register']);
    const writes = (directory: string): string[] => readdirSync(resolve(process.cwd(), 'app/vendor', directory), { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return entry.name === '__tests__' ? [] : writes(path);
      return entry.name === 'page.tsx' && /method: ?['"](POST|PATCH|PUT|DELETE)/.test(readFileSync(resolve(process.cwd(), 'app/vendor', path), 'utf8')) ? [directory] : [];
    });
    expect(writes('').filter((page) => !checked.has(page))).toEqual([]);
  });
});
