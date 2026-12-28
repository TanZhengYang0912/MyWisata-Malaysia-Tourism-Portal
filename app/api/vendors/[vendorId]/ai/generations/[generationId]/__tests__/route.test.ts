import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn(), update: vi.fn(), eq: vi.fn(), is: vi.fn(), maybeSingle: vi.fn() }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor }));

import { PATCH } from '../route';

const GENERATION_ID = '4197969f-d0ea-41c2-ac23-9bf666289453';
const query = { update: mocks.update, eq: mocks.eq, is: mocks.is, select: () => query, maybeSingle: mocks.maybeSingle };
const decide = (body: unknown, generationId = GENERATION_ID) => PATCH(
  new Request('http://localhost/', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ vendorId: 'vendor-1', generationId }) },
);

describe('PATCH /api/vendors/[vendorId]/ai/generations/[generationId]', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    for (const step of [mocks.update, mocks.eq, mocks.is]) step.mockReturnValue(query);
    mocks.maybeSingle.mockResolvedValue({ data: { id: GENERATION_ID }, error: null });
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: 'user-1', serviceDb: { from: () => query } } });
  });

  it('records the decision only on the caller\'s own open draft', async () => {
    const response = await decide({ outcome: 'applied' });
    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ outcome: 'applied', decided_at: expect.any(String) });
    expect(mocks.eq.mock.calls).toEqual([['id', GENERATION_ID], ['user_id', 'user-1'], ['vendor_id', 'vendor-1'], ['status', 'generated']]);
    expect(mocks.is).toHaveBeenCalledWith('outcome', null);
  });

  it('answers 404 for another user\'s draft or a second decision', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect((await decide({ outcome: 'discarded' })).status).toBe(404);
  });

  it.each([
    ['an unknown outcome', { outcome: 'generated' }, GENERATION_ID, 422],
    ['extra fields', { outcome: 'applied', status: 'generated' }, GENERATION_ID, 422],
    ['a malformed id', { outcome: 'applied' }, 'nope', 400],
  ])('refuses %s', async (_name, body, id, status) => {
    expect((await decide(body, id)).status).toBe(status);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('refuses a caller without access to the vendor', async () => {
    mocks.authorizeVendor.mockResolvedValue({ ok: false, response: Response.json({}, { status: 403 }) });
    expect((await decide({ outcome: 'applied' })).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
