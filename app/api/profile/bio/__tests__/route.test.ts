import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  serviceRpc: vi.fn(),
  moderateBio: vi.fn(),
  reserveAiQuota: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
    rpc: mocks.rpc,
  }),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    rpc: mocks.serviceRpc,
  }),
}));

vi.mock('@/lib/moderation', () => ({
  moderateBio: mocks.moderateBio,
}));

vi.mock('@/lib/rate-limit/ai', () => ({
  reserveAiQuota: mocks.reserveAiQuota,
}));

import { PATCH } from '../route';

function setupProfileMocks(
  storedBio: string | null,
  tier = 'phone_verified',
  updatedTier = 'profile_complete',
  options?: { bioModeratedAt?: string | null; violations?: number; cooldownUntil?: string | null },
) {
  let selectCount = 0;
  const fromSelect = vi.fn(() => {
    selectCount += 1;
    if (selectCount === 1) {
      return {
        eq: () => ({
          single: async () => ({
            data: {
              bio: storedBio,
              bio_violation_count: options?.violations ?? 0,
              bio_cooldown_until: options?.cooldownUntil ?? null,
              tier,
              bio_moderated_at: options?.bioModeratedAt ?? '2026-12-01T00:00:00Z',
            },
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

  mocks.from.mockImplementation(() => ({ select: fromSelect }));
}

describe('PATCH /api/profile/bio', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    mocks.reserveAiQuota.mockResolvedValue(true);
    mocks.moderateBio.mockResolvedValue({ flagged: false, categories: [] });
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.serviceRpc.mockImplementation(async (fn: string) => {
      if (fn === 'save_moderated_profile_bio') return { data: { changed: true, tier: 'phone_verified' }, error: null };
      if (fn === 'record_profile_bio_violation') return { data: { violation_count: 1, bio_cooldown_until: null }, error: null };
      return { data: null, error: null };
    });
  });

  it('saves a moderated bio via atomic server RPC and promotes profile completion', async () => {
    setupProfileMocks(null);

    const response = await PATCH(new Request('http://localhost/api/profile/bio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bio: 'Food lover in Penang' }),
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { updated: true, changed: true, tier: 'profile_complete' },
    });
    expect(mocks.reserveAiQuota).toHaveBeenCalledWith(expect.any(Request), 'profile-bio', 'user-1', 10);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('save_moderated_profile_bio', {
      p_user_id: 'user-1',
      p_bio: 'Food lover in Penang',
    });
    expect(mocks.rpc).toHaveBeenCalledWith('promote_to_profile_complete', { p_user_id: 'user-1' });
  });

  it('counts Unicode code points consistently with Postgres char_length for emoji bios', async () => {
    setupProfileMocks(null);

    // Two flag emojis = 4 UTF-16 code units in JS `.length`, but only 4? Wait: 😀😀 is 4 UTF-16 units and 2 Unicode chars!
    const twoEmojiBio = '😀😀';
    const tooShort = await PATCH(new Request('http://localhost/api/profile/bio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bio: twoEmojiBio }),
    }));
    expect(tooShort.status).toBe(422);
    expect(mocks.moderateBio).not.toHaveBeenCalled();

    const maxUnicodeBio = '😀'.repeat(30);
    const validEmoji = await PATCH(new Request('http://localhost/api/profile/bio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bio: maxUnicodeBio }),
    }));
    expect(validEmoji.status).toBe(200);
  });

  it('skips moderation on already-moderated no-op edits and enforces AI rate limits', async () => {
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
    expect(mocks.reserveAiQuota).not.toHaveBeenCalled();
    expect(mocks.moderateBio).not.toHaveBeenCalled();

    setupProfileMocks('Old bio');
    mocks.reserveAiQuota.mockResolvedValue(false);
    const limited = await PATCH(new Request('http://localhost/api/profile/bio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bio: 'New bio' }),
    }));
    expect(limited.status).toBe(429);
    await expect(limited.json()).resolves.toMatchObject({ error: { code: 'BIO_RATE_LIMITED' } });
    expect(mocks.moderateBio).not.toHaveBeenCalled();
  });

  it('accepts an unchanged bio while other profile steps are still open', async () => {
    setupProfileMocks('Same bio');
    mocks.rpc.mockResolvedValueOnce({ error: { message: 'profile_incomplete: core_fields_required' } });
    const response = await PATCH(new Request('http://localhost/api/profile/bio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bio: 'Same bio' }),
    }));
    expect(response.status).toBe(200);
  });

  it('records moderation violations atomically and surfaces persistence or promotion failures', async () => {
    setupProfileMocks('Old bio');
    mocks.moderateBio.mockResolvedValueOnce({ flagged: true, categories: ['harassment'] });
    mocks.serviceRpc.mockResolvedValueOnce({ data: { violation_count: 3, bio_cooldown_until: '2026-12-21T00:00:00Z' }, error: null });

    const rejected = await PATCH(new Request('http://localhost/api/profile/bio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bio: 'Bad bio text' }),
    }));
    expect(rejected.status).toBe(422);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('record_profile_bio_violation', { p_user_id: 'user-1' });
    await expect(rejected.json()).resolves.toMatchObject({
      error: { code: 'BIO_CONTENT_REJECTED', details: { violationCount: 3 } },
    });

    setupProfileMocks('Old bio');
    mocks.moderateBio.mockResolvedValueOnce({ flagged: true, categories: ['harassment'] });
    mocks.serviceRpc.mockResolvedValueOnce({ data: null, error: { message: 'db down' } });
    const recordFailed = await PATCH(new Request('http://localhost/api/profile/bio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bio: 'Bad bio text 2' }),
    }));
    expect(recordFailed.status).toBe(503);
    await expect(recordFailed.json()).resolves.toMatchObject({ error: { code: 'VIOLATION_RECORD_FAILED' } });

    setupProfileMocks('Old bio');
    mocks.serviceRpc.mockResolvedValueOnce({ data: { changed: true, tier: 'phone_verified' }, error: null });
    mocks.rpc.mockResolvedValueOnce({ error: { message: 'promotion rpc down' } });
    const promoteFailed = await PATCH(new Request('http://localhost/api/profile/bio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bio: 'Valid bio text' }),
    }));
    expect(promoteFailed.status).toBe(503);
    await expect(promoteFailed.json()).resolves.toMatchObject({ error: { code: 'PROFILE_PROMOTION_FAILED' } });
  });
});
