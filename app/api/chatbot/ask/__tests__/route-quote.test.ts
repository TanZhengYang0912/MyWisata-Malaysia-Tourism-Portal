import { beforeEach, describe, expect, it, vi } from 'vitest';

const QUOTED = '123e4567-e89b-42d3-a456-426614174000';
const mocks = vi.hoisted(() => ({ from: vi.fn(), answer: vi.fn(), eq: vi.fn(), quoted: null as unknown }));
function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const method of ['select', 'insert', 'order', 'limit']) b[method] = vi.fn(() => b);
  b.eq = vi.fn((column: string, value: unknown) => { mocks.eq(table, column, value); return b; });
  b.maybeSingle = vi.fn(async () => (table === 'chatbot_sessions'
    ? { data: { id: 'session-1', session_key: 'my-session', user_id: 'customer-1' }, error: null }
    : { data: mocks.quoted, error: null }));
  b.single = vi.fn(async () => ({ data: { id: table === 'chatbot_messages' ? 'new-message' : 'x' }, error: null }));
  b.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
  return b;
}
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'customer-1' } } }) } })) }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: mocks.from }) }));
vi.mock('@/lib/chatbot/answer', () => ({ answerQuestion: mocks.answer }));
vi.mock('@/lib/moderation/clean', () => ({ cleanUserContent: async (text: string) => ({ display: text, original: text, hadPII: false, hadSlur: false }) }));
vi.mock('@/lib/moderation/flags', () => ({ logModerationFlag: vi.fn() }));
vi.mock('@/lib/rate-limit/ai', () => ({ reserveAiQuota: async () => true }));

import { POST } from '../route';

const ask = (body: Record<string, unknown>) => POST(new Request('http://localhost/api/chatbot/ask', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sessionKey: 'my-session', question: 'Is this one open on Sunday?', ...body }),
}));

describe('POST /api/chatbot/ask quoted replies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.from.mockImplementation((table: string) => builder(table));
    mocks.answer.mockResolvedValue({ answer: 'Yes, it opens at 9am.', kbMatched: true, usedKb: [], language: 'en' });
    mocks.quoted = { role: 'bot', body: 'Durian Stall A is the best rated.' };
  });

  it('gives the agent the quoted message, looked up only in this chat, and returns the new message id', async () => {
    const response = await ask({ replyToMessageId: QUOTED });
    expect(response.status).toBe(200);
    expect(mocks.eq).toHaveBeenCalledWith('chatbot_messages', 'id', QUOTED);
    expect(mocks.eq).toHaveBeenCalledWith('chatbot_messages', 'session_id', 'session-1');
    expect(mocks.answer).toHaveBeenCalledWith('Is this one open on Sunday?', true, expect.objectContaining({
      quote: { role: 'bot', text: 'Durian Stall A is the best rated.' },
    }));
    expect((await response.json()).data.userMessageId).toBe('new-message');
  });

  it('answers without a quote when the id is not in this chat', async () => {
    mocks.quoted = null;
    await ask({ replyToMessageId: QUOTED });
    expect(mocks.answer).toHaveBeenCalledWith('Is this one open on Sunday?', true, expect.objectContaining({ quote: null }));
  });

  it('rejects a reply id that is not a message id', async () => {
    expect((await ask({ replyToMessageId: 'not-an-id' })).status).toBe(422);
    expect(mocks.answer).not.toHaveBeenCalled();
  });
});
