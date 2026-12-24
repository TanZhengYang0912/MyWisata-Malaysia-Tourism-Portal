import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ db: { auth: { getUser: vi.fn() }, from: vi.fn() }, service: { from: vi.fn() }, isSuperAdmin: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => mocks.db }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => mocks.service }));
vi.mock('@/lib/affiliate/admin-guard', () => ({ isSuperAdmin: mocks.isSuperAdmin }));

import { GET } from '../route';

const flag = { id: 'flag-1', source_type: 'ticket_reply', source_id: 'reply-1', user_id: null, flag_type: 'slur', severity: 'high', original_excerpt: null, status: 'open', created_at: '2026-12-01T00:00:00Z', reviewed_at: null };

function table(result: { data: unknown; error: unknown }) {
  const query: Record<string, unknown> = { then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve) };
  for (const method of ['select', 'order', 'in']) query[method] = vi.fn(() => query);
  return query;
}

describe('GET /api/admin/moderation/flags', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.auth.getUser.mockResolvedValue({ data: { user: { id: 'admin-1' } } });
    mocks.isSuperAdmin.mockResolvedValue(true);
    mocks.db.from.mockImplementation((name: string) => name === 'moderation_flags'
      ? table({ data: [flag], error: null })
      : table({ data: null, error: { message: `permission denied for table ${name}` } }));
    mocks.service.from.mockImplementation(() => table({ data: [{ id: 'reply-1', ticket_id: 'ticket-9' }], error: null }));
  });

  it('links a flagged reply to its ticket although signed-in roles cannot read reply ids', async () => {
    const body = await (await GET()).json();
    expect(body.data[0].ticketId).toBe('ticket-9');
    expect(mocks.service.from.mock.calls).toEqual([['support_ticket_replies']]);
  });

  it('never touches the service client for anyone but a Super Admin', async () => {
    mocks.isSuperAdmin.mockResolvedValue(false);
    expect((await GET()).status).toBe(403);
    expect(mocks.service.from).not.toHaveBeenCalled();
  });

  it('reports a failed load instead of an empty list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.db.from.mockImplementation(() => table({ data: null, error: { message: 'down' } }));
    expect((await GET()).status).toBe(500);
  });
});
