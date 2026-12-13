import assert from 'node:assert/strict';
import test from 'node:test';
import { selectDevEnvironment } from '../dev-supabase.mjs';

const local = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'local-public',
  SUPABASE_SERVICE_ROLE_KEY: 'local-service',
  STAFF_LOGIN_PRIME_SECRET: 'local-only',
};

const online = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'online-public',
  SUPABASE_SERVICE_ROLE_KEY: 'online-service',
  MYLAWATAN_DEMO_TOOLS: 'true',
  NEXT_PUBLIC_DEMO_MODE: 'true',
  SMTP_USER: 'online-only',
};

test('local uses only local settings and blocks online fallback', () => {
  const env = selectDevEnvironment('local', local, online);
  assert.equal(env.NEXT_PUBLIC_SUPABASE_URL, local.NEXT_PUBLIC_SUPABASE_URL);
  assert.equal(env.NEXT_PUBLIC_SUPABASE_ANON_KEY, local.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  assert.equal(env.SUPABASE_SERVICE_ROLE_KEY, local.SUPABASE_SERVICE_ROLE_KEY);
  assert.equal(env.STAFF_LOGIN_PRIME_SECRET, local.STAFF_LOGIN_PRIME_SECRET);
  assert.equal(env.SMTP_USER, '');
});

test('online overrides Next development settings without using local staff secrets', () => {
  const env = selectDevEnvironment('online', local, {
    ...online,
    MYLAWATAN_DEMO_TOOLS: 'false',
    NEXT_PUBLIC_DEMO_MODE: 'false',
  });
  assert.equal(env.NEXT_PUBLIC_SUPABASE_URL, online.NEXT_PUBLIC_SUPABASE_URL);
  assert.equal(env.NEXT_PUBLIC_SUPABASE_ANON_KEY, online.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  assert.equal(env.SUPABASE_SERVICE_ROLE_KEY, online.SUPABASE_SERVICE_ROLE_KEY);
  assert.equal(env.STAFF_LOGIN_PRIME_SECRET, '');
  assert.equal(env.MYLAWATAN_DEMO_TOOLS, 'false');
  assert.equal(env.NEXT_PUBLIC_DEMO_MODE, 'false');
  assert.equal(online.NEXT_PUBLIC_DEMO_MODE, 'true');
});

test('rejects swapped targets, unknown modes and incomplete credentials', () => {
  assert.throws(() => selectDevEnvironment('local', online, local), /local/);
  assert.throws(() => selectDevEnvironment('online', online, local), /online/);
  assert.throws(() => selectDevEnvironment('other', local, online), /mode/);
  assert.throws(() => selectDevEnvironment('online', local, { ...online, SUPABASE_SERVICE_ROLE_KEY: '' }), /SUPABASE_SERVICE_ROLE_KEY/);
  assert.throws(() => selectDevEnvironment('local', {}, online), /NEXT_PUBLIC_SUPABASE_URL/);
});

for (const mode of ['local', 'online']) {
  test(`${mode} reads both demo flags independently from .env.local`, () => {
    for (const tools of ['true', 'false', undefined]) {
      for (const demo of ['true', 'false', undefined]) {
        const env = selectDevEnvironment(mode, {
          ...local,
          MYLAWATAN_DEMO_TOOLS: tools === 'true' ? 'false' : 'true',
          NEXT_PUBLIC_DEMO_MODE: demo === 'true' ? 'false' : 'true',
        }, { ...online, MYLAWATAN_DEMO_TOOLS: tools, NEXT_PUBLIC_DEMO_MODE: demo });
        assert.equal(env.MYLAWATAN_DEMO_TOOLS, tools ?? 'false');
        assert.equal(env.NEXT_PUBLIC_DEMO_MODE, demo ?? 'false');
        assert.equal(env.MYWISATA_LOCAL_LEGACY_STAFF_AUTH, 'false');
      }
    }
  });
}
