import 'server-only';
import { isDemoToolRuntimeEnabled } from '@/lib/demo/runtime';

/**
 * Whether staff must have a verified (password + authenticator code) session.
 * Off only in the explicit localhost legacy development mode. The name is kept
 * from the passkey era to avoid churn across its callers.
 */
export function staffPasskeyEnforcementEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV !== 'development' || env.MYWISATA_LOCAL_LEGACY_STAFF_AUTH !== 'true'
    || (env.MYWISATA_ENV && !['development', 'local'].includes(env.MYWISATA_ENV))
    || (env.VERCEL_ENV && env.VERCEL_ENV !== 'development')
    || !isDemoToolRuntimeEnabled({ NODE_ENV: env.NODE_ENV, MYWISATA_DEMO_TOOLS: env.MYWISATA_DEMO_TOOLS, MYWISATA_ENV: env.MYWISATA_ENV, VERCEL_ENV: env.VERCEL_ENV })) return true;
  try {
    const url = new URL(env.NEXT_PUBLIC_SITE_URL ?? '');
    return !(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      && url.pathname === '/' && !url.search && !url.hash);
  } catch { return true; }
}
