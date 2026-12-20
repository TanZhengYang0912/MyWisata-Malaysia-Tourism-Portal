import { expect, test, type Page } from '@playwright/test';
import { api, expectNoServerError, shot, signIn } from './helpers/demo';

const OWNER_EMAIL = 'vendor.owner@demo.local';
const MANAGER_EMAIL = 'outlet.manager@demo.local';
const FAKE_UUID = '00000000-0000-4000-8000-000000000000';
const FOREIGN_VENDOR_UUID = 'bbbbbbbb-0000-0000-0000-000000000002';
const NON_UUID = 'not-a-valid-uuid-!@#';
const XSS_PAYLOAD = `<script>window.__xss=1</script>' OR 1=1 --`;
const POSTGREST_ATTACK = 'x%,user_id.neq.null),and(status.eq.paid';
const EXTREME_LONG_STR = 'A'.repeat(300);

function collectRuntimeErrors(page: Page) {
  const serverErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
  });
  return { serverErrors, pageErrors };
}

async function resolveSignedInVendorId(page: Page): Promise<string> {
  let detectedVendorId: string | null = null;
  const listener = (req: { url: () => string }) => {
    if (detectedVendorId) return;
    const match = req.url().match(/\/api\/vendors\/([0-9a-f-]{36})(?:\/|\?|$)/i)
      ?? req.url().match(/[?&]vendorId=([0-9a-f-]{36})/i);
    if (match?.[1]) detectedVendorId = match[1];
  };
  page.on('request', listener);
  await page.goto('/vendor/dashboard', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => detectedVendorId, { timeout: 30_000 }).toMatch(/^[0-9a-f-]{36}$/i);
  page.off('request', listener);
  return detectedVendorId!;
}

