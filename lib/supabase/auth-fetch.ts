function authRequestUrl(input: RequestInfo | URL, supabaseUrl: string): URL | null {
  const requestUrl = input instanceof Request ? input.url : input instanceof URL ? input.href : input;

  try {
    const baseUrl = new URL(supabaseUrl);
    const requestedUrl = new URL(requestUrl, baseUrl);
    const basePath = baseUrl.pathname.replace(/\/+$/, '');

    return requestedUrl.origin === baseUrl.origin
      && requestedUrl.pathname.startsWith(`${basePath}/auth/v1/`) ? requestedUrl : null;
  } catch {
    return null;
  }
}

function unavailable(): Response {
  const message = 'Authentication service unavailable';
  return Object.assign(
    new Response(JSON.stringify({ message }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    }),
    { message },
  );
}

/** The fetch every cookie-holding Supabase client uses (browser, server and proxy). */
export function createAuthAwareFetch(supabaseUrl: string): typeof fetch {
  return async (input, init) => {
    try {
      const response = await globalThis.fetch(input, init);
      // Supabase answers 409 while another request is refreshing the same session. auth-js treats any
      // non-5xx refresh error as a dead session and deletes its cookies, so report it as "try again".
      if (response.status !== 409) return response;
      const url = authRequestUrl(input, supabaseUrl);
      return url?.pathname.endsWith('/token') && url.searchParams.get('grant_type') === 'refresh_token' ? unavailable() : response;
    } catch (error) {
      if (!(error instanceof TypeError) || !authRequestUrl(input, supabaseUrl)) throw error;
      return unavailable();
    }
  };
}
