import { expect, type Locator, type Page } from '@playwright/test';
import { totpCode } from './demo';
import { PortalFixture, type PortalAccount } from './portal-fixture';

export type StaffEvidence = { aal: string; methods: string[]; passwordAuthenticated: boolean; verified: boolean; isSuperAdmin: boolean; eventReview: boolean; recommendationReview: boolean };

export async function staffEvidence(page: Page, fixture: PortalFixture): Promise<StaffEvidence> {
  const { client, sync } = await fixture.browserClient(page);
  const claims = await client.auth.getClaims();
  expect(claims.error, 'Verify the session signature before inspecting authentication methods').toBeNull();
  const [status, admin, events, recommendations] = await Promise.all([
    client.rpc('staff_passkey_status'), client.rpc('is_super_admin', { uid: claims.data!.claims.sub }),
    client.rpc('has_staff_permission', { p_user_id: claims.data!.claims.sub, p_permission_key: 'admin.event_promotion.review' }),
    client.rpc('has_staff_permission', { p_user_id: claims.data!.claims.sub, p_permission_key: 'admin.recommendation.review' }),
  ]);
  for (const result of [status, admin, events, recommendations]) expect(result.error?.code, 'Staff RPC must be deployed and callable').toBeUndefined();
  await sync();
  const methods: Array<string | { method: string }> = claims.data!.claims.amr ?? [];
  return { aal: String(claims.data!.claims.aal), methods: methods.map(entry => typeof entry === 'string' ? entry : entry.method),
    passwordAuthenticated: status.data?.passwordAuthenticated === true, verified: status.data?.verified === true,
    isSuperAdmin: admin.data === true, eventReview: events.data === true, recommendationReview: recommendations.data === true };
}

/** Prevent a failed locator's call log from printing passwords, OTPs or grants. */
async function fillPrivate(input: Locator, value: string) {
  try { await input.fill(value); } catch { throw new Error('Unable to fill the temporary account security field'); }
}

/** CAPTCHA is explicitly excluded only in the authorized, bounded local test runner. */
async function installCaptchaFixture(page: Page): Promise<boolean> {
  const captchaWindow = process.env.PORTAL_E2E_CAPTCHA_WINDOW;
  if (!captchaWindow) return false;
  expect(process.env.PORTAL_E2E_BASE_URL).toBe('http://localhost:3001');
  expect(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY).toBe('1x00000000000000000000AA');
  // This fixture replaces only the disabled provider UI. Supabase password
  // authentication and all later MFA/RBAC requests are real and unintercepted.
  await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', route => route.fulfill({
    contentType: 'application/javascript', body: `window.turnstile={render:(element,options)=>{
      if(options.sitekey!=='1x00000000000000000000AA')throw new Error('Unexpected test key');
      queueMicrotask(()=>{options.callback('XXXX.DUMMY.TOKEN.XXXX');element.dataset.portalQaCaptcha='ready';element.textContent='CAPTCHA excluded for this authorized acceptance run';});return 'portal-qa';
    },remove:()=>{}};`,
  }));
  return true;
}

/** Password-only staff sign-in, used once to set up the authenticator. Staff can't use /login. */
export async function passwordLogin(page: Page, account: PortalAccount) {
  await staffLogin(page, account, () => account.password, '/staff', true);
}

