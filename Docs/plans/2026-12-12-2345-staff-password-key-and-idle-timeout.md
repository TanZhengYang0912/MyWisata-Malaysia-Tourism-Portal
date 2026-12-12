# Staff password key (gap 5) + staff idle sign-out (gap 6)

Status: approved 2026-12-12 (build both). Staff passwords: user changes them themselves.

## Checked first (live, read-only)

- Supabase plan is **Pro**. The Password Verification hook (the documented
  fix for gap 5) is Teams/Enterprise only, so it is not available.
- Supabase's own "Inactivity timeout" works on Pro, but it applies to every
  account (customers too), so a 15-minute value would sign customers out as well.
- **Both active staff accounts (admin, approver) still use `demo123456`**, the
  seed password published in this public repo. Today the 6-digit code is the
  only real protection. Changing those two passwords matters more than either
  change below.
- `staff_session_verified` already requires password + code on the same
  session, signed in within 12 hours. There is no idle limit.
- The admin layout polls three counters every 30 s while the tab is visible, so
  "last request" cannot be used to measure idleness. Only real input can.

## Gap 5: Supabase direct sign-in skips our staff page

Today anyone with the public app key can send a staff email and password straight
to Supabase. That skips the first-attempt rule, the per-email limit and the audit
log (captcha and Supabase's per-IP limit still apply, and the code is still
needed for staff access).

Fix: Supabase never stores the password the person types. It stores a keyed
version of it, `HMAC-SHA256(server secret, "staff-password:" + typed password)`.
Only our server knows the secret, so the typed password is useless against
Supabase directly.

- `lib/auth/staff-login-gate.ts`: add `staffPasswordKey(password)`, using the
  same `STAFF_LOGIN_PRIME_SECRET` with a different label, so there is no new
  Hostinger setting.
- `app/api/auth/staff-sign-in/route.ts`: sign in with `staffPasswordKey(password)`.
  If that fails, a new service-only DB function checks the typed password
  against the stored one. If it matches an active staff account, the function
  replaces it with the keyed version once, and that attempt is answered "incorrect"
  (the captcha is single-use, so the person submits once more). This covers the
  two current accounts, new staff from invitations, password resets, and seeds:
  each is converted at its next staff sign-in.
- `app/api/auth/staff-step-up/route.ts`: pass the keyed password to
  `staff_password_matches`.
- Migration `20261212006000_staff_password_key.sql`:
  `public.staff_password_upgrade(p_email text, p_password text, p_new_password text) returns boolean`,
  security definer, `search_path=''`, service_role only, active staff only,
  bcrypt cost 10. Undo: `DROP FUNCTION public.staff_password_upgrade(text,text,text);`

Effects to know:
- Rotating or losing `STAFF_LOGIN_PRIME_SECRET` now also locks staff passwords.
  Recovery: set a new password for the account (Supabase dashboard / reset email),
  and it converts at the next sign-in.
- A staff account later changed to customer can't use the customer `/login` with
  its old password; it needs a password reset.
- Local demo tools / e2e that sign in `admin@demo.local` straight to Supabase with
  `demo123456` stop working for converted staff accounts (staff e2e already goes
  through `/staff-login`).

## Gap 6: sign staff out after 15 minutes without input

- Server rule (`lib/supabase/proxy.ts`, inside the existing staff gate): staff
  pages/APIs need an httpOnly cookie `staff_active_at` (server time, host-only,
  path `/`, 12 h max age) newer than 15 minutes. Missing or older: sign the
  session out (`scope: 'local'`), pages go to `/staff-login?next=…&reason=idle`,
  APIs get 401 `STAFF_IDLE_TIMEOUT`. Full page loads of staff pages refresh it.
- `POST /api/staff/activity` (empty 204, already behind the staff gate) refreshes
  it. The browser calls it at most once a minute, and only after real input
  (key, click, scroll, touch). Background counters never refresh it.
- Staff sign-in success sets the first value.
- Client `components/admin/staff-idle-guard.tsx`, mounted in `app/admin/layout.tsx`
  and `app/staff/page.tsx`: sends the activity call. After 15 minutes without
  input (own clock), or on returning to the tab after that, it signs out and opens
  `/staff-login?reason=idle`.
- `/staff-login` shows "You were signed out after 15 minutes of inactivity."
  (en, ms, zh-CN).
- Server time on the server, browser time in the browser: no clock-skew lockouts.
- Staff signed in before this deploy have no cookie and sign in once more.

## Not doing

- Supabase dashboard inactivity timeout: it would sign customers out too.
- Signing the idle cookie: it only protects an unattended screen, and anyone who
  can forge it already has the browser.

## Tests

Unit: `staffPasswordKey` (stable, label-separated from the gate), sign-in route
(keyed success, one-time upgrade then success, wrong password no upgrade, upgrade
only for staff), step-up uses the key, proxy idle rule (fresh / stale / missing /
refresh on document load and activity call / not on API polling), migration text
(service-only grant, staff check). Then lint, tsc, affected tests.

## Resource cost

Gap 5: one extra DB call only on a failed staff sign-in. Gap 6: one cookie read
per staff request; one tiny request per active minute per staff tab; no DB.

## Built (2026-12-12)

- Gap 5: `staffPasswordKey` in `lib/auth/staff-login-gate.ts`; sign-in route signs in
  with the key and converts on `invalid_credentials`; step-up passes the key;
  migration `20261212006000_staff_password_key.sql` (applied by the user 2026-12-12, verified).
- Gap 6: `lib/auth/staff-idle.ts`, proxy rule in `lib/supabase/proxy.ts`,
  `POST /api/admin/activity` (inside the existing staff gate, so it is under
  `/api/admin`, not `/api/staff`), `components/providers/staff-idle-guard.tsx`
  mounted in `app/admin/layout.tsx` and `app/staff/page.tsx`, idle notice on
  `/staff-login` (en, ms, zh-CN). Sign-in and setup set the first cookie.
- Tests: route, step-up, helper, proxy idle, migration; e2e helper allows the
  one-time conversion attempt.

Order: run the migration before the app deploy (otherwise unconverted staff can't
sign in). Don't sign in as staff on localhost with this code before the live
deploy: it converts the shared live account, and the old live app then rejects
the typed password.
