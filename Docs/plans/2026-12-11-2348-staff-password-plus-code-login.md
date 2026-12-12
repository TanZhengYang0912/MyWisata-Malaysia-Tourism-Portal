# Staff sign-in: password + authenticator code in one box, passkeys removed

Status: proposed 2026-12-11, waiting for sign-off. Teammate (owner of the passkey
layer, PR #52) must agree before the migration is applied.

## Context

Today staff sign in with: password (`/login`) → 6-digit authenticator page
(`/auth/staff-mfa`) → passkey page (`/auth/staff-verification`). The passkey is
also required, as a fresh tap, for withdrawal approve / retry payout / fraud
override, staff role edits, and temporary-access (JIT) approval and activation.

The user wants:

1. One sign-in box: the password with the 6-digit Google Authenticator code
   typed straight after it (`MyPass123` + `482913` → `MyPass123482913`).
2. No passkey and no separate code page.
3. The first sign-in attempt always fails, so the person must click again
   (filters out bots that do not retry or do not keep cookies).

Decisions taken (2026-12-11):

- Applies to **all staff roles**: admin, super_admin, approver, staff.
- Money and permission actions ask for **password + code again** instead of a
  passkey tap, checked by the server and bound to the exact withdrawal or
  request, as the passkey proof is today.
- "First attempt" is counted **per browser for 5 minutes** with a signed
  httpOnly cookie (`STAFF_LOGIN_PRIME_SECRET`). The cookie lasts 5 minutes and
  is deleted after a successful sign-in, so the next sign-in fails once again.

## Confirmed facts (live DB `ncdlaehknicabzjqskvk`, read-only, 2026-12-11)

- 4 staff accounts; only **2 have a verified authenticator**; 6 active passkeys.
- 15 permission functions are wrapped with `app_private.staff_authority_assurance()`,
  which calls `staff_session_verified(user, session)`.
- Functions that read passkey tables directly: `staff_session_verified`,
  `require_staff_jit_admin`, `activate_staff_jit_access`,
  `authorize_staff_withdrawal_action`, plus the passkey challenge / enrolment /
  revoke RPCs.
- `staff_session_assurance`, `withdrawal_authorization_proofs` and
  `staff_jit_activation_proofs` each have `credential_id NOT NULL` referencing
  `staff_passkey_credentials`.
- `pgcrypto` is installed (bcrypt check of `auth.users.encrypted_password`).
- Staff powers already require an AAL2 (password + authenticator) session
  (`caller_lacks_aal2`), and app routes require a password-started session
  (`passwordSessionClaims`). Both stay.

## Design

### Sign-in

New page `/staff-login` (staff only) and `POST /api/auth/staff-sign-in`
`{ email, secret, captchaToken, next }`:

1. **First-attempt gate.** No valid `staff_login_primed` cookie → reply with the
   normal "Incorrect email, password or code" error **without checking
   anything** (no password guess used, code not burned) and set an httpOnly,
   HMAC-signed cookie valid 5 minutes. A valid cookie is cleared on use
   (single use), then the real check runs. Key: new env `STAFF_LOGIN_PRIME_SECRET`.
2. Split `secret`: last 6 characters must be digits → code; the rest → password.
3. Server Supabase client `signInWithPassword({ email, password, captchaToken })`
   (Supabase checks the captcha).
4. Not a staff account → sign out, same generic error.
5. `mfa.challengeAndVerify` with the account's verified TOTP factor. Wrong code
   → sign out, same generic error (never say which half was wrong).
6. Success → AAL2 session cookie; reply with the role home (`postLoginDestination`).

First-time staff (no authenticator yet, 2 of 4 today) use a "Set up
authenticator" link on the same page: password-only sign-in that is allowed
**only when the account has no verified factor**, then the existing QR
enrolment screen (`KycMfa` on `/auth/staff-mfa`, setup only).

`/login`, `/auth/callback` and the proxy send staff without a verified session
to `/staff-login` instead of the code and passkey pages. Google sign-in still
gives staff no staff powers (password session required, unchanged).

### What counts as a verified staff session (DB)

`staff_session_verified(user, session)` becomes: password-started session
(existing `staff_password_session`) **and** an authenticator (`totp`) claim on
the same session at or after the password claim, **and** the password claim is
under 12 hours old (keeps today's 12-hour limit). No passkey table involved.
All 15 wrapped functions follow automatically.

### Step-up for money and permission actions

Replace the browser passkey prompt (`runStaffPasskey`, `StaffPasskey`) with a
small "Enter password + code" dialog that calls `POST /api/auth/staff-step-up`
with the same operation and binding fields the passkey flow sends today
(`approve`, `retry-payout`, `fraud-override`, `manage`, `jit-activate`;
withdrawal id + expected version + payload; JIT request id).

Server order: **code first** (`mfa.challengeAndVerify` on the current session),
then password (new service-only RPC `app_private.staff_password_matches(user,
password)` using `extensions.crypt`). Checking the code first means every
password guess also needs a valid fresh code, which Supabase rate-limits.
Then a new service-only RPC `record_staff_step_up(...)` does what
`finish_staff_passkey_challenge` / `finish_staff_jit_passkey_challenge` do
today: refresh the assurance row, check the withdrawal binding, insert the
2-minute single-use proof. Existing consumers (`authorize_staff_withdrawal_action`,
`activate_staff_jit_access`, `require_staff_jit_admin`) keep their binding,
expiry and single-use checks; only the "passkey credential not revoked" join is
replaced by `method = 'password_totp'`.

### Migration (one file, plus an undo file)

- `credential_id` → nullable and new `method text NOT NULL DEFAULT 'passkey'`
  on the three tables.
- Redefine `staff_session_verified`, `require_staff_jit_admin`,
  `activate_staff_jit_access`, `authorize_staff_withdrawal_action`.
- Add `staff_password_matches` and `record_staff_step_up` (service_role only).
- `REVOKE EXECUTE` on the passkey challenge, enrolment and revoke RPCs so an old
  passkey proof can no longer authorise anything.
- Passkey tables and their data are **kept** (not dropped) so rollback is a
  re-grant plus the undo file; dropping them is a later clean-up once the
  teammate agrees.
- Undo file restores the current definitions captured with
  `pg_get_functiondef` before applying.

### App code removed or changed

- Removed: `/auth/staff-verification`, `components/admin/staff-passkey.tsx`,
  `app/api/auth/staff-passkey/*`, `lib/auth/staff-passkey*.ts`,
  `scripts/staff-passkey-enrollment.mjs`.
- Changed: `lib/auth/staff-assurance.ts` (error code `STAFF_VERIFICATION_REQUIRED`),
  `lib/supabase/proxy.ts`, `app/auth/callback/route.ts`, `app/api/auth/me`,
  `components/providers/auth.tsx`, `app/staff/page.tsx`, the withdrawal review,
  staff roles tab, JIT approvals tab and JIT panel (new dialog),
  `lib/wallet/withdrawal-authorization.ts`, admin AI capability text and the
  staff help article, `auth` translations (en, ms, zh-CN).
- `/auth/staff-mfa` keeps only authenticator setup.

## Reuse decisions

| Candidate | Path | Decision |
|---|---|---|
| Captcha widget + one-use token | `components/shared/human-verification.tsx` | Reuse on `/staff-login` |
| Password-session claim check | `lib/auth/staff-assurance.ts` `passwordSessionClaims` | Reuse unchanged |
| AAL2 role gates | `caller_lacks_aal2`, `staff_authority_assurance` wrappers | Reuse; only `staff_session_verified` body changes |
| Withdrawal binding / proof tables | `staff_withdrawal_binding`, `withdrawal_authorization_proofs` | Reuse; evidence source changes |
| JIT proof tables | `staff_jit_activation_proofs` | Reuse; evidence source changes |
| QR enrolment | `components/admin/kyc-mfa.tsx`, `/auth/staff-mfa` | Reuse, setup only |
| Role routing | `postLoginDestination`, `lib/auth/staff-route-boundaries.ts` | Extend (point to `/staff-login`) |
| Passkey challenge flow | `lib/auth/staff-passkey-flow.ts` | Reject: WebAuthn-specific; replaced by a smaller step-up route |
| Confirm dialog | `components/admin/admin-confirm-dialog` | Reuse for the step-up dialog |

## Risks (stated plainly)

- **Lower phishing resistance.** The passkey was the only factor a fake login
  page could not capture. Password + code can be captured and replayed within
  the code's 30-second window.
- **First-attempt rule is weak against targeted bots**: a bot written for this
  site just submits twice. It does stop bots that do not keep cookies or give
  up after one failure. Each click also needs a fresh captcha.
- **Rollout window.** The DB is shared by localhost and mylawatan.my. Apply the
  migration right before deploying the new app; in between, withdrawal
  approvals on the old site fail (passkey RPCs revoked) but sign-in still works
  (old flow also produces an AAL2 session).
- **Two staff accounts have no authenticator** and must enrol via the setup
  link before they can sign in.
- Undoes the teammate's passkey work; needs their agreement.

## Resource cost

Sign-in: first click costs nothing (cookie only); second click = 1 captcha check
(Supabase), 1 password check, 1 MFA verify, 1 roles read — same as today minus
the passkey round-trips. Step-up: 1 MFA verify, 1 bcrypt RPC, 1 proof insert
(replaces 2 passkey RPCs + 1 insert). No new tables; proof rows keep their
existing 2-minute expiry.

## Phases

1. Migration + undo file + migration unit tests (no apply).
2. Sign-in route, first-attempt cookie, `/staff-login` page, redirects.
3. Step-up route + dialog; swap the four passkey consumers.
4. Remove passkey pages/routes/components/script; update copy, AI capability
   text, help article, translations.
5. Tests: route units (gate, split, wrong code, non-staff, captcha), step-up
   units, `staff-two-factor.spec.ts` rewritten for the one-box flow.
6. User applies migration on the live DB, then deploys; enrol the two staff
   without an authenticator.

## Verification

- `npx vitest run` (new + changed), `npx tsc --noEmit`, `npm run lint`.
- Localhost against the shared DB, demo admin: first click fails, second
  click with password+code signs in to `/admin/dashboard`; wrong code fails
  with the generic message; `/admin` without sign-in redirects to `/staff-login`.
- Withdrawal approve asks for password+code and succeeds once; reusing the
  proof fails.
- Read-only SQL after apply: wrapped functions still 15; a password-only staff
  session has no staff powers.

## Status (2026-12-12)

App code, tests and migration file are written; nothing is committed. The
user applied the migration to the live DB on 2026-12-12 (checked read-only:
method columns, new service-only functions, passkey RPCs revoked, password+code
session check). It is not yet recorded in `supabase_migrations.schema_migrations`.
Undo file: `C:\Users\User\mywisata-undo-staff-password-code.sql` (kept outside the repo).

## Added 2026-12-12: per-email sign-in limit

Supabase's per-IP sign-in limit sees only the Hostinger server's address, so it
is shared by all staff. `/api/auth/staff-sign-in` now allows 10 real attempts
per email per 15 minutes through the existing `reserveGuestRateLimit` counter
(key hashed before storage, fails closed). The forced first failure is not
counted. Over the limit returns `RATE_LIMITED` (429) with the existing
"Too many codes or attempts" message.

## Added 2026-12-12: staff sign-in audit log

Migration `20261212005000_staff_sign_in_audit.sql` (applied by the user 2026-12-12) adds the
service-only `record_staff_sign_in(email, outcome)`. `/api/auth/staff-sign-in`
records `staff.login`, `staff.login_setup`, `staff.login_failed` and
`staff.login_rate_limited` (at most one per account per 15 minutes) in the
Access Control audit log, for active staff accounts only. The forced first
failure and failed captchas are not logged. Logging failures never block
sign-in; before the migration is applied the route only writes a warning.
