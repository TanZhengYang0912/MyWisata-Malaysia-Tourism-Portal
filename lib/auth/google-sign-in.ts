export type GoogleSignInAction = 'login' | 'invitation_auth' | 'invite_email_send';

/** Asks the server to check the captcha and start Google sign-in, then follows its redirect. */
export async function startGoogleSignIn(input: { captchaToken: string; action: GoogleSignInAction; next: string }): Promise<'started' | 'captcha' | 'failed'> {
  try {
    const response = await fetch('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const body = await response.json().catch(() => null) as { data?: { url?: unknown }; error?: { code?: string } } | null;
    const url = body?.data?.url;
    if (response.ok && typeof url === 'string' && url.startsWith('https://')) {
      window.location.assign(url);
      return 'started';
    }
    return body?.error?.code?.startsWith('HUMAN_VERIFICATION') ? 'captcha' : 'failed';
  } catch {
    return 'failed';
  }
}
