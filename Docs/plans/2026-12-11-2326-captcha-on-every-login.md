# Captcha on every login

Status: approved 2026-12-11 (visible widget; Google sign-in checked on the server).

## Context

Password sign-in, sign-up, password reset, email-code sends, phone codes and
invitation sign-ins already require a Cloudflare Turnstile token. Supabase
enforces it for native auth: a password sign-in without a token is refused
(`captcha_failed`, checked against the live project on 2026-12-11).

Two gaps remained:

1. **Google sign-in** (`/login`, staff invitations, vendor invitations) called
   `signInWithOAuth` straight from the browser. Supabase cannot check a captcha
   for OAuth, so no token was ever verified.
2. On `/login` the widget used `appearance: "interaction-only"`, so most people
   only saw a spinner and could not tell a captcha was there.

## Decisions

- The Turnstile widget on `/login` uses the provider default appearance, so it
  is always visible, and it stays visible above the form for every attempt.
  Each sign-in still consumes the token and re-runs the check.
- Google sign-in goes through `POST /api/auth/google`. The route verifies the
  token with Cloudflare (`verifyHumanChallenge`, same helper as phone codes),
  then starts the OAuth flow on the server with `skipBrowserRedirect` and
  returns the Google URL. The PKCE verifier cookie is therefore only created
  after a passed check, and `/auth/callback` is unchanged.
- The route accepts only the widget actions of the three pages that offer
  Google (`login`, `invitation_auth`, `invite_email_send`) and sanitises `next`
  with `safeNext`.
- Out of scope: the authenticator-code and passkey steps (they follow a
  captcha-protected password sign-in), Supabase settings, removing Google.

Known limit: someone who calls Supabase's authorize endpoint directly, without
the app, is not stopped by our captcha. Google's own sign-in protections still
apply, and staff routes also require a password session.

## Reuse decisions

| Candidate | Path | Decision |
|---|---|---|
| Server token check | `lib/auth/human-verification.ts` `verifyHumanChallenge` | Reuse |
| Widget and token hook | `components/shared/human-verification.tsx` | Reuse; only the login caller's `appearance` prop changes |
| Redirect sanitiser | `lib/auth/safe-next.ts` `safeNext` | Reuse |
| Server Supabase client | `lib/supabase/server.ts` | Reuse (cookie-backed, PKCE) |
| API response helpers | `lib/validation/schemas.ts` `parseBody`/`apiOk`/`apiFail` | Reuse |
| Vendor invite callback builder | `components/vendor/vendor-invite-wizard-state.ts` | Extend: return the `next` path; the server builds the callback |
| Client starter | new `lib/auth/google-sign-in.ts` | New: three consumers (login, staff invitation, vendor invitation) |

## Phases

1. Route `app/api/auth/google/route.ts` with a unit test.
2. Client helper `lib/auth/google-sign-in.ts`.
3. Switch the three Google buttons to the helper and require a token first:
   `app/login/page.tsx`, `app/staff-invitations/[token]/page.tsx`,
   `components/vendor/vendor-invite-account-step.tsx`.
4. Make the `/login` widget visible (drop `interaction-only`, keep it shown).
5. Update tests that described the old behaviour.

Files not touched: `/auth/callback`, staff MFA and passkey pages, the route
guard, Supabase configuration, migrations.

## Resource cost

One Cloudflare siteverify call per Google sign-in attempt (same as phone codes);
no database reads or writes added; no new dependencies.

## Verification

- `npx vitest run` for the new route test and the updated tests.
- `npx tsc --noEmit` and `npm run lint`.
- Manual check on localhost: the widget is visible on `/login`; Google sign-in
  without a fresh check shows the "complete the security check" message; with a
  check it reaches Google.
