import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Inside the vendor portal and the admin area (both scoped by .vendor-portal and
// [data-vp-shell]) every Button variant must take the portal look; outside that scope
// the customer look in components/ui/button.tsx applies untouched.
const css = fs.readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8');
const ROSE = ':is([data-tone="destructive"], [data-variant="danger"], [data-variant="destructive"], [data-variant="iconDanger"])';
const TONAL = ':is([data-variant="outline"], [data-variant="secondary"], [data-variant="icon"])';

describe('portal button variants', () => {
  it('gives danger, destructive and iconDanger the rose pill in light and dark, at rest, hover, press and focus', () => {
    for (const state of ['', ':hover:not(:disabled)', ':active:not(:disabled)', ':focus-visible']) {
      expect(css).toContain(`body:has(.vendor-portal) [data-slot="button"]${ROSE}:not(.studio-workbench *)${state}`);
    }
    expect(css).toContain(`.dark body:has(.vendor-portal) [data-slot="button"]${ROSE}:not(.studio-workbench *) {`);
    expect(css).toContain(`.dark body:has(.vendor-portal) [data-slot="button"]${ROSE}:not(.studio-workbench *):hover:not(:disabled)`);
  });

  it('gives the round icon variant the tonal pill', () => {
    expect(css).toContain(`body:has(.vendor-portal) [data-slot="button"]${TONAL}:not(.studio-workbench *):not([data-tone="destructive"]) {`);
    expect(css).toContain(`.dark body:has(.vendor-portal) [data-slot="button"]${TONAL}:not(.studio-workbench *):not([data-tone="destructive"]):hover`);
  });

  it('floats every rose variant with the danger shadow on hover', () => {
    expect(css).toContain(`:is([data-vp-shell], [data-vp-inspector], [data-vp-filter-sheet]) [data-slot="button"]${ROSE}:not(:disabled):not([aria-disabled="true"]):hover`);
  });

  it('keeps the customer look in the Button component itself', () => {
    const button = fs.readFileSync(path.join(process.cwd(), 'components/ui/button.tsx'), 'utf8');
    expect(button).toContain('hover:shadow-[inset_0_-6rem_0_var(--accent)]');
    expect(button).not.toContain('vendor-portal');
  });
});
