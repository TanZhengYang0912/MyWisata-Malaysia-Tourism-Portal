import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../discovery.ts', import.meta.url), 'utf8');
const publicClientSource = readFileSync(new URL('../../supabase.ts', import.meta.url), 'utf8');

describe('public recommendation ordering and access', () => {
  it('loads recommendations newest first', () => {
    expect(source).toContain('.order("created_at", { ascending: false })');
  });

  it('loads public cards through a stateless anonymous client', () => {
    expect(source).toContain('await getPublicSupabaseClient()');
    expect(source).toContain('.from("public_vendor_recommendations")');
    expect(source).toContain('const PUBLIC_REC_SELECT = "id,recommender_id,vendor_name,status,state,category_name"');
    expect(source).toContain('.limit(100)');
    expect(publicClientSource).toContain('persistSession: false');
    expect(publicClientSource).toContain('autoRefreshToken: false');
    expect(publicClientSource).toContain('detectSessionInUrl: false');
    expect(publicClientSource).toContain('storageKey: "mywisata-public-anon"');
  });
});
