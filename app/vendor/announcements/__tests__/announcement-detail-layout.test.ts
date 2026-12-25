import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  resolve(process.cwd(), 'app/vendor/announcements/[id]/page.tsx'),
  'utf8',
);

describe('vendor announcement detail layout', () => {
  it('uses the announcement list content width and spacing', () => {
    expect(source).toContain('className="w-full space-y-6"');
    expect(source).not.toContain('max-w-2xl');
    expect(source).not.toContain('className="mx-auto max-w-2xl space-y-6 p-6"');
  });

  it('offers the event link only to roles the vendor gate lets into the event pages', () => {
    const list = readFileSync(resolve(process.cwd(), 'app/vendor/announcements/page.tsx'), 'utf8');
    for (const page of [source, list]) {
      expect(page).toContain('const canOpenEvents = isVendorOwner || isEventVendor;');
      const links = page.split('/vendor/events/${').length - 1;
      expect(links).toBeGreaterThan(0);
      // Every "View event" text, link or label, needs the same check.
      expect(page.split('{canOpenEvents && ').length).toBe(page.split("t('ui.announcements.viewEvent')").length);
    }
  });
});
