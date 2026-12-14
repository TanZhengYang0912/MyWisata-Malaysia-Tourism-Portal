import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

function readSettings(file) {
  return existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
}

export function selectDevEnvironment(mode, local, online) {
  if (mode !== 'local' && mode !== 'online') throw new Error('Expected mode local or online.');
  const isLocal = mode === 'local';
  const selected = isLocal ? local : online;
  const file = isLocal ? '.env.development.local' : '.env.local';

  for (const key of ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) {
    if (!selected[key]?.trim()) throw new Error(`Missing ${key} in ${file}.`);
  }
  const url = selected.NEXT_PUBLIC_SUPABASE_URL;
  const target = isLocal
    ? /^http:\/\/(?:127\.0\.0\.1|localhost):54321\/?$/
    : /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/;
  if (!target.test(url)) throw new Error(`Unexpected ${mode} Supabase URL in ${file}. Check NEXT_PUBLIC_SUPABASE_URL.`);

  // Next loads both files in development. Mask settings exclusive to the other target.
  const other = isLocal ? online : local;
  return {
    ...Object.fromEntries(Object.keys(other).map(key => [key, ''])),
    ...selected,
    // Both dev targets share the demo switches from .env.local.
    NEXT_PUBLIC_DEMO_MODE: online.NEXT_PUBLIC_DEMO_MODE === 'true' ? 'true' : 'false',
    MYLAWATAN_DEMO_TOOLS: online.MYLAWATAN_DEMO_TOOLS === 'true' ? 'true' : 'false',
    MYWISATA_DEMO_TOOLS: 'false',
    MYWISATA_LOCAL_LEGACY_STAFF_AUTH: 'false',
  };
}

async function start(mode, args) {
  const settings = selectDevEnvironment(mode, readSettings('.env.development.local'), readSettings('.env.local'));
  const url = new URL(settings.NEXT_PUBLIC_SUPABASE_URL);
  if (mode === 'local') {
    const health = await fetch(new URL('/auth/v1/health', url), {
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    }).catch(() => null);
    if (!health?.ok) throw new Error('Local Supabase is unavailable. Start Docker and run npx supabase start, then retry npm run dev:local.');
  }
  console.info(`[dev:${mode}] Supabase: ${url.host}`);
  if (mode === 'online') {
    console.warn('Online mode: changes affect the shared Supabase project.');
    if (!settings.STAFF_LOGIN_PRIME_SECRET) {
      console.warn('Staff login unavailable: STAFF_LOGIN_PRIME_SECRET is missing in .env.local.');
    }
  }

  const child = spawnSync(process.execPath, [process.env.npm_execpath, 'run', 'dev:server', '--', ...args], {
    env: { ...process.env, ...settings },
    stdio: 'inherit',
  });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start(process.argv[2], process.argv.slice(3)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
