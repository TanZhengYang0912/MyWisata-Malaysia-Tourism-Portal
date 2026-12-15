import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ permission: vi.fn(), from: vi.fn(), query: {} as Record<string, ReturnType<typeof vi.fn>>, result: { data: [] as unknown[] | null, error: null as unknown } }));
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: mocks.permission }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: mocks.from }) }));

import { GET } from '../route';

const CAMPAIGN_ID = '22222222-2222-4222-8222-222222222222';
const call = (id = CAMPAIGN_ID) => GET(new Request('http://localhost/test'), { params: Promise.resolve({ id }) });
const row = (index: number) => ({ id: `r-${index}`, event_location_id: 'loc-1', status: 'pending', stall_number: '', requested_stall_number: 'A1', created_at: '2026-12-01T00:00:00Z', vendors: { name: `Vendor ${index}` } });

describe('event booth registrations API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permission.mockResolvedValue({ user: { id: 'staff' }, response: null });
    const query = {
      select: vi.fn(() => query), eq: vi.fn(() => query), order: vi.fn(() => query),
      limit: vi.fn(async () => mocks.result),
    };
    mocks.query = query;
    mocks.from.mockReturnValue(query);
    mocks.result = { data: [row(1)], error: null };
  });

  it('returns the permission response before reading', async () => {
    mocks.permission.mockResolvedValue({ user: null, response: new Response(null, { status: 403 }) });
    expect((await call()).status).toBe(403);
    expect(mocks.permission).toHaveBeenCalledWith('admin.promotion_campaign.manage');
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('rejects an invalid event id', async () => {
    expect((await call('not-a-uuid')).status).toBe(422);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('reads one bounded page of this event only and maps the rows', async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(mocks.from).toHaveBeenCalledWith('promotion_campaign_vendors');
    expect(mocks.query.eq).toHaveBeenCalledWith('campaign_id', CAMPAIGN_ID);
    expect(mocks.query.limit).toHaveBeenCalledWith(501);
    const body = await response.json();
    expect(body.data).toEqual({
      registrations: [{ id: 'r-1', locationId: 'loc-1', vendorName: 'Vendor 1', status: 'pending', stallNumber: '', requestedStallNumber: 'A1', createdAt: '2026-12-01T00:00:00Z' }],
      truncated: false,
    });
  });

  it('returns 500 rows and marks the list truncated when more exist', async () => {
    mocks.result = { data: Array.from({ length: 501 }, (_, index) => row(index)), error: null };
    const body = await (await call()).json();
    expect(body.data.registrations).toHaveLength(500);
    expect(body.data.truncated).toBe(true);
  });
});
