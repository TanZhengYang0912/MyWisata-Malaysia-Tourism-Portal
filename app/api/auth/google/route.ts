import { z } from 'zod';
import { verifyHumanChallenge } from '@/lib/auth/human-verification';
import { safeNext } from '@/lib/auth/safe-next';
import { resolvePublicSiteOrigin } from '@/lib/auth/site-address';
import { createClient } from '@/lib/supabase/server';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

// Supabase cannot check a captcha on Google sign-in, so the app checks it here
// before starting the Google redirect. The token must come from the widget of
// one of the pages that offer Google sign-in.
const schema = z.object({
  captchaToken: z.string().trim().min(1).max(2048),
  action: z.enum(['login', 'invitation_auth', 'invite_email_send']),
  next: z.string().max(2048),
}).strict();

export async function POST(request: Request) {
  const parsed = await parseBody(request, schema);
  if (!parsed.ok) return parsed.response;

  const challenge = await verifyHumanChallenge(parsed.data.captchaToken, parsed.data.action);
  if (!challenge.ok) return apiFail(challenge.code, 'Complete the security check and try again.', challenge.status);

  // Started server-side so the PKCE verifier cookie only exists after a passed check.
  let origin: string;
  try {
    origin = resolvePublicSiteOrigin(new URL(request.url));
  } catch {
    return apiFail('OAUTH_START_FAILED', 'Google sign-in could not be started.', 502);
  }
  const db = await createClient();
  const { data, error } = await db.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(safeNext(parsed.data.next))}`,
      skipBrowserRedirect: true,
    },
  });
  if (error || !data?.url) return apiFail('OAUTH_START_FAILED', 'Google sign-in could not be started.', 502);
  return apiOk({ url: data.url });
}
