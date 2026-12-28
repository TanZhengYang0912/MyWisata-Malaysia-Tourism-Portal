import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REVIEW_REASON_CATEGORIES } from '@/lib/validation/review-reasons';

const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261228000200_vendor_creation_gate_and_outlet_badges.sql'), 'utf8');

describe('vendor creation gate and outlet badges migration', () => {
  it('guards both tables before a row is created', () => {
    expect(sql).toContain('BEFORE INSERT ON public.outlets\n  FOR EACH ROW EXECUTE FUNCTION app_private.require_approved_vendor_for_catalogue_insert()');
    expect(sql).toContain('BEFORE INSERT ON public.products\n  FOR EACH ROW EXECUTE FUNCTION app_private.require_approved_vendor_for_catalogue_insert()');
  });

  it('keeps both tables behind the server and lets nobody write a link directly', () => {
    for (const table of ['badges', 'outlet_badges']) {
      expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`);
      expect(sql).toContain(`REVOKE ALL ON public.${table} FROM PUBLIC, anon, authenticated, service_role`);
    }
    expect(sql.match(/GRANT [^;]* ON public\.outlet_badges TO [^;]*/g)).toEqual(['GRANT SELECT ON public.outlet_badges TO service_role']);
    expect(sql).not.toMatch(/GRANT[^;]*TO[^;]*anon/);
  });

  it('revokes every new function before granting it', () => {
    const functions = [...sql.matchAll(/CREATE FUNCTION ((?:app_private|public)\.\w+)\(/g)].map((match) => match[1]);
    expect(functions).toHaveLength(8);
    for (const name of functions) expect(sql).toContain(`REVOKE ALL ON FUNCTION ${name}(`);
    expect(sql.match(/SET search_path = ''/g)).toHaveLength(functions.length);
  });

  it('checks the permission, own vendors and the version, and uses the shared reason categories', () => {
    for (const text of ["'admin.catalogue.review'", "'self_dealing'", "'outlet_badges_changed'", 'INSERT INTO public.audit_logs']) expect(sql).toContain(text);
    // Switching a badge the reviewer compares on or off changes the version in the list and in the decision.
    expect(sql.split('max(greatest(ob.chosen_at, b.updated_at))')).toHaveLength(3);
    expect(sql).toContain("WHERE ob.status IN ('approved', 'removing', 'pending')\n     GROUP BY");
    expect(sql).toContain("WHERE ob.outlet_id = p_outlet_id AND ob.status IN ('approved', 'removing', 'pending');");
    expect(sql).toContain('CREATE TRIGGER badges_set_updated_at BEFORE UPDATE ON public.badges');
    expect(sql.split(REVIEW_REASON_CATEGORIES.map((value) => `'${value}'`).join(', '))).toHaveLength(3);
  });
});