export async function authenticateStaff(page: Page, fixture: PortalFixture, account: PortalAccount, existingPasswordSession = false) {
  expect(['super_admin', 'approver', 'staff']).toContain(account.role);
  const destination = account.role === 'super_admin' ? '/admin/dashboard' : account.role === 'approver' ? '/admin/withdrawals' : '/staff';
  if (!existingPasswordSession) await passwordLogin(page, account);
  const { client, sync } = await fixture.browserClient(page);
  const identity = await client.auth.getUser();
  expect(identity.error, 'Verify the signed-in identity before enrolling any factor').toBeNull();
  expect(identity.data.user?.id, 'MFA changes must belong only to this run-created identity').toBe(account.id);
  const before = await staffEvidence(page, fixture);
  expect(before.methods).toContain('password');
  expect(before.methods.some(method => ['magiclink', 'otp', 'recovery'].includes(method))).toBe(false);
  expect(before.verified).toBe(false);
  expect(before.isSuperAdmin).toBe(false);

  // Enroll a disposable factor with the user's real password session. Never print its secret.
  const factor = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Portal QA temporary', issuer: 'MYLawatan' });
  expect(factor.error, 'Enroll only the new temporary staff factor').toBeNull();
  if (!factor.data || factor.data.type !== 'totp') throw new Error('Expected a temporary TOTP enrollment.');
  const secret = factor.data.totp.secret;
  const setupCode = totpCode(secret);
  const setup = await client.auth.mfa.challengeAndVerify({ factorId: factor.data.id, code: setupCode });
  expect(setup.error, 'Verify the temporary factor').toBeNull();
  await sync();

  const totp = await staffEvidence(page, fixture);
  expect(totp.aal).toBe('aal2');
  expect(totp.methods).toContain('totp');

  // Exercise the real staff sign-in: password + fresh code in one box, where
  // the browser's first attempt always fails.
  expect((await client.auth.signOut({ scope: 'local' })).error).toBeNull();
  await sync();
  await expect.poll(() => totpCode(secret), { timeout: 35_000, intervals: [1000] }).not.toBe(setupCode);
  await staffLogin(page, account, () => `${account.password}${totpCode(secret)}`, destination);
  const full = await staffEvidence(page, fixture);
  const superAdmin = account.role === 'super_admin';
  expect(full).toMatchObject({ aal: 'aal2', passwordAuthenticated: true, verified: true, isSuperAdmin: superAdmin,
    eventReview: superAdmin || account.role === 'approver', recommendationReview: superAdmin });
  expect(full.methods).toEqual(expect.arrayContaining(['password', 'totp']));
  await page.reload();
  expect(await staffEvidence(page, fixture)).toMatchObject(full);
  return { evidence: { password: before, totp, full }, secret };
}

/** Signs in on /staff-login. The first attempt from a browser is expected to fail. */
export async function staffLogin(page: Page, account: PortalAccount, secretFor: () => string, destination: string, setup = false) {
  const captchaWindow = await installCaptchaFixture(page);
  await page.goto(`/staff-login?next=${encodeURIComponent(destination)}`);
  if (setup) await page.getByRole('button', { name: /first time\? set up your authenticator/i }).click();
  await page.locator('input[type="email"]').fill(account.email);
  // 1st attempt always fails (first-attempt rule). An account still holding its
  // typed password is converted on the 2nd, which also fails; the next one works.
  for (const attempt of ['first', 'second', 'third'] as const) {
    await fillPrivate(page.locator('input[type="password"]'), secretFor());
    const answer = page.waitForResponse(response => response.url().includes('/api/auth/staff-sign-in'), { timeout: captchaWindow ? 45_000 : 600_000 });
    if (captchaWindow) {
      await expect(page.locator('[data-portal-qa-captcha="ready"]')).toBeVisible();
      await page.locator('form').getByRole('button', { name: /^(sign in|continue to setup)$/i }).click();
    } else {
      console.log(`PORTAL_QA_HUMAN_CHECKPOINT: Complete the security check and click Sign in (${attempt} attempt) on /staff-login.`);
    }
    const response = await answer;
    if (attempt === 'first') {
      expect(response.status()).toBe(401);
      await expect(page.getByRole('alert')).toContainText(/incorrect email, password or code/i);
      continue;
    }
    if (response.ok()) break;
    if (attempt === 'third') throw new Error(`Staff sign-in failed for ${account.email} (${response.status()})`);
  }
  await page.waitForURL(url => url.pathname === (setup ? '/auth/staff-mfa' : destination), { timeout: captchaWindow ? 45_000 : 600_000 });
}
