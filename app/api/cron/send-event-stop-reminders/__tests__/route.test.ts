import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn(() => ({ rpc: mocks.rpc })) }));

import { GET, POST } from '../route';

const request = (authorization?: string) => new Request('https://example.test/api/cron/send-event-stop-reminders', {
  headers: authorization ? { authorization } : {},
});

describe('/api/cron/send-event-stop-reminders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', 'cron-secret');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('runs daily at 09:00 Malaysia time through the GET Vercel Cron sends', () => {
    expect(GET).toBe(POST);
    const schedule = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')) as { crons: Array<{ path: string; schedule: string }> };
    expect(schedule.crons).toContainEqual({ path: '/api/cron/send-event-stop-reminders', schedule: '0 1 * * *' });
  });

  it('rejects a call without the cron secret before touching the database', async () => {
    expect((await GET(request('Bearer wrong'))).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('sends through the database function that records each delivery', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: 3, error: null });
    const response = await GET(request('Bearer cron-secret'));
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('send_event_stop_reminders');
    expect(await response.json()).toMatchObject({ data: { sent: 3 } });
  });

  it('reports a failed run instead of claiming success', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000' } });
    expect((await GET(request('Bearer cron-secret'))).status).toBe(503);
  });
});
