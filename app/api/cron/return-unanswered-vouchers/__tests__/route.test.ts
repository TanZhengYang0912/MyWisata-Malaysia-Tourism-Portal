import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn(() => ({ rpc: mocks.rpc })) }));

import { GET } from '../route';

const request = (authorization?: string) => new Request('https://example.test/api/cron/return-unanswered-vouchers', {
  headers: authorization ? { authorization } : {},
});

describe('/api/cron/return-unanswered-vouchers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', 'cron-secret');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('runs every hour on Vercel and has a Hostinger task', () => {
    const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
    expect(JSON.parse(read('vercel.json')).crons).toContainEqual({ path: '/api/cron/return-unanswered-vouchers', schedule: '30 * * * *' });
    expect(read('scripts/run-event-cron.mjs')).toContain("'unanswered-vouchers': { path: '/api/cron/return-unanswered-vouchers', method: 'GET' }");
  });

  it('rejects a call without the cron secret before touching the database', async () => {
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request('Bearer wrong'))).status).toBe(401);
    vi.stubEnv('CRON_SECRET', '');
    expect((await GET(request('Bearer '))).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('returns one limited batch and says when more may be waiting', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: 100, error: null }).mockResolvedValueOnce({ data: 0, error: null });
    expect(await (await GET(request('Bearer cron-secret'))).json()).toMatchObject({ returned: 100, limitReached: true });
    expect(await (await GET(request('Bearer cron-secret'))).json()).toMatchObject({ returned: 0, limitReached: false });
    expect(mocks.rpc).toHaveBeenCalledWith('return_unanswered_vouchers', { p_limit: 100 });
  });

  it('reports a failed run instead of claiming success', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    expect((await GET(request('Bearer cron-secret'))).status).toBe(500);
  });
});
