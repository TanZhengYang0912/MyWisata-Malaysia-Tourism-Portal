import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers/demo';

async function bookingFixture(page: Page, calls: string[]) {
  const names = ['Amelia Tan', 'Daniel Wong', 'Nur Aisyah', 'Ethan Lim', 'Priya Nair', 'Adam Hakim', 'Chloe Lee', 'Hafiz Rahman', 'Sarah Ong', 'Jia Min'];
  const products = ['Langkawi SkyCab', 'Mangrove kayak tour', 'Island hopping', 'Sunset dinner cruise', 'SkyBridge walk'];
  const rows = names.map((full_name, i) => ({
    id: String(i), display_id: 'BK-' + (10842 - i * 7),
    customer: { full_name }, status: i === 4 ? 'cancelled' : i % 4 === 2 ? 'checked_in' : 'confirmed',
    slot: { starts_at: '2026-12-13T01:00:00Z', products: { name: products[i % 5] } },
    orderItem: { product_name: products[i % 5], quantity: 2, line_total: 170 + i * 20 },
  }));
  await page.route('**/api/vendors/*/**', async route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const endpoint = pathname.split('/').pop();
    calls.push(request.method() + ' ' + endpoint);
    if (request.method() !== 'GET') {
      const ids = endpoint === 'batch' ? request.postDataJSON().ids : [pathname.split('/').at(-2)];
      if (!['batch', 'checkin'].includes(endpoint || '')) return route.abort();
      const eligible = rows.filter(row => ids.includes(row.id) && row.status === 'confirmed');
      eligible.forEach(row => { row.status = 'checked_in'; });
      return route.fulfill({ json: { data: { updated: eligible.length, skipped: ids.length - eligible.length } } });
    }
    const status = searchParams.get('status');
    const items = endpoint === 'bookings'
      ? rows.filter(row => (!status || row.status === status) && row.customer.full_name.includes(searchParams.get('q') || ''))
      : endpoint === 'outlets' ? [{ id: 'sample', name: 'Oriental Village' }] : [];
    const stats = Object.fromEntries(['confirmed', 'checked_in', 'cancelled'].map(key => [key, rows.filter(row => row.status === key).length]));
    return route.fulfill({ json: { data: { items, stats, pagination: { page: 1, totalPages: 1, pageSize: 10, total: items.length } } } });
  });
}

for (const email of ['vendor.owner@demo.local', 'outlet.manager@demo.local']) {
  test('Bookings glass and isolation ' + email, async ({ page }) => {
    test.setTimeout(150_000);
    await signIn(page, email);
    const calls: string[] = [];
    await bookingFixture(page, calls);
    await page.goto('/vendor/bookings');
    const rows = page.locator('article:visible');
    await expect(rows).toHaveCount(10);
    await expect(page.locator('[data-vp-workspace="bookings"]')).toBeVisible();
    await expect(page.locator('.vp-landscape')).toHaveCount(0);
    await page.keyboard.press('Control+k');
    await expect(page.locator('[data-vp-spotlight]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-vp-command]')).toBeFocused();
    const trigger = rows.first().getByText('Amelia Tan');
    await trigger.click();
    await expect(page.locator('[data-vp-inspector]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await page.getByRole('searchbox').fill('Amelia');
    await expect(rows).toHaveCount(1);
    await page.getByRole('searchbox').clear();
    await expect(rows).toHaveCount(10);
    await rows.first().getByRole('checkbox').check();
    await rows.nth(1).getByRole('checkbox').check();
    await page.locator('[data-vp-dock] .vp-btn-primary').click();
    await expect(page.locator('[data-vp-dock]')).toHaveCount(0);
    await rows.nth(3).locator('.vp-btn-row-action').click();
    await expect.poll(() => calls.filter(call => call.startsWith('POST'))).toEqual(['POST batch', 'POST checkin']);
    await expect(rows.nth(3).locator('.vp-btn-row-action')).toHaveCount(0);
    await expect(rows).toHaveCount(10);
    await page.goto('/vendor/orders');
    await expect(page.locator('[data-vp-workspace="orders"]')).toBeVisible();
    await expect(page.locator('[data-vp-shell]')).toHaveCount(1);
    await expect(page.locator('.vp-landscape')).toHaveCount(0);
    if (email === 'vendor.owner@demo.local') {
      await page.goto('/vendor/outlets/studio');
      await expect(page.locator('[data-vp-shell]')).toHaveCount(0);
    }
  });
}
