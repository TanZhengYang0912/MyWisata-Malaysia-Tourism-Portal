import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/vendor/orders', useRouter: () => ({}) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth.value }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/components/shared/notification-bell', () => ({ NotificationBell: () => null }));
vi.mock('@/components/layout/vendor-preferences-menu', () => ({ VendorPreferencesMenu: () => null }));
vi.mock('@/components/shared/global-command-palette', () => ({ GlobalCommandPalette: () => null }));

import VendorHeader from '../vendor-header';

const render = (shopLabel: string | null) => {
  auth.value = { shopLabel, isOutletManager: true };
  return renderToStaticMarkup(<VendorHeader />);
};

it('names the shop in full below the bar while the menu is closed, for a person with several', () => {
  const page = render('Batik House, Ipoh');
  expect(page).toMatch(/<\/header><p class="[^"]*break-words[^"]*lg:hidden">Batik House, Ipoh<\/p>/);
  expect(page).not.toContain('truncate">Batik');
});

it('stays as it is for a person with one shop', () => {
  expect(render(null)).not.toContain('lg:hidden');
});
