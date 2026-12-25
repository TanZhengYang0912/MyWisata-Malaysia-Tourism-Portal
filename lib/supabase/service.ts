import { createClient } from '@supabase/supabase-js';

/**
 * True when the URL's path could resolve to another resource than the one the
 * caller named. Always check the text as given, before any URL parsing.
 */
export function isUnsafeRequestUrl(url: string): boolean {
  const path = url.trim().split(/[?#]/, 1)[0]
    .replace(/%(?:25)*2e/gi, '.').replace(/%(?:25)*2f/gi, '/').replace(/%(?:25)*5c/gi, '\\');
  return /[\\\x00-\x1f\x7f]|\/\.{1,2}(?:\/|$)/.test(path);
}

export function createServiceClient(options: { signal?: AbortSignal } = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase service configuration is missing');
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      // This client bypasses row security, so a request must go exactly where it was addressed.
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        if (isUnsafeRequestUrl(input instanceof Request ? input.url : String(input))) throw new Error('Unsafe request path');
        if (!options.signal) return fetch(input, init);
        return fetch(input, {
          ...init, signal: init?.signal ? AbortSignal.any([init.signal, options.signal]) : options.signal,
        });
      },
    },
  });
}
