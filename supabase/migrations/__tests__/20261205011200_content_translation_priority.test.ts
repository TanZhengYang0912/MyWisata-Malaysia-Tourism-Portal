import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261205011200_content_translation_priority.sql'),
  'utf8',
);

describe('content translation priority migration', () => {
  it('adds bounded priority ordering without breaking service_role boundaries', () => {
    expect(migration).toMatch(/ADD COLUMN IF NOT EXISTS priority SMALLINT NOT NULL DEFAULT 1/i);
    expect(migration).toMatch(/CHECK \(priority IN \(0, 1\)\)/i);
    expect(migration).toMatch(/ON public\.content_translation_jobs\(priority, available_at, created_at\)/i);
    expect(migration).toMatch(/ORDER BY priority ASC, available_at ASC, created_at ASC/i);
    expect(migration).toMatch(/PERFORM app_private\.require_content_translation_service\(\)/i);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION[\s\S]*claim_content_translation_jobs\(INTEGER\) TO service_role/i);
  });

  it('keeps backfill jobs at priority 1 while interactive enqueue promotes queued jobs to priority 0', () => {
    expect(migration).toMatch(/enqueue_content_translation_jobs[\s\S]*0::SMALLINT/i);
    expect(migration).toMatch(/backfill_public_content_translation_jobs[\s\S]*1::SMALLINT/i);
    expect(migration).toMatch(/ON CONFLICT \(entity_type, entity_key, field, locale, source_hash\) DO NOTHING/i);
    expect(migration).toMatch(/SET priority = 0, updated_at = now\(\)/i);
  });
});
