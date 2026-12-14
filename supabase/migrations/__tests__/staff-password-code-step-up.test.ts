import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261212004000_staff_password_code_step_up.sql'), 'utf8');
const fn = (name: string) => {
  const start = sql.indexOf(`FUNCTION ${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  return sql.slice(start, sql.indexOf('$$;', sql.indexOf('$$', start) + 2));
};

describe('staff password + code verification migration', () => {
  it('verifies a session only with an authenticator claim after a password claim, within 12 hours', () => {
    const verified = fn('app_private.staff_session_verified');
    expect(verified).toContain('app_private.staff_password_session(p_user_id,p_session_id)');
    expect(verified).toContain("code.authentication_method = 'totp'");
    expect(verified).toContain("pw.authentication_method = 'password'");
    expect(verified).toContain('code.updated_at >= pw.updated_at');
    expect(verified).toContain("INTERVAL '12 hours'");
    expect(verified).not.toContain('staff_passkey_credentials');
  });

  it('accepts only password + code proofs for withdrawals and temporary access', () => {
    for (const name of ['public.authorize_staff_withdrawal_action', 'app_private.activate_staff_jit_access']) {
      const body = fn(name);
      expect(body, name).toContain("method='password_totp'");
      expect(body, name).toContain('consumed_at IS NULL');
      expect(body, name).toContain('FOR UPDATE');
      expect(body, name).not.toContain('staff_passkey_credentials');
    }
    expect(fn('public.authorize_staff_withdrawal_action')).toContain('v_proof.binding IS DISTINCT FROM v_binding');
    expect(fn('app_private.require_staff_jit_admin')).toContain("assurance_row.method='password_totp'");
  });

  it('keeps the password check and proof issuer service-only, with a failure limit', () => {
    const password = fn('public.staff_password_matches');
    expect(password).toContain('app_private.staff_passkey_service()');
    expect(password).toContain("action='staff.step_up_password_failed'");
    expect(password).toContain("INTERVAL '15 minutes')>=5");
    expect(password).toContain('extensions.crypt(p_password, v_hash)=v_hash');
    const issuer = fn('public.record_staff_step_up');
    expect(issuer).toContain('app_private.staff_passkey_service()');
    expect(issuer).toContain('app_private.staff_session_verified(p_user_id,p_session_id)');
    expect(issuer).toContain("md5((v_binding-'action'-'payload')::text)");
    for (const signature of ['public.staff_password_matches(uuid,text)', 'public.record_staff_step_up(uuid,uuid,text,uuid,jsonb,text)']) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated;`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO service_role;`);
    }
  });

  it('switches off every passkey RPC without dropping passkey data', () => {
    expect(sql).toContain("REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role");
    for (const name of ['begin_staff_passkey_challenge', 'finish_staff_passkey_challenge', 'begin_staff_jit_passkey_challenge', 'finish_staff_jit_passkey_challenge', 'issue_staff_passkey_enrollment_grant']) {
      expect(sql).toContain(`'${name}'`);
    }
    expect(sql).not.toMatch(/DROP TABLE|DELETE FROM app_private\.staff_passkey_credentials/i);
  });
});

describe('staff sign-in audit migration', () => {
  const audit = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261212005000_staff_sign_in_audit.sql'), 'utf8');

  it('is service-only and logs only active staff accounts', () => {
    expect(audit).toContain('PERFORM app_private.staff_passkey_service();');
    expect(audit).toContain('NOT app_private.staff_passkey_account(v_user) THEN RETURN;');
    expect(audit).toContain('REVOKE ALL ON FUNCTION public.record_staff_sign_in(text,text) FROM PUBLIC, anon, authenticated;');
    expect(audit).toContain('GRANT EXECUTE ON FUNCTION public.record_staff_sign_in(text,text) TO service_role;');
    expect(audit).toContain('RETURNS void');
  });

  it('keeps at most one blocked-attempt entry per account every 15 minutes', () => {
    expect(audit).toContain("v_action='staff.login_rate_limited' AND EXISTS");
    expect(audit).toContain("INTERVAL '15 minutes'");
  });
});

describe('staff password key migration', () => {
  const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261212006000_staff_password_key.sql'), 'utf8');

  it('is service-only and converts only active staff whose typed password matches', () => {
    expect(sql).toContain('PERFORM app_private.staff_passkey_service();');
    expect(sql).toContain('NOT app_private.staff_passkey_account(v_user)');
    expect(sql).toContain('extensions.crypt(p_password, v_hash) <> v_hash THEN RETURN false;');
    expect(sql).toContain("extensions.gen_salt('bf', 10)");
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.staff_password_upgrade(text, text, text) FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.staff_password_upgrade(text, text, text) TO service_role;');
  });
});
