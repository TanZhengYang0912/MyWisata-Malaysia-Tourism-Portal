import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync('app/vendor/profile/page.tsx', 'utf8');

describe('vendor profile image URL contract', () => {
  it('normalizes stored vendor image paths before rendering previews', () => {
    expect(source).toContain("import { vendorImageUrl } from '@/lib/storage/vendor-image';");
    expect(source).toContain('value={vendorImageUrl(form.logoUrl)}');
    expect(source).toContain('value={vendorImageUrl(form.coverUrl)}');
    expect(source).toContain('const resolvedSrc = vendorImageUrl(src);');
  });

  it('keeps logo and cover controls file-based, without a vendor photo gallery', () => {
    expect(source).toContain('ProductMediaUploader');
    expect(source).not.toMatch(/gallery/i);
    expect(source).not.toContain('ui.profile.pasteImageUrl');
    expect(source).not.toContain('<input value={form.logoUrl}');
    expect(source).not.toContain('<input value={form.coverUrl}');
  });
});
