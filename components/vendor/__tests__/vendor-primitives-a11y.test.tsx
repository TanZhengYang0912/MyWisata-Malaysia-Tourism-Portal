import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  MobilePageSelectionBar,
  PageSelectionCheckbox,
  UnderlineSectionTabs,
  UnderlineSectionTabsContent,
  UnderlineSectionTabsList,
  UnderlineTabs,
} from '../vendor-primitives';

describe('vendor-primitives accessibility and mobile selection', () => {
  it('renders UnderlineTabs list filters as pressed buttons inside a labeled group without orphaned tab roles', () => {
    const markup = renderToStaticMarkup(
      <UnderlineTabs
        ariaLabel="Order status filter"
        value="paid"
        onChange={() => undefined}
        options={[
          { value: 'all', label: 'All', count: 12 },
          { value: 'paid', label: 'Paid', count: 5 },
        ]}
      />,
    );

    expect(markup).toContain('role="group"');
    expect(markup).toContain('aria-label="Order status filter"');
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toContain('aria-pressed="false"');
    expect(markup).toContain('data-vp-tab-count=""');
    expect(markup).not.toContain('role="tablist"');
    expect(markup).not.toContain('role="tab"');
  });

  it('renders Radix-backed UnderlineSectionTabs with tablist, tab, aria-selected, and linked tabpanel semantics', () => {
    const markup = renderToStaticMarkup(
      <UnderlineSectionTabs value="identity" onValueChange={() => undefined}>
        <UnderlineSectionTabsList
          ariaLabel="Business profile sections"
          options={[
            { value: 'identity', label: 'Brand identity' },
            { value: 'visuals', label: 'Visuals & gallery' },
            { value: 'storefront', label: 'Storefront & link' },
          ]}
        />
        <UnderlineSectionTabsContent value="identity">Identity panel</UnderlineSectionTabsContent>
        <UnderlineSectionTabsContent value="visuals">Visuals panel</UnderlineSectionTabsContent>
        <UnderlineSectionTabsContent value="storefront">Storefront panel</UnderlineSectionTabsContent>
      </UnderlineSectionTabs>,
    );

    expect(markup).toContain('role="tablist"');
    expect(markup).toContain('aria-label="Business profile sections"');
    expect(markup).toContain('role="tab"');
    expect(markup).toContain('aria-selected="true"');
    expect(markup).toContain('role="tabpanel"');
    expect(markup).toContain('Identity panel');

    const controlsMatch = markup.match(/aria-selected="true"[^>]*aria-controls="([^"]+)"/)
      ?? markup.match(/aria-controls="([^"]+)"[^>]*aria-selected="true"/);
    expect(controlsMatch?.[1]).toBeTruthy();
    expect(markup).toContain(`id="${controlsMatch?.[1]}"`);
  });

  it('preserves mixed/indeterminate checkbox state on PageSelectionCheckbox and MobilePageSelectionBar', () => {
    const markup = renderToStaticMarkup(
      <>
        <MobilePageSelectionBar
          checked={false}
          indeterminate
          onChange={() => undefined}
          label="Select all on this page"
          selectedCount={2}
          pageCount={10}
        />
        <PageSelectionCheckbox
          checked={false}
          indeterminate
          onChange={() => undefined}
          ariaLabel="Desktop select page"
        />
      </>,
    );

    expect(markup.match(/aria-checked="mixed"/g)).toHaveLength(2);
    expect(markup).toContain('Select all on this page');
    expect(markup).toContain('2/10');
    expect(markup).toContain('aria-label="Desktop select page"');

    const primitivesSource = readFileSync(
      resolve(process.cwd(), 'components/vendor/vendor-primitives.tsx'),
      'utf8',
    );
    expect(primitivesSource).toContain('inputRef.current.indeterminate = isMixed');
    expect(primitivesSource).toContain("from '@/components/ui/tabs'");
  });

  it('wires section tabs and mobile page selection across Profile, Scanner, Bookings, Products, Orders, and Vouchers', () => {
    const read = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

    expect(read('app/vendor/profile/page.tsx')).toContain('UnderlineSectionTabs');
    expect(read('components/vendor/redemption-scanner.tsx')).toContain('UnderlineSectionTabs');
    expect(read('app/vendor/bookings/page.tsx')).toContain('UnderlineSectionTabs');

    expect(read('app/vendor/products/page.tsx')).toContain('MobilePageSelectionBar');
    expect(read('app/vendor/orders/page.tsx')).toContain('MobilePageSelectionBar');
    expect(read('app/vendor/vouchers/page.tsx')).toContain('MobilePageSelectionBar');
    expect(read('app/vendor/bookings/page.tsx')).toContain('MobilePageSelectionBar');
  });
});
