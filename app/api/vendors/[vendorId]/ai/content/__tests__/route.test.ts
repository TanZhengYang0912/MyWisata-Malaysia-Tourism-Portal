import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorizeVendor: vi.fn(),
  authorizeOutlet: vi.fn(),
  generateContentDraft: vi.fn(),
  reserveAiQuota: vi.fn(),
  log: { id: 'generation-1', rateLimited: vi.fn(), failed: vi.fn(), finished: vi.fn() },
  startLog: vi.fn(),
}));

vi.mock('@/lib/vendor-authorization', () => ({
  authorizeVendor: mocks.authorizeVendor,
  authorizeOutlet: mocks.authorizeOutlet,
}));
vi.mock('@/lib/ai/content-assistant', () => ({ generateContentDraft: mocks.generateContentDraft }));
vi.mock('@/lib/ai/generation-log', () => ({ startAiGenerationLog: mocks.startLog }));
vi.mock('@/lib/rate-limit/ai', () => ({ reserveAiQuota: mocks.reserveAiQuota }));

import { POST } from '../route';

const ownerAccess = {
  ok: true,
  access: {
    userId: 'owner-1',
    vendorId: 'vendor-1',
    role: 'vendor_owner',
    outletIds: ['3197969f-d0ea-41c2-ac23-9bf666289453'],
    isOwner: true,
    isOutletManager: false,
    serviceDb: {},
    authDb: {},
  },
} as const;

// Chainable query stub: builder calls return itself; awaiting or maybeSingle() resolves the result.
function queryResult(result: { data: unknown; error: { message: string } | null }) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'order', 'limit']) builder[method] = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(async () => result);
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return builder;
}

function outletDb(outlet: unknown) {
  return {
    from: vi.fn((table: string) => table === 'outlets'
      ? queryResult({ data: outlet, error: null })
      : queryResult({ data: [{ name: 'Pure Sesame Oil 640ml', product_type: 'physical', categories: { name: 'Retail' } }], error: null })),
  };
}

