import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  moderateBio: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
    rpc: mocks.rpc,
  }),
}));

vi.mock('@/lib/moderation', () => ({
  moderateBio: mocks.moderateBio,
}));

import { PATCH } from '../route';

describe('PATCH /api/profile/bio', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    mocks.moderateBio.mockResolvedValue({ flagged: false, categories: [] });
    mocks.rpc.mockResolvedValue({ error: null });
  });

  function setupProfileMocks(storedBio: string | null, tier = 'phone_verified', updatedTier = 'profile_complete') {
    const updateSingle = vi.fn().mockResolvedValue({ data: { id: 'user-1' }, error: null });
    const updateSelect = vi.fn().mockReturnValue({ maybeSingle: updateSingle });
    const updateIs = vi.fn().mockReturnValue({ select: updateSelect });
    const updateNeq = vi.fn().mockReturnValue({ select: updateSelect });
    const updateEq = vi.fn().mockReturnValue({ is: updateIs, neq: updateNeq });
    const update = vi.fn().mockReturnValue({ eq: updateEq });

    let selectCount = 0;
    const fromSelect = vi.fn(() => {
      selectCount += 1;
      if (selectCount === 1) {
        return {
          eq: () => ({
            single: async () => ({
              data: { bio: storedBio, bio_violation_count: 0, bio_cooldown_until: null, tier },
              error: null,
            }),
          }),
        };
      }
      return {
        eq: () => ({
          single: async () => ({ data: { tier: updatedTier }, error: null }),
        }),
      };
    });

    mocks.from.mockImplementation(() => ({ select: fromSelect, update }));
    return { updateIs, updateNeq };
  }

  it('saves a first-time bio when the stored bio column is null', async () => {
    const { updateIs, updateNeq } = setupProfileMocks(null);

    const response = await PATCH(new Request('http://localhost/api/profile/bio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bio: 'Food lover in Penang' }),
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { updated: true, changed: true, tier: 'profile_complete' },
    });
    expect(updateIs).toHaveBeenCalledWith('bio', null);
    expect(updateNeq).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith('promote_to_profile_complete', { p_user_id: 'user-1' });
  });

  it('uses .neq when updating an existing non-null bio and skips no-op edits without calling moderation', async () => {
    const { updateIs, updateNeq } = setupProfileMocks('Old bio');

    const response = await PATCH(new Request('http://localhost/api/profile/bio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bio: 'New bio' }),
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { updated: true, changed: true },
    });
    expect(updateNeq).toHaveBeenCalledWith('bio', 'New bio');
    expect(updateIs).not.toHaveBeenCalled();

    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    setupProfileMocks('Same bio', 'profile_complete');
    const noopResponse = await PATCH(new Request('http://localhost/api/profile/bio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bio: 'Same bio' }),
    }));
    expect(noopResponse.status).toBe(200);
    await expect(noopResponse.json()).resolves.toMatchObject({
      data: { updated: true, changed: false, tier: 'profile_complete' },
    });
    expect(mocks.moderateBio).not.toHaveBeenCalled();
  });
});