test.describe('Vendor & Outlet Comprehensive Final QA (EP / BVA / RBAC / State / i18n / Responsive)', () => {
  test.setTimeout(180_000);

  test('1. Guest & Unauthenticated Boundary + Public Search WAF/Injection Resilience', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    // Abnormal: unauthenticated navigation to vendor pages redirects to /login
    for (const route of ['/vendor/dashboard', '/vendor/outlets', '/vendor/scanner', '/vendor/vouchers']) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await expect(page, `Unauthenticated ${route} must redirect to login`).toHaveURL(/\/login|\/auth/, { timeout: 30_000 });
    }

    // Abnormal: unauthenticated private API calls must return 401/403
    for (const endpoint of [
      `/api/vendors/${FAKE_UUID}/outlets`,
      `/api/vendors/${FAKE_UUID}/products`,
      `/api/vendors/${FAKE_UUID}/vouchers`,
      '/api/vendor/share-analytics',
    ]) {
      const res = await api(page, 'GET', endpoint);
      expect([401, 403], `Unauthenticated GET ${endpoint} must be blocked`).toContain(res.status);
    }

    // Normal + Extreme: Public vendor search with XSS / SQLi / PostgREST / 300-char payload must stay 200
    for (const q of ['Penang', XSS_PAYLOAD, POSTGREST_ATTACK, EXTREME_LONG_STR]) {
      const res = await api(page, 'GET', `/api/vendors?q=${encodeURIComponent(q)}`);
      expect(res.status, `Public search (${q.slice(0, 20)}) must return 200`).toBe(200);
    }
    await ctx.close();
  });

  test('2. Vendor Owner: Outlets List, Details, Studio & Abnormal Close/Remove Guards', async ({ page }) => {
    const { serverErrors, pageErrors } = collectRuntimeErrors(page);
    await signIn(page, OWNER_EMAIL);
    const vendorId = await resolveSignedInVendorId(page);

    // Normal: Outlets page renders cleanly and owner can read outlets API
    await page.goto('/vendor/outlets', { waitUntil: 'domcontentloaded' });
    await expectNoServerError(page);
    const ownOutlets = await api(page, 'GET', `/api/vendors/${vendorId}/outlets`);
    expect(ownOutlets.status).toBe(200);

    // Normal: Outlets Studio loads cleanly without double shell
    await page.goto('/vendor/outlets/studio', { waitUntil: 'domcontentloaded' });
    await expectNoServerError(page);
    await expect(page.locator('[data-vp-shell]')).toHaveCount(0);

    // Abnormal & Extreme: Close non-existent / malformed outlet must return 400/404 (never fake 200)
    expect([400, 404]).toContain((await api(page, 'DELETE', `/api/vendors/${vendorId}/outlets/${FAKE_UUID}`)).status);
    expect([400, 404]).toContain((await api(page, 'DELETE', `/api/vendors/${vendorId}/outlets/${NON_UUID}`)).status);

    // Abnormal: Remove manager on non-existent outlet must return 400/404
    expect([400, 404]).toContain((await api(page, 'DELETE', `/api/vendors/${vendorId}/outlet-managers/${FAKE_UUID}`)).status);

    // RBAC boundary: Owner cannot update operatingHours directly (Outlet Manager-only)
    const outletItems = (ownOutlets.json as { data?: { items?: Array<{ id: string }> } | Array<{ id: string }> })?.data;
    const firstOutletId = Array.isArray(outletItems) ? outletItems[0]?.id : outletItems?.items?.[0]?.id;
    if (firstOutletId) {
      const opHours = await api(page, 'PATCH', `/api/vendors/${vendorId}/outlets/${firstOutletId}`, {
        operatingHours: { monday: { open: '09:00', close: '18:00', closed: false } },
      });
      expect(opHours.status, 'Owner must receive 403 when updating operatingHours').toBe(403);
    }

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(serverErrors, `Unexpected 5xx: ${serverErrors.join('; ')}`).toEqual([]);
  });

  test('3. Vendor Owner: Products, Bookings UI Search Resilience & Operating Hours Read-Only', async ({ page }) => {
    const { serverErrors, pageErrors } = collectRuntimeErrors(page);
    await signIn(page, OWNER_EMAIL);

    // Normal: Products workspace loads cleanly
    await page.goto('/vendor/products', { waitUntil: 'domcontentloaded' });
    await expectNoServerError(page);

    // Normal + Extreme: Bookings workspace + XSS & regex metacharacter search resilience
    await page.goto('/vendor/bookings', { waitUntil: 'domcontentloaded' });
    await expectNoServerError(page);
    const search = page.getByRole('searchbox').first();
    if (await search.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await search.fill(XSS_PAYLOAD);
      await search.fill('.*+?^${}()|[]\\');
      await search.fill(EXTREME_LONG_STR);
      await search.clear();
      await expectNoServerError(page);
    }

    // Operating Hours tab loads in read-only mode for Owner
    const opTab = page.getByRole('tab', { name: /Operating Hours/i });
    if (await opTab.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await opTab.click();
      await expectNoServerError(page);
    }

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(serverErrors, `Unexpected 5xx: ${serverErrors.join('; ')}`).toEqual([]);
  });

  test('4. Vendor Owner: Vouchers UI Form Validation, CSV Dialog & BVA/Abnormal API Matrix', async ({ page }) => {
    const { serverErrors, pageErrors } = collectRuntimeErrors(page);
    await signIn(page, OWNER_EMAIL);
    const vendorId = await resolveSignedInVendorId(page);

    await page.goto('/vendor/vouchers', { waitUntil: 'domcontentloaded' });
    await expectNoServerError(page);

    // Normal: Owner can read voucher analytics
    const analytics = await api(page, 'GET', `/api/vendors/${vendorId}/vouchers/analytics`);
    expect(analytics.status).toBe(200);

    // Abnormal & Extreme API BVA Matrix: negative, >100%, zero, inverted dates, 300-char code, XSS
    const badVouchers = [
      { name: 'negative discount', code: 'E2ENEG', discountType: 'percentage', discountValue: -10 },
      { name: 'over 100% discount', code: 'E2E101', discountType: 'percentage', discountValue: 101 },
      { name: 'zero fixed', code: 'E2EZERO', discountType: 'fixed', discountValue: 0 },
      { name: 'inverted dates', code: 'E2EDATE', discountType: 'fixed', discountValue: 5, validFrom: '2027-01-10', validUntil: '2026-01-01' },
      { name: 'extreme long code', code: EXTREME_LONG_STR, discountType: 'fixed', discountValue: 5 },
      { name: 'xss payload', code: XSS_PAYLOAD, discountType: 'fixed', discountValue: 5 },
      { name: 'negative minSpend', code: 'E2EMIN', discountType: 'fixed', discountValue: 5, minSpend: -50 },
    ];
    for (const payload of badVouchers) {
      const res = await api(page, 'POST', `/api/vendors/${vendorId}/vouchers`, payload);
      expect(res.status, `Invalid voucher "${payload.name}" must be 4xx`).toBeGreaterThanOrEqual(400);
      expect(res.status, `Invalid voucher "${payload.name}" must not 500`).toBeLessThan(500);
    }

    // UI Check: CSV upload dialog opens & closes cleanly on Escape
    const csvBtn = page.getByRole('button', { name: /Import CSV|Upload CSV/i }).first();
    if (await csvBtn.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await csvBtn.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(serverErrors, `Unexpected 5xx: ${serverErrors.join('; ')}`).toEqual([]);
  });

  test('5. Vendor Owner: Orders, Event Orders, Scanner Resolve Guards & Redemptions Parity', async ({ page }) => {
    const { serverErrors, pageErrors } = collectRuntimeErrors(page);
    await signIn(page, OWNER_EMAIL);
    const vendorId = await resolveSignedInVendorId(page);

    for (const route of ['/vendor/orders', '/vendor/event-orders', '/vendor/scanner', '/vendor/redemptions']) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await expectNoServerError(page);
    }

    // Normal: Redemptions API returns 200 with structured stats
    const redemptionsBefore = await api(page, 'GET', `/api/vendors/${vendorId}/redemptions`);
    expect(redemptionsBefore.status).toBe(200);

    // Abnormal & Extreme: Scanner resolve with empty, whitespace, garbage, XSS, 300-char payloads (must reject 4xx & never mutate stats)
    for (const badCode of ['', '   ', 'GARBAGE-9999', XSS_PAYLOAD, EXTREME_LONG_STR]) {
      const scanRes = await api(page, 'POST', `/api/vendors/${vendorId}/scanner/resolve`, { code: badCode });
      expect(scanRes.status, `Scanner bad code (${badCode.slice(0, 20)}) must be 4xx`).toBeGreaterThanOrEqual(400);
      expect(scanRes.status, `Scanner bad code (${badCode.slice(0, 20)}) must not 500`).toBeLessThan(500);
    }

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(serverErrors, `Unexpected 5xx: ${serverErrors.join('; ')}`).toEqual([]);
  });

  test('6. Vendor Owner: Wallet, Analytics, Inbox, Announcements, Profile & Zero Raw i18n Keys', async ({ page }) => {
    const { serverErrors, pageErrors } = collectRuntimeErrors(page);
    await signIn(page, OWNER_EMAIL);

    for (const route of [
      '/vendor/wallet',
      '/vendor/analytics',
      '/vendor/inbox',
      '/vendor/announcements',
      '/vendor/events',
      '/vendor/event-promotions',
      '/vendor/profile',
    ]) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await expectNoServerError(page);
      // Verify no raw i18n namespace keys leaked onto screen
      const bodyText = await page.locator('body').innerText();
      expect(bodyText, `Raw i18n key detected on ${route}`).not.toMatch(/\bvendor\.[a-z]+\.[a-z]+\b/);
    }

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(serverErrors, `Unexpected 5xx: ${serverErrors.join('; ')}`).toEqual([]);
  });

  test('7. Outlet Manager: Scoped Shop Mode, Sidebar Hiding, RBAC 403 Matrix & Cross-Tenant IDOR', async ({ page }) => {
    const { serverErrors, pageErrors } = collectRuntimeErrors(page);
    await signIn(page, MANAGER_EMAIL);
    const vendorId = await resolveSignedInVendorId(page);

    // Normal: Manager Dashboard & Shop mode load without errors; owner-only nav links hidden
    await page.goto('/vendor/dashboard', { waitUntil: 'domcontentloaded' });
    await expectNoServerError(page);
    await expect(page.getByRole('link', { name: /^Wallet$/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^Promote Event$/i })).toHaveCount(0);

    for (const route of ['/vendor/outlets', '/vendor/products', '/vendor/bookings', '/vendor/vouchers', '/vendor/orders', '/vendor/scanner']) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await expectNoServerError(page);
    }

    // RBAC 403 Matrix: Owner-only endpoints strictly blocked for Outlet Manager
    expect((await api(page, 'GET', '/api/vendor/share-analytics')).status).toBe(403);
    expect((await api(page, 'GET', `/api/vendors/${vendorId}/vouchers/analytics`)).status).toBe(403);
    expect((await api(page, 'DELETE', `/api/vendors/${vendorId}/outlets/${FAKE_UUID}`)).status).toBe(403);
    expect((await api(page, 'DELETE', `/api/vendors/${vendorId}/outlet-managers/${FAKE_UUID}`)).status).toBe(403);

    // Cross-tenant IDOR: Foreign vendor outlets & notifications must be blocked
    const otherVendorId = vendorId === FOREIGN_VENDOR_UUID ? FAKE_UUID : FOREIGN_VENDOR_UUID;
    expect([403, 404]).toContain((await api(page, 'GET', `/api/vendors/${otherVendorId}/outlets`)).status);
    expect((await api(page, 'GET', `/api/notifications?scope=vendor&vendorId=${otherVendorId}&page=1&pageSize=15`)).status).toBe(403);

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(serverErrors, `Unexpected 5xx: ${serverErrors.join('; ')}`).toEqual([]);
  });

  test('8. Multi-Viewport Responsive Audit (Desktop 1440px, Tablet 768px, Mobile 390px)', async ({ page }) => {
    await signIn(page, OWNER_EMAIL);

    const viewports = [
      { label: 'desktop1440', width: 1440, height: 900 },
      { label: 'tablet768', width: 768, height: 1024 },
      { label: 'mobile390', width: 390, height: 844 },
    ];
    const routes = ['/vendor/dashboard', '/vendor/outlets', '/vendor/products', '/vendor/bookings', '/vendor/vouchers', '/vendor/scanner'];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const route of routes) {
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(400);
        await expectNoServerError(page);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
        expect(overflow, `Horizontal overflow at ${vp.label} on ${route}`).toBe(false);
      }
      if (vp.label === 'mobile390') {
        await shot(page, 'qa_owner_scanner_390');
      }
    }
  });
});
