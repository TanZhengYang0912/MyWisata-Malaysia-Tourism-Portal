# Separate admin site address

**Status:** Approved 2026-12-12 and built (uncommitted). Inactive until `ADMIN_SITE_URL` is set on the host.

## Context

Users and staff share one address (`mylawatan.my`). The team wants each to have
its own: users on `mylawatan.my`, staff on a separate, less obvious subdomain
(name chosen by the team when configuring the host). Staff pages, staff APIs and staff sign-in should not be
reachable on the user address, and user pages should not be served on the
admin address.

## What already exists (read-only inventory)

- Staff areas are already separate paths: `/admin/*`, `/staff`, `/staff-login`,
  `/staff-invitations/*`, `/auth/staff-mfa`, `/api/admin/*`, `/api/admin-ai/*`,
  `/api/auth/staff-*`, `/api/staff*`, `/api/staff-invitations/*`.
- `lib/supabase/proxy.ts` already gates every staff path (password + code session).
- Supabase session cookies are host-only (no `domain` set in `lib/supabase`), so
  the two addresses automatically keep separate sign-ins: a staff session never
  exists on the user address.
- Admin pages do not link to user pages; they call only `/api/admin*`, `/api/staff*`,
  `/api/auth*`, `/api/support*` and `/api/geocode`.
- Address-dependent code: `NEXT_PUBLIC_SITE_URL` in `app/auth/callback/route.ts`,
  `lib/staff-invitations/server.ts` (staff invitation email links),
  `lib/auth/human-verification.ts` (captcha hostname check), `app/robots.ts`,
  `app/sitemap.ts`, `app/layout.tsx` metadata, vendor invite emails.
- Hosting: Hostinger hPanel Node.js Web App, auto-deployed from `main`.

## Decisions (proposed)

- One app, routed by address. New **server-only** env `ADMIN_SITE_URL`
  (not NEXT_PUBLIC_, so the user site's browser code never contains the admin
  name). When it is not set, everything behaves as today (single address), so
  deploys before DNS is ready are safe. Misconfigured = staff paths hidden everywhere.
- **User address (decided):** staff pages show the normal 404 page and staff
  APIs return 404, with no redirect, so the admin name is never revealed. Old
  `mylawatan.my/admin` bookmarks and email links stop working.
- **Admin address:** `/` and `/login` go to `/staff-login`; user pages redirect to
  the user address; signed-out `/admin` goes to `/staff-login` (today it goes to
  the user `/login`).
- Staff invitation emails and the auth callback use the admin address.
- Admin address: `robots` disallows everything, no sitemap.
- Out of scope: blocking staff accounts from signing in on the user site (they
  get no staff access there anyway), separate Supabase projects, separate deploys.

## Phases

1. `lib/auth/site-address.ts` (new, small), called from `proxy.ts`: read both addresses, classify a
   request's host, list staff paths (reuse `isStaffProtectedPath` + the extra
   staff entry paths).
2. `lib/supabase/proxy.ts`: host routing before the existing staff gate; fix the
   signed-out `/admin` → `/staff-login` redirect.
3. `lib/staff-invitations/server.ts`, `app/auth/callback/route.ts`: use the admin
   address for staff flows. `app/robots.ts`, `app/sitemap.ts`: per address.
   `lib/auth/human-verification.ts`: accept both hostnames.
4. Tests: proxy routing on both addresses, unset-env fallback, invitation link.

## Setup outside the code (team, with Hostinger / Cloudflare / Supabase access)

1. DNS: add `admin` record for `mylawatan.my` pointing at the Hostinger app.
2. Hostinger: attach `<admin name>.mylawatan.my` to the same Node.js app (or a second
   app on the same code), with SSL.
3. Hostinger env: `ADMIN_SITE_URL=https://<admin name>.mylawatan.my`, and add
   it to `TURNSTILE_ALLOWED_HOSTNAMES` if that is set. Restart/redeploy the app.
4. Cloudflare Turnstile widget: add `<admin name>.mylawatan.my` to its hostnames.
5. Supabase Auth → URL configuration: add `https://<admin name>.mylawatan.my/**` to
   redirect URLs.

## Risks

- Whether Hostinger's Node.js app accepts a second domain is unconfirmed; if
  not, a second app on the same repo and env works with the same code.
- Staff currently signed in on `mylawatan.my` must sign in once more on the admin
  address.
- Local dev: `admin.localhost:3000` (Chrome resolves `*.localhost`).

## Resource cost

No extra database reads or writes; routing is a string check per request.

## Verification

Unit tests above; lint; tsc; then on the live addresses: user pages on admin
address redirect, `/admin` on user address redirects, staff sign-in works only
on the admin address.

Reuse audit complete: reuse `isStaffProtectedPath`, existing proxy gate,
`staffVerificationDestination`, existing env-based origin helpers; one new small
helper because both proxy and invitation code need the host classification.

## Built

`lib/auth/site-address.ts` + `proxy.ts` (routing, admin robots.txt, `X-Robots-Tag`),
`lib/supabase/proxy.ts` (signed-out staff pages → `/staff-login`),
`app/auth/callback/route.ts` (stay on the admin address), staff invitation and
staff alert email links, captcha hostname default. Tests:
`lib/auth/__tests__/site-address.test.ts`, invitation origin test.

Note: SSL certificates are published in public certificate-transparency logs,
so a subdomain name can be discovered; the less obvious name only reduces noise.

## Added 2026-12-12: staff can't sign in on the user site

`app/auth/callback/route.ts` (where /login, Google and email-code sign-ins all
finish) signs staff roles straight out with `/login?error=staff` ("This account
can't sign in here. Please use the staff sign-in page."), unless the callback is
on the admin address or the link is a staff invitation or password reset. The
message doesn't name the admin address. E2E helpers now set up staff through
`/staff-login` setup mode instead of `/login`.