function request(body: Record<string, unknown>) {
  return new Request('http://localhost/api/vendors/vendor-1/ai/content', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/vendors/[vendorId]/ai/content', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authorizeVendor.mockResolvedValue(ownerAccess);
    mocks.authorizeOutlet.mockResolvedValue(ownerAccess);
    mocks.reserveAiQuota.mockResolvedValue(true);
    mocks.startLog.mockReturnValue(mocks.log);
    mocks.generateContentDraft.mockResolvedValue({ available: true, provider: 'modelscope', model: 'test-model', draft: 'A polished draft.' });
  });

  it('generates a business profile draft for the vendor owner', async () => {
    const response = await POST(request({ surface: 'business_profile', name: 'Rasa Malaysia Kitchen', businessType: 'Food & tourism', description: 'Local flavours.' }), { params: Promise.resolve({ vendorId: 'vendor-1' }) });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { draft: 'A polished draft.' } });
    expect(mocks.authorizeVendor).toHaveBeenCalledWith('vendor-1', ['vendor_owner']);
    expect(mocks.generateContentDraft).toHaveBeenCalledWith('business_profile', expect.objectContaining({ name: 'Rasa Malaysia Kitchen' }));
  });

  it('logs the draft for its user and surface, and returns the log id', async () => {
    const response = await POST(request({ surface: 'business_profile', name: 'Rasa Malaysia Kitchen' }), { params: Promise.resolve({ vendorId: 'vendor-1' }) });

    await expect(response.json()).resolves.toMatchObject({ data: { generationId: 'generation-1' } });
    expect(mocks.startLog).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner-1', vendorId: 'vendor-1', surface: 'business_profile' }));
    expect(mocks.log.finished).toHaveBeenCalledTimes(1);
  });

  it('logs a request over the limit and a crashed provider call', async () => {
    const body = { surface: 'business_profile', name: 'Rasa Malaysia Kitchen' };
    mocks.reserveAiQuota.mockResolvedValueOnce(false);
    expect((await POST(request(body), { params: Promise.resolve({ vendorId: 'vendor-1' }) })).status).toBe(429);
    expect(mocks.log.rateLimited).toHaveBeenCalledTimes(1);

    mocks.generateContentDraft.mockRejectedValueOnce(new Error('boom'));
    expect((await POST(request(body), { params: Promise.resolve({ vendorId: 'vendor-1' }) })).status).toBe(503);
    expect(mocks.log.failed).toHaveBeenCalledTimes(1);
    expect(mocks.log.finished).not.toHaveBeenCalled();
  });

  it('uses outlet authorization and real outlet facts for outlet-page drafts', async () => {
    mocks.authorizeOutlet.mockResolvedValue({
      ...ownerAccess,
      access: { ...ownerAccess.access, serviceDb: outletDb({ name: 'Jalan Burma', city: 'George Town', state: 'Penang', hotel_about: null, amenity_codes: null }) },
    });
    mocks.generateContentDraft.mockResolvedValue({ available: true, provider: 'gemini', model: 'test-model', draft: { title: 'Taste Georgetown', body: 'Local flavours.', cta: 'View menu' } });
    const response = await POST(request({ surface: 'outlet_page', outletId: '3197969f-d0ea-41c2-ac23-9bf666289453', heroTitle: 'Welcome', heroBody: 'Come by.' }), { params: Promise.resolve({ vendorId: 'vendor-1' }) });

    expect(response.status).toBe(200);
    expect(mocks.authorizeOutlet).toHaveBeenCalledWith('vendor-1', '3197969f-d0ea-41c2-ac23-9bf666289453', ['vendor_owner'], { requireApproved: true });
    expect(mocks.generateContentDraft).toHaveBeenCalledWith('outlet_page', expect.objectContaining({
      outletName: 'Jalan Burma',
      location: 'George Town, Penang',
      products: [{ name: 'Pure Sesame Oil 640ml', type: 'physical', category: 'Retail' }],
      currentHeroTitle: 'Welcome',
    }));
    await expect(response.json()).resolves.toMatchObject({ data: { draft: { title: 'Taste Georgetown' } } });
  });

  it('refuses an outlet-page draft before it is logged or counted when the caller is not the owner', async () => {
    mocks.authorizeOutlet.mockResolvedValue({ ok: false, response: Response.json({ error: { code: 'FORBIDDEN' } }, { status: 403 }) });
    const response = await POST(request({ surface: 'outlet_page', outletId: '3197969f-d0ea-41c2-ac23-9bf666289453' }), { params: Promise.resolve({ vendorId: 'vendor-1' }) });

    expect(response.status).toBe(403);
    expect(mocks.startLog).not.toHaveBeenCalled();
    expect(mocks.reserveAiQuota).not.toHaveBeenCalled();
  });

  it('rejects client-supplied outlet facts that the server now owns', async () => {
    const response = await POST(request({ surface: 'outlet_page', outletId: '3197969f-d0ea-41c2-ac23-9bf666289453', outletName: 'Spoofed', productNames: ['Fake'] }), { params: Promise.resolve({ vendorId: 'vendor-1' }) });

    expect(response.status).toBe(422);
    expect(mocks.generateContentDraft).not.toHaveBeenCalled();
  });

  it('returns 404 when the outlet is not in the vendor', async () => {
    mocks.authorizeOutlet.mockResolvedValue({ ...ownerAccess, access: { ...ownerAccess.access, serviceDb: outletDb(null) } });
    const response = await POST(request({ surface: 'outlet_page', outletId: '3197969f-d0ea-41c2-ac23-9bf666289453' }), { params: Promise.resolve({ vendorId: 'vendor-1' }) });

    expect(response.status).toBe(404);
    expect(mocks.generateContentDraft).not.toHaveBeenCalled();
  });

  it('keeps provider configuration details private and offers a manual fallback', async () => {
    mocks.generateContentDraft.mockResolvedValue({ available: false, reason: 'authentication_failed' });

    const response = await POST(request({ surface: 'business_profile', name: 'Rasa Malaysia Kitchen' }), { params: Promise.resolve({ vendorId: 'vendor-1' }) });

    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error).toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect(body.error.message).toContain('manually');
    expect(body.error.message).not.toMatch(/token|key|authentication/i);
  });

  it('explains when personal content was withheld from AI', async () => {
    mocks.generateContentDraft.mockResolvedValue({ available: false, reason: 'sensitive_input' });

    const response = await POST(request({ surface: 'business_profile', name: 'Rasa Malaysia Kitchen' }), { params: Promise.resolve({ vendorId: 'vendor-1' }) });

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'AI_PERSONAL_DATA_WITHHELD', message: expect.stringContaining('write the content manually') },
    });
  });

  it('accepts seeded outlet ids that are not RFC 4122 UUIDs', async () => {
    const seededOutletId = '7a17248b-58e9-2e16-9ad5-3d42176a4263';
    mocks.authorizeOutlet.mockResolvedValue({ ...ownerAccess, access: { ...ownerAccess.access, serviceDb: outletDb({ name: 'Jalan Burma', city: null, state: null, hotel_about: null, amenity_codes: null }) } });
    mocks.generateContentDraft.mockResolvedValue({ available: true, provider: 'gemini', model: 'test', draft: { title: 'T', body: 'B' } });
    const response = await POST(request({ surface: 'outlet_page', outletId: seededOutletId }), { params: Promise.resolve({ vendorId: 'vendor-1' }) });
    expect(response.status).toBe(200);
    expect(mocks.authorizeOutlet).toHaveBeenCalledWith('vendor-1', seededOutletId, ['vendor_owner'], { requireApproved: true });
  });

  describe('inbox reply', () => {
    const threadId = '4197969f-d0ea-41c2-ac23-9bf666289453';
    const reply = (rows: Record<string, { data: unknown; error: { message: string } | null }>) => {
      const from = vi.fn((table: string) => queryResult(rows[table]));
      mocks.authorizeVendor.mockResolvedValue({ ...ownerAccess, access: { ...ownerAccess.access, authDb: { from } } });
      return POST(request({ surface: 'inbox_reply', threadId }), { params: Promise.resolve({ vendorId: 'vendor-1' }) });
    };
    const thread = { data: { id: threadId, customer_id: 'customer-1', outlet_id: 'outlet-1' }, error: null };
    const failed = { data: null, error: { message: 'unavailable' } };

    it('reads the conversation with the user\'s own client', async () => {
      const response = await reply({ chat_threads: thread, chat_messages: { data: [{ sender_id: 'customer-1', body: 'Open today?', created_at: '2026-12-01T00:00:00Z' }], error: null } });
      expect(response.status).toBe(200);
      expect(mocks.generateContentDraft).toHaveBeenCalledWith('inbox_reply', { messages: [{ speaker: 'traveller', text: 'Open today?' }] });
    });

    it.each([
      ['a thread the user cannot read', { chat_threads: { data: null, error: null } }, 404],
      ['a failed thread read', { chat_threads: failed }, 500],
      ['a failed message read', { chat_threads: thread, chat_messages: failed }, 500],
      ['an empty conversation', { chat_threads: thread, chat_messages: { data: [], error: null } }, 422],
    ])('answers %s', async (_name, rows, status) => {
      expect((await reply(rows)).status).toBe(status);
      expect(mocks.generateContentDraft).not.toHaveBeenCalled();
    });
  });
});
