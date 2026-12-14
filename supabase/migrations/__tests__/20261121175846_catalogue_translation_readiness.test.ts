import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261121175846_catalogue_translation_readiness.sql'),
  'utf8',
);

describe('catalogue translation readiness migration', () => {
  it('supports complete translations up to the source field size without changing source hashes', () => {
    expect(migration).toMatch(/length\(btrim\(translated_text\)\) BETWEEN 1 AND 10000/i);
    expect(migration).toMatch(/length\(btrim\(p_translated_text\)\) NOT BETWEEN 1 AND 10000/i);
    expect(migration).toContain('p_current_source_hash');
    expect(migration).not.toMatch(/source_hash\s*=\s*encode\([^)]*strategy/i);
  });

  it('repairs legacy long descriptions with an outlet-filtered bounded cursor', () => {
    const repairFunction = migration.split('CREATE OR REPLACE FUNCTION public.repair_legacy_product_description_translations')[1]
      ?.split('REVOKE ALL ON FUNCTION public.repair_legacy_product_description_translations')[0] ?? '';
    expect(migration).toContain('content_translation_repair_state');
    expect(migration).toMatch(/ADD COLUMN IF NOT EXISTS generation_version INTEGER NOT NULL DEFAULT 1/i);
    expect(migration).toMatch(/ADD COLUMN IF NOT EXISTS needs_regeneration BOOLEAN NOT NULL DEFAULT FALSE/i);
    expect(repairFunction).not.toContain('DELETE FROM public.public_content_translations');
    expect(repairFunction).toMatch(/status IN \('completed', 'failed', 'superseded'\)/i);
    expect(migration).toMatch(/AND NOT cached\.needs_regeneration/i);
    expect(migration).toMatch(/needs_regeneration = EXCLUDED\.needs_regeneration/i);
    expect(migration).toMatch(/p_limit INTEGER DEFAULT 50/);
    expect(migration).toMatch(/LIMIT v_limit/i);
    expect(migration).toMatch(/length\(product.description\) > 2000/i);
    expect(migration).toMatch(/outlet.status = 'active' AND outlet.review_status = 'approved'/i);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.repair_legacy_product_description_translations\(INTEGER\) TO service_role/i);
  });

  it('does not reopen terminal jobs on duplicate enqueue for the same source version', () => {
    expect(migration).toMatch(/ON CONFLICT\s*\(entity_type, entity_key, field, locale, source_hash\) DO NOTHING/i);
    expect(migration).not.toMatch(/DO UPDATE SET status = 'queued'/i);
  });

  it('preserves service-only queue and completion boundaries', () => {
    expect(migration).toMatch(/PERFORM app_private\.require_content_translation_service\(\)/i);
    expect(migration).toMatch(/FOR UPDATE/i);
    expect(migration).toMatch(/lease_token = p_lease_token/i);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.repair_legacy_product_description_translations/i);
  });
});
