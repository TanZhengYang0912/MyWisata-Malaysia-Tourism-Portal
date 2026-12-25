import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn(), bucket: vi.fn(), download: vi.fn(), createServiceClient: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mocks.getUser }, from: mocks.from, storage: { from: mocks.bucket } }),
}));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));

import { GET } from '../route';

const IMAGE_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const PATH = `${USER_ID}/${IMAGE_ID}.png`;

function row(data: unknown, error: unknown = null) {
  const builder: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ['select', 'eq', 'is', 'abortSignal']) builder[method] = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(async () => ({ data, error }));
  mocks.from.mockReturnValue(builder);
  return builder;
}

const get = () => GET(new Request(`http://localhost/api/recommendations/images?imageId=${IMAGE_ID}`));

describe('GET /api/recommendations/images', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
    mocks.bucket.mockReturnValue({ download: mocks.download });
    mocks.download.mockResolvedValue({ data: new Blob(['image'], { type: 'image/png' }), error: null });
  });

  it('reads the row and the file with the owner’s own client', async () => {
    const read = row({ storage_path: PATH });

    const response = await get();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(mocks.from).toHaveBeenCalledWith('recommendation_images');
    expect(read.eq.mock.calls).toEqual([
      ['id', IMAGE_ID], ['owner_id', USER_ID], ['is_staged', false], ['upload_completed', true],
    ]);
    expect(read.is).toHaveBeenCalledWith('removed_at', null);
    expect(mocks.bucket).toHaveBeenCalledWith('recommendation-images');
    expect(mocks.download).toHaveBeenCalledWith(PATH, {}, { signal: expect.any(AbortSignal) });
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it.each([
    ['is missing', null],
    ['cannot be read', { message: 'read failed' }],
  ])('answers 404 when the row %s', async (_label, error) => {
    row(null, error);

    expect((await get()).status).toBe(404);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('answers 503 when the file cannot be read', async () => {
    row({ storage_path: PATH });
    mocks.download.mockResolvedValue({ data: null, error: { message: 'read failed' } });

    expect((await get()).status).toBe(503);
  });
});
