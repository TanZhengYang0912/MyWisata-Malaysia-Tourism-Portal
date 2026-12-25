import { describe, expect, it, vi, beforeEach } from 'vitest';

const getUser = vi.fn();
const createClient = vi.fn();
vi.mock('@/lib/supabase/server', () => ({ createClient }));

const createServiceClient = vi.fn();
vi.mock('@/lib/supabase/service', () => ({ createServiceClient }));

const translateMessage = vi.fn();
vi.mock('@/lib/chat/translate', () => ({ translateMessage }));

const reserveAiQuota = vi.fn();
vi.mock('@/lib/rate-limit/ai', () => ({ reserveAiQuota }));

const { POST } = await import('../route');

const MESSAGE_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

function request(body: unknown) {
  return new Request('http://localhost/api/chat/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Chainable query builder stub matching the shape the route calls. */
function queryStub(result: { data: unknown; error: unknown }) {
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(async () => result);
  return builder;
}

describe('POST /api/chat/translate', () => {
  let serviceFrom: ReturnType<typeof vi.fn>;
  let tables: ReturnType<typeof vi.fn>;
  let upsert: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    tables = vi.fn();
    createClient.mockResolvedValue({ auth: { getUser }, from: tables });

    upsert = vi.fn().mockResolvedValue({ error: null });
    // The service client only writes the translation cache.
    serviceFrom = vi.fn((table: string) => {
      if (table === 'chat_message_translations') return { upsert };
      throw new Error(`unexpected service table ${table}`);
    });
    createServiceClient.mockReturnValue({ from: serviceFrom });
    reserveAiQuota.mockResolvedValue(true);
  });

  it('requires sign-in', async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    const response = await POST(request({ messageId: MESSAGE_ID, targetLang: 'bm' }));
    expect(response.status).toBe(401);
  });

  it('rejects a request for a message in a thread the caller cannot see', async () => {
    tables.mockReturnValue(queryStub({ data: null, error: null })); // RLS miss = not a participant

    const response = await POST(request({ messageId: MESSAGE_ID, targetLang: 'bm' }));
    expect(response.status).toBe(404);
    expect(serviceFrom).not.toHaveBeenCalled();
    expect(translateMessage).not.toHaveBeenCalled();
  });

  it('keeps the participant check when the message is visible but its thread is not', async () => {
    tables.mockImplementation((table: string) => queryStub({
      data: table === 'chat_messages' ? { id: MESSAGE_ID, thread_id: 'thread-1', body: 'Hello' } : null, error: null,
    }));

    expect((await POST(request({ messageId: MESSAGE_ID, targetLang: 'bm' }))).status).toBe(403);
    expect(translateMessage).not.toHaveBeenCalled();
  });

  it.each(['chat_messages', 'chat_message_translations'])('answers 500 when the %s read fails', async (failing) => {
    tables.mockImplementation((table: string) => {
      if (table === failing) return queryStub({ data: null, error: { message: 'read failed' } });
      if (table === 'chat_threads') return queryStub({ data: { id: 'thread-1', customer_id: USER_ID, outlet_id: 'outlet-1' }, error: null });
      return queryStub({ data: { id: MESSAGE_ID, thread_id: 'thread-1', body: 'Hello' }, error: null });
    });

    expect((await POST(request({ messageId: MESSAGE_ID, targetLang: 'bm' }))).status).toBe(500);
    expect(translateMessage).not.toHaveBeenCalled();
  });

  it('returns a cached translation without calling the LLM again', async () => {
    tables.mockImplementation((table: string) => {
      if (table === 'chat_threads') return queryStub({ data: { id: 'thread-1', customer_id: USER_ID, outlet_id: 'outlet-1' }, error: null });
      if (table === 'chat_messages') return queryStub({ data: { id: MESSAGE_ID, thread_id: 'thread-1', body: 'Hello' }, error: null });
      if (table === 'chat_message_translations') return queryStub({ data: { translated_text: 'Helo' }, error: null });
      throw new Error(`unexpected table ${table}`);
    });

    const response = await POST(request({ messageId: MESSAGE_ID, targetLang: 'bm' }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toEqual({ translatedText: 'Helo', cached: true });
    expect(translateMessage).not.toHaveBeenCalled();
  });

  it('translates, caches, and returns the fresh translation on a cache miss', async () => {
    tables.mockImplementation((table: string) => {
      if (table === 'chat_threads') return queryStub({ data: { id: 'thread-1', customer_id: USER_ID, outlet_id: 'outlet-1' }, error: null });
      if (table === 'chat_messages') return queryStub({ data: { id: MESSAGE_ID, thread_id: 'thread-1', body: 'Hello, is this available?' }, error: null });
      if (table === 'chat_message_translations') return queryStub({ data: null, error: null });
      throw new Error(`unexpected table ${table}`);
    });
    translateMessage.mockResolvedValue('Helo, ini tersedia?');

    const response = await POST(request({ messageId: MESSAGE_ID, targetLang: 'bm' }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toEqual({ translatedText: 'Helo, ini tersedia?', cached: false });
    expect(translateMessage).toHaveBeenCalledWith('Hello, is this available?', 'bm');
    expect(upsert).toHaveBeenCalledWith(
      { message_id: MESSAGE_ID, target_lang: 'bm', translated_text: 'Helo, ini tersedia?' },
      { onConflict: 'message_id,target_lang' },
    );
  });

  it('refuses with 429 and never calls the LLM once the caller is over the AI limit', async () => {
    tables.mockImplementation((table: string) => {
      if (table === 'chat_threads') return queryStub({ data: { id: 'thread-1', customer_id: USER_ID, outlet_id: 'outlet-1' }, error: null });
      if (table === 'chat_messages') return queryStub({ data: { id: MESSAGE_ID, thread_id: 'thread-1', body: 'Hello' }, error: null });
      if (table === 'chat_message_translations') return queryStub({ data: null, error: null });
      throw new Error(`unexpected table ${table}`);
    });
    reserveAiQuota.mockResolvedValue(false);

    const response = await POST(request({ messageId: MESSAGE_ID, targetLang: 'zh' }));

    expect(response.status).toBe(429);
    expect(reserveAiQuota).toHaveBeenCalledWith(expect.any(Request), 'chat-translate', USER_ID, 60);
    expect(translateMessage).not.toHaveBeenCalled();
  });

  it('fails gracefully (not a crash) when the LLM call throws', async () => {
    tables.mockImplementation((table: string) => {
      if (table === 'chat_threads') return queryStub({ data: { id: 'thread-1', customer_id: USER_ID, outlet_id: 'outlet-1' }, error: null });
      if (table === 'chat_messages') return queryStub({ data: { id: MESSAGE_ID, thread_id: 'thread-1', body: 'Hello' }, error: null });
      if (table === 'chat_message_translations') return queryStub({ data: null, error: null });
      throw new Error(`unexpected table ${table}`);
    });
    translateMessage.mockRejectedValue(new Error('Gemini timed out'));

    const response = await POST(request({ messageId: MESSAGE_ID, targetLang: 'zh' }));
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.error.code).toBe('TRANSLATE_FAILED');
  });

  it('explains when personal data was withheld and preserves manual translation', async () => {
    tables.mockImplementation((table: string) => {
      if (table === 'chat_threads') return queryStub({ data: { id: 'thread-1', customer_id: USER_ID, outlet_id: 'outlet-1' }, error: null });
      if (table === 'chat_messages') return queryStub({ data: { id: MESSAGE_ID, thread_id: 'thread-1', body: 'Call me at 012-3456789' }, error: null });
      if (table === 'chat_message_translations') return queryStub({ data: null, error: null });
      throw new Error(`unexpected table ${table}`);
    });
    translateMessage.mockRejectedValue(new Error('sensitive_data_detected'));

    const response = await POST(request({ messageId: MESSAGE_ID, targetLang: 'zh' }));

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'TRANSLATION_PRIVACY_BLOCKED', message: expect.stringContaining('translate it manually') },
    });
    expect(reserveAiQuota).not.toHaveBeenCalled();
    expect(translateMessage).not.toHaveBeenCalled();
  });

  it('rejects an invalid target language', async () => {
    const response = await POST(request({ messageId: MESSAGE_ID, targetLang: 'fr' }));
    expect(response.status).toBe(422);
    expect(createServiceClient).not.toHaveBeenCalled();
  });
});
