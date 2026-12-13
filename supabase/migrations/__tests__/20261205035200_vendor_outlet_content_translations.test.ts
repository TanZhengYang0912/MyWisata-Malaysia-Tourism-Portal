import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261205035200_vendor_outlet_content_translations.sql'),
  'utf8',
);

describe('vendor and outlet content translation migration', () => {
  it('allows vendor and outlet entities in public translation cache and queue constraints', () => {
    expect(migration).toContain('public_content_translations_entity_type_check');
    expect(migration).toContain('content_translation_jobs_entity_type_check');
    expect(migration).toContain("'vendor', 'outlet'");
    expect(migration).toMatch(/WHEN 'vendor' THEN p_field IN \('name', 'description'\)/i);
    expect(migration).toMatch(/WHEN 'outlet' THEN p_field IN \('name'\)/i);
  });

  it('invalidates cached translations when vendor or outlet public copy or visibility changes', () => {
    expect(migration).toContain('invalidate_vendor_outlet_public_translations');
    expect(migration).toContain('ON public.vendors');
    expect(migration).toContain('ON public.outlets');
  });
});
