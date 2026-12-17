import { cookies } from 'next/headers';
import { z } from 'zod';
import { pickDemoRole } from '@/lib/auth/demo-user-role';
import { roleHomePath } from '@/lib/auth/post-login-destination';
import { staffAssurance } from '@/lib/auth/staff-assurance';
import { issueStaffActiveValue, STAFF_ACTIVE_COOKIE, staffActiveCookieOptions } from '@/lib/auth/staff-idle';
import { issueStaffLoginGate, splitPasswordAndCode, STAFF_LOGIN_GATE_COOKIE, STAFF_LOGIN_GATE_SECONDS, staffLoginGatePassed, staffPasswordKey } from '@/lib/auth/staff-login-gate';
import { staffPasskeyEnforcementEnabled } from '@/lib/auth/staff-passkey-config';
import { reserveGuestRateLimit } from '@/lib/checkout/guest-session';
import { safeStaffVerificationNext, staffAuthenticatorSetupDestination } from '@/lib/auth/staff-route-boundaries';
import { log } from '@/lib/log';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const schema = z.object({
  email: z.string().trim().email().max(320),
  // sign_in: password followed by the 6-digit authenticator code; setup: password only.
  secret: z.string().min(1).max(512),
  captchaToken: z.string().trim().min(1).max(2048),
  mode: z.enum(['sign_in', 'setup']),
  next: z.string().max(2048).optional(),
}).strict();

// One message for every failure so a response never says which part was wrong.
const invalid = () => noStore(apiFail('INVALID_CREDENTIALS', 'Incorrect email or password', 401));

