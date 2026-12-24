import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261223150600_vendor_voucher_funded_by_its_vendor.sql'), 'utf8');

describe('a merchant voucher is funded by its own merchant', () => {
  it('limits the discount to the lines checkout accepted the voucher for', () => {
    expect(sql).toContain('oi.vendor_id = v.vendor_id');
    expect(sql).toContain('v.outlet_id IS NULL OR oi.outlet_id = v.outlet_id');
    expect(sql).toContain('v.product_id IS NULL OR oi.product_id = v.product_id');
    expect(sql).toContain('v.platform_cap IS NULL');
  });

  it('keeps recorded settlement amounts and only fills in their line split', () => {
    const update = sql.slice(sql.lastIndexOf('UPDATE public.order_settlements s SET'));
    expect(update).toMatch(/^UPDATE public\.order_settlements s SET line_gross_sen = split\.line_gross\s+FROM split/);
  });

  it('stays callable by the service role only', () => {
    expect(sql).toContain('REVOKE ALL ON FUNCTION app_private.order_line_gross_sen(uuid, bigint) FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.settle_order_vendor_earnings(uuid) FROM PUBLIC, anon, authenticated;');
  });
});
