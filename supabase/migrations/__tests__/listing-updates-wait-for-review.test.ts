import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261228000500_listing_updates_wait_for_review.sql'), 'utf8');
const body = (name: string) => {
  const start = sql.indexOf(`CREATE FUNCTION ${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  return sql.slice(start, sql.indexOf('REVOKE ALL', start));
};

describe('who may change the update of a listing', () => {
  it('checks the owner or every selling outlet again, with outlets locked before the listing', () => {
    const lock = body('app_private.lock_listing_for_update');
    expect(lock).toMatch(/FROM public\.outlets o[\s\S]+FOR KEY SHARE[\s\S]+FROM public\.outlet_managers m[\s\S]+FOR SHARE OF m[\s\S]+FROM public\.products p[\s\S]+FOR UPDATE/);
    expect(lock).toContain("IF cardinality(v_sold_at) = 0 OR NOT v_sold_at <@ v_outlets THEN RAISE EXCEPTION 'listing_forbidden'");
  });

  it('runs the check in both writes, which are the only way to write an update', () => {
    for (const name of ['public.save_product_version', 'public.withdraw_product_version']) {
      expect(body(name)).toContain('app_private.lock_listing_for_update(p_product_id, p_vendor_id,');
      expect(sql).toMatch(new RegExp(`REVOKE ALL ON FUNCTION ${name.replace('.', '\\.')}\\([^)]*\\) FROM PUBLIC, anon, authenticated;\\nGRANT EXECUTE ON FUNCTION ${name.replace('.', '\\.')}\\([^)]*\\) TO service_role;`));
    }
    expect(sql).toContain('GRANT SELECT ON public.product_versions TO service_role;');
  });

  it('gives the listing a new version with every saved update, so a draft made at that moment is refused', () => {
    expect(body('public.save_product_version')).toMatch(/UPDATE public\.products p SET updated_at = clock_timestamp\(\)[\s\S]+'product_updated_at', v_listing\.updated_at/);
  });
});
