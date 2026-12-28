import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(resolve(process.cwd(), 'supabase/migrations', file), 'utf8');

describe('one vendor per account', () => {
  const sql = read('20261228000800_one_vendor_per_account.sql');

  it('covers every function that creates a vendor and stops when a check is not found', () => {
    for (const name of ['register_vendor_with_outlet', 'register_event_vendor_application', 'claim_vendor_recommendation', 'claim_event_vendor_invite']) {
      expect(sql).toContain(`'${name}'`);
    }
    expect(sql).toMatch(/regexp_count\(v_definition, v_rule\) <> 1 THEN\s+RAISE EXCEPTION/);
  });

  it('drops the status from the check, so a rejected or suspended vendor counts too', () => {
    const rule = new RegExp(sql.match(/v_rule constant text := '(.+)';/)![1].replaceAll("''", "'"));
    const check = read('20261225120000_registration_photos_to_first_outlet.sql').match(/WHERE owner_id = v_user AND status IN \([^)]+\)/)![0];
    expect(check.replace(rule, '$1')).toBe('WHERE owner_id = v_user');
  });
});