function noStore(response: Response) {
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

/**
 * Access Control audit entry for the sign-in. The database logs only active
 * staff accounts and ignores other emails. A logging failure never blocks sign-in.
 */
async function recordSignIn(email: string, outcome: 'success' | 'setup' | 'failed' | 'rate_limited') {
  try {
    const { error } = await createServiceClient().rpc('record_staff_sign_in', { p_email: email, p_outcome: outcome });
    if (error) log('warn', 'staff_sign_in_audit_failed', { outcome, code: error.code });
  } catch {
    log('warn', 'staff_sign_in_audit_failed', { outcome });
  }
}

/**
 * An account still holding the typed password (existing staff, new invitations,
 * password resets, seeds) is switched to the keyed one when the typed password
 * matches. That attempt still fails, as the captcha is single-use; the next works.
 */
async function upgradeStaffPassword(email: string, password: string, passwordKey: string) {
  try {
    const { error } = await createServiceClient().rpc('staff_password_upgrade', { p_email: email, p_password: password, p_new_password: passwordKey });
    if (error) log('warn', 'staff_password_upgrade_failed', { code: error.code });
  } catch {
    log('warn', 'staff_password_upgrade_failed', {});
  }
}

async function touchSessionActivity(db: Awaited<ReturnType<typeof createClient>>, fallbackUserId: string): Promise<boolean> {
  if (typeof db.auth.getClaims !== 'function') {
    return false;
  }
  const { data: claimData, error: claimsError } = await db.auth.getClaims();
  const sessionId = typeof claimData?.claims?.session_id === 'string' ? claimData.claims.session_id : null;
  if (claimsError || !sessionId) {
    return false;
  }
  const { error } = await createServiceClient().rpc('touch_staff_session_activity', {
    p_user_id: fallbackUserId,
    p_session_id: sessionId,
  });
  if (error) {
    log('error', 'staff_session_activity_touch_failed', {});
    return false;
  }
  return true;
}

export async function POST(request: Request) {
  const parsed = await parseBody(request, schema, { maxBytes: 8192 });
  if (!parsed.ok) return noStore(parsed.response);
  const { email, secret, captchaToken, mode, next } = parsed.data;

  const cookieStore = await cookies();
  let gatePassed: boolean;
  let freshGate: string;
  try {
    gatePassed = staffLoginGatePassed(cookieStore.get(STAFF_LOGIN_GATE_COOKIE)?.value);
    freshGate = issueStaffLoginGate();
  } catch { return noStore(apiFail('AUTHORIZATION_UNAVAILABLE', 'Staff sign-in is unavailable', 503)); }
  if (!gatePassed) {
    // First attempt from this browser: nothing is checked, so no password guess
    // is used and the authenticator code is not spent.
    cookieStore.set(STAFF_LOGIN_GATE_COOKIE, freshGate, {
      httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production',
      path: '/api/auth/staff-sign-in', maxAge: STAFF_LOGIN_GATE_SECONDS,
    });
    return invalid();
  }

  const parts = mode === 'sign_in' ? splitPasswordAndCode(secret) : { password: secret, code: '' };
  if (!parts) return invalid();

  // Per-email cap on real attempts. Supabase's own per-IP limit sees only this
  // server's address, so it is shared by every staff sign-in. The key is hashed
  // before storage; any email is counted, so the limit doesn't reveal accounts.
  // Fails closed: if the counter is unreachable, sign-in waits too.
  if (!(await reserveGuestRateLimit(`staff-sign-in:${email.toLowerCase()}`, 10, 900))) {
    await recordSignIn(email, 'rate_limited');
    return noStore(apiFail('RATE_LIMITED', 'Too many attempts. Please wait and try again later.', 429));
  }

  // Supabase holds only the keyed password, so the typed one is useless there directly.
  const passwordKey = staffPasswordKey(parts.password);
  const db = await createClient();
  const { data: signIn, error: signInError } = await db.auth.signInWithPassword({ email, password: passwordKey, options: { captchaToken } });
  if (signInError || !signIn.user) {
    if (signInError?.code === 'captcha_failed') {
      return noStore(apiFail('HUMAN_VERIFICATION_FAILED', 'Complete the security check and try again.', 403));
    }
    if (signInError?.code === 'invalid_credentials') await upgradeStaffPassword(email, parts.password, passwordKey);
    await recordSignIn(email, 'failed');
    return invalid();
  }
  const reject = async () => {
    await db.auth.signOut({ scope: 'local' });
    await recordSignIn(email, 'failed');
    return invalid();
  };
  const destinationFor = async () => {
    if (next) return safeStaffVerificationNext(next);
    const { data: roleRows } = await db.rpc('get_my_roles');
    return roleHomePath(pickDemoRole(((roleRows ?? []) as Array<{ role_name?: string | null }>).map(row => ({ roles: { name: row.role_name } }))));
  };

  try {
    // staff_passkey_status.required = active global staff account (admin, super_admin, approver, staff).
    if (!(await staffAssurance(db)).required) return reject();
    const { data: factors, error: factorError } = await db.auth.mfa.listFactors();
    if (factorError) return reject();
    const factor = factors.totp.find(item => item.status === 'verified');

    if (mode === 'setup') {
      // Password-only sign-in is allowed only to set up the first authenticator.
      if (factor) return reject();
      const setupDestination = staffAuthenticatorSetupDestination(await destinationFor());
      if (!(await touchSessionActivity(db, signIn.user.id))) {
        await db.auth.signOut({ scope: 'local' });
        return noStore(apiFail('AUTHORIZATION_UNAVAILABLE', 'Staff sign-in is unavailable', 503));
      }
      await recordSignIn(email, 'setup');
      cookieStore.set(STAFF_ACTIVE_COOKIE, issueStaffActiveValue(), staffActiveCookieOptions());
      return noStore(apiOk({ destination: setupDestination }));
    }

    if (!factor) return reject();
    const { error: codeError } = await db.auth.mfa.challengeAndVerify({ factorId: factor.id, code: parts.code });
    if (codeError) return reject();
    if (!(await touchSessionActivity(db, signIn.user.id))) {
      await db.auth.signOut({ scope: 'local' });
      return noStore(apiFail('AUTHORIZATION_UNAVAILABLE', 'Staff sign-in is unavailable', 503));
    }
    if (staffPasskeyEnforcementEnabled() && !(await staffAssurance(db)).verified) return reject();

    const destination = await destinationFor();
    cookieStore.delete({ name: STAFF_LOGIN_GATE_COOKIE, path: '/api/auth/staff-sign-in' });
    await recordSignIn(email, 'success');
    cookieStore.set(STAFF_ACTIVE_COOKIE, issueStaffActiveValue(), staffActiveCookieOptions());
    return noStore(apiOk({ destination }));
  } catch {
    await db.auth.signOut({ scope: 'local' });
    return noStore(apiFail('AUTHORIZATION_UNAVAILABLE', 'Staff sign-in is unavailable', 503));
  }
}
