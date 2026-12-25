import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  resolve(process.cwd(), 'app/vendor/bookings/page.tsx'),
  'utf8',
);
const apiSource = readFileSync(
  resolve(process.cwd(), 'app/api/vendors/[vendorId]/bookings/route.ts'),
  'utf8',
);

describe('vendor reservation details layout', () => {
  it('opens reservation details in the smooth VendorSlideOver panel', () => {
    expect(source).toContain('VendorSlideOver');
    expect(source).toContain('open={Boolean(selectedBooking)}');
    expect(source).toContain('onClose={() => setSelectedBooking(null)}');
  });

  it('renders the existing product cover in the reservation list and details modal', () => {
    expect(source).toMatch(
      /import CompactThumbnail from ["']@\/components\/vendor\/compact-thumbnail["'];/,
    );
    expect(source).toMatch(
      /import \{ productImageUrl \} from ["']@\/lib\/storage\/product-image["'];/,
    );
    expect(source).toMatch(
      /src=\{productImageUrl\(\s*booking\.slot\?\.products\?\.cover_url \?\? booking\.orderItem\?\.products\?\.cover_url\s*,?\s*\)\}/,
    );
    expect(source).toMatch(
      /src=\{productImageUrl\(\s*selectedBooking\.slot\?\.products\?\.cover_url \?\? selectedBooking\.orderItem\?\.products\?\.cover_url\s*,?\s*\)\}/,
    );
  });

  it('uses the product category to show a stay range even for one night', () => {
    expect(source).toContain('booking.orderItem?.products?.categories?.slug === "accommodation"');
    expect(source).toContain('selectedBooking.orderItem?.products?.categories?.slug === "accommodation"');
    expect(apiSource).toContain("categories(slug)");
  });
});
