import { describe, expect, it, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getMalaysiaTodayDate,
  malaysiaDateEndIso,
  malaysiaDateStartIso,
  parseMalaysiaDateFilterParam,
  shiftMalaysiaDate,
} from '@/lib/datetime/malaysia';

const revalidateTagMock = vi.fn();

vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: (...args: unknown[]) => revalidateTagMock(...args),
}));

vi.mock('@/backend/domains/catalogue', () => ({}));
vi.mock('@/lib/supabase/public', () => ({ createPublicClient: vi.fn() }));

describe('Pre-launch Batch 2: data flow, cache revalidation, MYT boundaries, and cold-start safety', () => {
  beforeEach(() => {
    revalidateTagMock.mockReset();
  });

  it('revalidates selected public catalogue tags with immediate expiry', async () => {
    const { revalidatePublicCatalogue, PUBLIC_CATALOGUE_TAGS } = await import('@/lib/cache/revalidate-catalogue');
    revalidatePublicCatalogue({ vendors: true, outlets: true, activities: true, promotions: true, vendorMedia: true });

    expect(revalidateTagMock).toHaveBeenCalledWith(PUBLIC_CATALOGUE_TAGS.vendors, { expire: 0 });
    expect(revalidateTagMock).toHaveBeenCalledWith(PUBLIC_CATALOGUE_TAGS.outlets, { expire: 0 });
    expect(revalidateTagMock).toHaveBeenCalledWith(PUBLIC_CATALOGUE_TAGS.activities, { expire: 0 });
    expect(revalidateTagMock).toHaveBeenCalledWith(PUBLIC_CATALOGUE_TAGS.promotions, { expire: 0 });
    expect(revalidateTagMock).toHaveBeenCalledWith(PUBLIC_CATALOGUE_TAGS.vendorMedia, { expire: 0 });
  });

  it('computes Malaysia UTC+8 day boundaries and validates query date filters safely', () => {
    // 2026-08-15 17:30 UTC is already 2026-08-16 01:30 MYT
    const lateUtc = new Date('2026-08-15T17:30:00.000Z');
    expect(getMalaysiaTodayDate(lateUtc)).toBe('2026-08-16');
    expect(shiftMalaysiaDate(-1, lateUtc)).toBe('2026-08-15');
    expect(malaysiaDateStartIso('2026-08-16')).toBe('2026-08-15T16:00:00.000Z');
    expect(malaysiaDateEndIso('2026-08-16')).toBe('2026-08-16T15:59:59.999Z');

    expect(parseMalaysiaDateFilterParam(null, 'start')).toEqual({ ok: true, iso: null });
    expect(parseMalaysiaDateFilterParam('2026-08-16', 'start')).toEqual({ ok: true, iso: '2026-08-15T16:00:00.000Z' });
    expect(parseMalaysiaDateFilterParam('2026-08-16', 'end')).toEqual({ ok: true, iso: '2026-08-16T15:59:59.999Z' });
    expect(parseMalaysiaDateFilterParam('2026-08-16T10:00:00+08:00', 'start')).toEqual({ ok: true, iso: '2026-08-16T02:00:00.000Z' });
    expect(parseMalaysiaDateFilterParam('2026-02-31', 'start')).toEqual({ ok: false });
    expect(parseMalaysiaDateFilterParam('2026-02-31T10:00:00Z', 'start')).toEqual({ ok: false });
    expect(parseMalaysiaDateFilterParam('not-a-date', 'end')).toEqual({ ok: false });
  });

  it('removes fake demo contact fallbacks from public outlet profile helpers', () => {
    const source = readFileSync(resolve(process.cwd(), 'lib/customer/outlet-shop.ts'), 'utf8');
    expect(source).not.toContain('5555 0199');
    expect(source).not.toContain('@demo.local');
    expect(source).not.toContain('DEFAULT_OPERATING_HOURS');
  });

  it('redirects /vendor/register (including trailing slash) at proxy boundary to /vendor-invite preserving query params', () => {
    const proxySource = readFileSync(resolve(process.cwd(), 'lib/supabase/proxy.ts'), 'utf8');
    expect(proxySource).toContain("pathname.replace(/\\/+$/, '') === '/vendor/register'");
    expect(proxySource).toContain('/vendor-invite');
  });

  it('locks public GET /api/vendors to approved vendors and active/approved outlets, scopes orders user search, and removes mock tng cron from vercel.json', () => {
    const vendorsRoute = readFileSync(resolve(process.cwd(), 'app/api/vendors/route.ts'), 'utf8');
    expect(vendorsRoute).toContain(".eq('status', 'approved')");
    expect(vendorsRoute).not.toContain("url.searchParams.get('status')");
    expect(vendorsRoute).toContain('outlets!outlets_vendor_id_fkey!inner');
    expect(vendorsRoute.indexOf(".eq('outlets.status', 'active')")).toBeLessThan(
      vendorsRoute.indexOf('if (city)'),
    );

    const ordersRoute = readFileSync(resolve(process.cwd(), 'app/api/vendors/[vendorId]/orders/route.ts'), 'utf8');
    expect(ordersRoute).toContain('users!inner(full_name, email)');
    expect(ordersRoute).not.toContain("supabase.from('users').select('id')");

    const vercelConfig = readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8');
    expect(vercelConfig).not.toContain('tng-mock-callbacks');
  });

  it('wires public cache revalidation into all vendor/outlet/admin mutation endpoints', () => {
    const helperFiles = [
      'app/api/admin/vendors/[id]/suspend/route.ts',
      'app/api/admin/vendors/[id]/approve/route.ts',
      'app/api/vendors/[vendorId]/route.ts',
      'app/api/vendors/[vendorId]/outlets/route.ts',
      'app/api/vendors/[vendorId]/outlets/[outletId]/route.ts',
      'app/api/vendors/[vendorId]/outlets/[outletId]/page/publish/route.ts',
      'app/api/vendors/[vendorId]/outlets/[outletId]/hotel-profile/route.ts',
      'app/api/vendors/[vendorId]/outlets/[outletId]/hotel-profile/photos/route.ts',
      'app/api/vendors/[vendorId]/media/gallery/route.ts',
      'app/api/vendors/[vendorId]/event-promotions/[id]/pay/route.ts',
      'app/api/stripe/webhook/route.ts',
      'app/api/admin/event-promotions/[id]/route.ts',
      'app/api/vendors/[vendorId]/vouchers/route.ts',
      'app/api/vendors/[vendorId]/vouchers/[voucherId]/route.ts',
      'app/api/vendors/[vendorId]/vouchers/[voucherId]/review/route.ts',
      'app/api/vendors/[vendorId]/vouchers/bulk/route.ts',
      'app/api/vendors/[vendorId]/featured-products/route.ts',
      'app/api/vendors/[vendorId]/batch/route.ts',
      'app/api/vendors/[vendorId]/products/[productId]/variants/route.ts',
      'app/api/vendors/[vendorId]/products/[productId]/variants/[variantId]/route.ts',
      'app/api/vendors/[vendorId]/products/[productId]/price-rules/route.ts',
      'app/api/vendors/[vendorId]/products/[productId]/price-rules/[ruleId]/route.ts',
    ];
    for (const file of helperFiles) {
      const content = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(content, `${file} must call revalidatePublicCatalogue`).toContain('revalidatePublicCatalogue');
    }
    // Vendor and product names also appear in the public event list.
    expect(readFileSync(resolve(process.cwd(), 'app/api/vendors/[vendorId]/route.ts'), 'utf8')).toContain('promotions: true');
    expect(readFileSync(resolve(process.cwd(), 'app/api/vendors/[vendorId]/products/[productId]/route.ts'), 'utf8')).toContain("revalidateTag('promotions'");
    const catalogueReviews = readFileSync(resolve(process.cwd(), 'app/api/admin/catalogue/reviews/route.ts'), 'utf8');
    expect(catalogueReviews).toContain("revalidateTag('activities'");
    expect(catalogueReviews).toContain("revalidateTag('outlets'");
    expect(catalogueReviews).toContain("revalidateTag('vendors'");
  });
});
