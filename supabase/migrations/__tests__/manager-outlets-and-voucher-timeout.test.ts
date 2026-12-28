import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261228000300_manager_outlets_and_voucher_timeout.sql'), 'utf8');
const body = (name: string) => {
  const start = sql.search(new RegExp(`CREATE (OR REPLACE )?FUNCTION ${name.replace('.', '\\.')}\\(`));
  expect(start, name).toBeGreaterThan(-1);
  return sql.slice(start, sql.indexOf('REVOKE ALL', start));
};

describe('managers with several outlets and the owner decision timeout', () => {
  it('allows more outlets of one vendor, still one manager per outlet, under the outlet and user locks', () => {
    const accept = body('app_private.accept_outlet_manager_invitation');
    expect(accept).toContain('WHERE om.user_id = v_user_id AND o.vendor_id <> v_invitation.vendor_id');
    expect(accept).toMatch(/FROM public\.outlets WHERE id = v_outlet_id FOR UPDATE[\s\S]+FROM public\.users WHERE id = v_user_id FOR UPDATE[\s\S]+outlet_already_assigned/);
    expect(body('public.assign_existing_outlet_manager')).toContain('WHERE om.user_id = p_user_id AND o.vendor_id <> p_vendor_id');
  });

  it('counts seven days from the submission and refuses an outlet the manager does not have', () => {
    const submission = body('app_private.record_voucher_submission');
    expect(submission).toContain('CASE WHEN v_is_new_submission THEN clock_timestamp() ELSE OLD.vendor_submitted_at END');
    expect(submission).toContain('IF NEW.vendor_submitted_by IS NOT NULL AND v_names_manager THEN');
    expect(submission).toContain('IF v_is_new_submission AND NOT v_names_manager THEN NEW.vendor_submitted_by := NULL');
    expect(submission).toContain("RAISE EXCEPTION 'voucher_outlet_not_assigned'");
    // Moving a voucher needs the outlet it leaves as well as the one it goes to.
    expect(submission).toContain('v_outlets := v_outlets || OLD.outlet_id');
    expect(submission).toContain('IF cardinality(v_assigned) <> cardinality(v_outlets) THEN');
    const timeout = body('app_private.return_unanswered_vouchers');
    expect(timeout).toContain("vendor_submitted_at <= now() - interval '7 days'");
    expect(timeout).toContain("vendor_review_status = 'pending'");
    expect(timeout).toContain('FOR UPDATE SKIP LOCKED');
    expect(timeout).toContain("'voucher.vendor.expired'");
  });

  it.each([
    ['app_private.accept_outlet_manager_invitation(text)', 'authenticated, service_role'],
    ['public.assign_existing_outlet_manager(uuid, uuid, uuid, uuid)', 'service_role'],
    ['public.vendor_voucher_page(uuid, uuid[], text, text, integer, integer)', 'service_role'],
    ['app_private.return_unanswered_vouchers(integer)', 'service_role'],
    ['public.return_unanswered_vouchers(integer)', 'service_role'],
    ['public.list_vendor_redemption_history(uuid, uuid[], uuid, text, text, integer, integer, boolean)', 'service_role'],
  ])('sets the grants of %s explicitly', (signature, roles) => {
    expect(sql).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated;`);
    expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO ${roles};`);
  });
});
