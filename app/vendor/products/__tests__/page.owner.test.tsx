import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { findElements, installTestDom, TestElement } from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({ roles: [] as string[], query: '', product: {} as Record<string, unknown>, form: vi.fn(), details: vi.fn(), replace: vi.fn() }));
vi.mock('react-i18next', () => { const t = (key: string) => key; const i18n = { language: 'en', resolvedLanguage: 'en', exists: () => false }; return { useTranslation: () => ({ t, i18n }) }; });
vi.mock('next/link', () => ({ default: () => null }));
vi.mock('next/navigation', () => {
  const router = { push: vi.fn(), replace: mocks.replace };
  return { useRouter: () => router, usePathname: () => '/vendor/products', useSearchParams: () => new URLSearchParams(mocks.query) };
});
vi.mock('@/hooks/use-auth', () => {
  const user = { activeVendorId: 'vendor-1', activeOutletIds: ['outlet-1'], get roles() { return mocks.roles; } };
  return { useAuth: () => ({ user }) };
});
vi.mock('@/lib/supabase/client', () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { createClient: () => ({ channel: () => channel, removeChannel: async () => undefined }) };
});
vi.mock('@/components/providers/action-feedback', () => ({ useActionFeedback: () => ({ showFeedback: vi.fn() }) }));
vi.mock('@/components/providers/app-dialog', () => ({ useAppDialog: () => ({ confirm: vi.fn() }) }));
vi.mock('@/components/shared/share-button', () => ({ ShareButton: () => null }));
vi.mock('@/components/shared/pagination', () => ({ Pagination: () => null }));
vi.mock('@/components/vendor/vendor-list-filters', () => ({ VendorListFilters: () => null }));
vi.mock('@/components/vendor/batch-action-bar', () => ({ default: () => null }));
vi.mock('@/components/vendor/product-form', () => ({ default: (props: object) => { mocks.form(props); return <i data-form="" />; } }));
vi.mock('@/components/vendor/product-details-page', () => ({ default: (props: object) => { mocks.details(props); return null; } }));

import VendorProductsPage from '../page';

const listing = {
  id: 'product-1', outlet_id: 'outlet-1', name: 'Nasi lemak', product_type: 'food', base_price: 12, status: 'active', review_status: 'approved',
  category_id: 'cat-food', type_slugs: ['malay'], requires_booking: false, availableStock: 4, inventoryConfigured: true,
};
let document: ReturnType<typeof installTestDom>;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;

beforeAll(async () => {
  document = installTestDom();
  // The row ignores clicks that land on its own buttons, which is every click here.
  Object.assign(TestElement.prototype, { closest: () => ({}) });
  ({ createRoot } = await import('react-dom/client'));
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.query = '';
  mocks.product = listing;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: true,
    json: async () => ({ data: url.includes('/products?') ? { items: [mocks.product] } : { items: [], featuredProductIds: [] } }),
  })));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); vi.unstubAllGlobals(); });

async function render(role: string, product: object = {}) {
  mocks.roles = [role];
  mocks.product = { ...listing, ...product };
  await act(async () => { root.render(<VendorProductsPage />); });
}
const labelled = (label: string) => findElements(container, (element) => element.getAttribute('aria-label') === label);
const forms = () => findElements(container, (element) => element.hasAttribute('data-form'));

describe('vendor products page by role', () => {
  it('gives the owner Edit listing, but no Add, archive or restore', async () => {
    await render('vendor_owner');
    expect(labelled('ui.products.editListing').length).toBeGreaterThan(0);
    expect(labelled('ui.products.archiveListing')).toEqual([]);
    expect(labelled('ui.products.restoreListing')).toEqual([]);
    expect(container.textContent).not.toContain('ui.products.addListing');

    await act(async () => { labelled('ui.products.editListing')[0].click(); });
    expect(mocks.form).toHaveBeenLastCalledWith(expect.objectContaining({
      contentOnly: true, initialData: expect.objectContaining({ id: 'product-1', reviewStatus: 'approved', typeSlugs: ['malay'] }),
    }));
  });

  it.each([{ status: 'archived' }, { status: 'inactive', review_status: 'draft' }])('offers the owner no edit on a locked listing %o', async (state) => {
    await render('vendor_owner', state);
    expect(container.textContent).toContain('Nasi lemak');
    expect(labelled('ui.products.editListing')).toEqual([]);
    expect(labelled('ui.products.restoreListing')).toEqual([]);
  });

  it('never opens the create form for the owner', async () => {
    mocks.query = 'create=1';
    await render('vendor_owner');
    expect(mocks.replace).toHaveBeenCalled();
    expect(forms()).toEqual([]);
  });

  it('keeps every action for the manager and passes the saved types to the full form', async () => {
    await render('outlet_manager', { status: 'inactive', review_status: 'draft' });
    expect(labelled('ui.products.archiveListing').length).toBeGreaterThan(0);
    expect(container.textContent).toContain('ui.products.addListing');
    await act(async () => { labelled('ui.products.editListing')[0].click(); });
    expect(mocks.form).toHaveBeenLastCalledWith(expect.objectContaining({ contentOnly: false, initialData: expect.objectContaining({ typeSlugs: ['malay'] }) }));
  });

  it.each([['vendor_owner', false], ['outlet_manager', true]])('lets %s edit from the details page without opening stock and price', async (role, canManageOutlet) => {
    await render(role);
    const name = findElements(container, (element) => element.tagName === 'BUTTON' && element.textContent === 'Nasi lemak')[0];
    await act(async () => { name.click(); });
    expect(mocks.details).toHaveBeenLastCalledWith(expect.objectContaining({ canEditListing: true, canManageOutlet }));
  });
});
