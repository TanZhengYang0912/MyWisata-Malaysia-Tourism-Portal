import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireStaffPermission: vi.fn(),
  createServiceClient: vi.fn(),
  listCustomWords: vi.fn(),
  addCustomWord: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: mocks.requireStaffPermission }));
vi.mock('@/lib/moderation/custom-words', () => ({
  listCustomWords: mocks.listCustomWords,
  addCustomWord: mocks.addCustomWord,
}));

const { GET, POST } = await import('../route');

function postRequest(body: unknown) {
  return new Request('http://localhost/api/admin/moderation-words', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('/api/admin/moderation-words', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    mocks.createServiceClient.mockReturnValue({ marker: 'service' });
  });

  describe('GET', () => {
    it('requires an authenticated user', async () => {
      mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: null, response: new Response(null, { status: 401 }) });
      const res = await GET();
      expect(res.status).toBe(401);
    });

    it('requires admin.moderation_words.manage', async () => {
      mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'u' }, response: new Response(null, { status: 403 }) });
      const res = await GET();
      expect(res.status).toBe(403);
    });

    it('returns the word list', async () => {
      mocks.listCustomWords.mockResolvedValue([{ id: 'w1', term: 'bengkok', category: 'slur', language: 'ms', isActive: true, createdAt: '2026-09-12T00:00:00Z' }]);
      const res = await GET();
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({ data: [{ term: 'bengkok' }] });
    });
  });

  describe('POST', () => {
    it('requires admin.moderation_words.manage', async () => {
      mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'u' }, response: new Response(null, { status: 403 }) });
      const res = await POST(postRequest({ term: 'x', category: 'profanity' }));
      expect(res.status).toBe(403);
    });

    it('rejects an invalid category', async () => {
      const res = await POST(postRequest({ term: 'x', category: 'nonsense' }));
      expect(res.status).toBe(422);
    });

    it('adds a word and returns it', async () => {
      mocks.addCustomWord.mockResolvedValue({ ok: true, word: { id: 'w1', term: 'bengkok', category: 'slur', language: null, isActive: true, createdAt: '2026-09-12T00:00:00Z' } });
      const res = await POST(postRequest({ term: 'bengkok', category: 'slur' }));
      expect(res.status).toBe(200);
      expect(mocks.addCustomWord).toHaveBeenCalledWith({ marker: 'service' }, { term: 'bengkok', category: 'slur', createdBy: 'admin-1' });
      await expect(res.json()).resolves.toMatchObject({ data: { term: 'bengkok' } });
    });

    it('surfaces a duplicate-word error as 422', async () => {
      mocks.addCustomWord.mockResolvedValue({ ok: false, error: 'This word is already on the list' });
      const res = await POST(postRequest({ term: 'bengkok', category: 'slur' }));
      expect(res.status).toBe(422);
    });
  });
});
