import { beforeEach, describe, expect, it, vi } from 'vitest';

// Covers who may use the assistant, whose session it writes to, and the
// conduct flagging described in CLAUDE-ADMIN-CONDUCT.md.

const requireStaffPermission = vi.fn();
const requireAccessControlSuperAdmin = vi.fn();
const createServiceClient = vi.fn();
const answerAdminQuestion = vi.fn();
const logModerationFlag = vi.fn();
const logAdminConductFlagIfNeeded = vi.fn();

vi.mock('@/lib/supabase/service', () => ({ createServiceClient }));
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission }));
vi.mock('@/lib/entitlements/admin-guard', () => ({ requireAccessControlSuperAdmin }));
vi.mock('@/lib/admin-ai/orchestrate', () => ({ answerAdminQuestion }));
vi.mock('@/lib/moderation/flags', () => ({ logModerationFlag }));
vi.mock('@/lib/moderation/admin-conduct', () => ({ logAdminConductFlagIfNeeded }));

const { POST } = await import('../route');

const SESSION_KEY = '99999999-9999-4999-8999-999999999999';

function request(question: string, sessionKey?: string) {
  return new Request('http://localhost/api/admin-ai/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question, sessionKey }),
  });
}

function mockClient() {
  createServiceClient.mockReturnValue({
    from: (table: string) => {
      if (table === 'chatbot_sessions') {
        return {
          insert: () => ({
            select: () => ({
              single: () => Promise.resolve({ data: { id: 'session-1', session_key: 'sess-key-1' }, error: null }),
            }),
          }),
        };
      }
      if (table === 'moderation_custom_words') {
        return { select: () => ({ eq: () => Promise.resolve({ data: [] }) }) };
      }
      return {
        insert: (payload: { role: string }) => {
          if (payload.role === 'bot') return Promise.resolve({ error: null });
          return { select: () => ({ single: () => Promise.resolve({ data: { id: 'msg-1' }, error: null }) }) };
        },
      };
    },
  });
}

describe('POST /api/admin-ai/ask — admin conduct flagging', () => {
  beforeEach(() => {
    requireAccessControlSuperAdmin.mockReset();
    createServiceClient.mockReset();
    answerAdminQuestion.mockReset().mockResolvedValue({ answer: 'Here you go.', queryUsed: null });
    logModerationFlag.mockReset().mockResolvedValue(undefined);
    logAdminConductFlagIfNeeded.mockReset().mockResolvedValue(undefined);
    // The staff permission alone must not be enough.
    requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    requireAccessControlSuperAdmin.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    mockClient();
  });

  it('flags admin profanity typed into the assistant, with no target user', async () => {
    const response = await POST(request('why is this fucking metric broken'));

    expect(response.status).toBe(200);
    expect(logAdminConductFlagIfNeeded).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      flaggedAdminId: 'admin-1',
      targetUserId: null,
      source: 'admin_ai',
      sourceRefId: 'sess-key-1',
      cleaned: expect.objectContaining({ hadProfanity: true }),
    }));
  });

  it('calls the flagger with a clean cleaned() result for an ordinary question', async () => {
    // The route always calls logAdminConductFlagIfNeeded — the no-op-when-
    // clean decision lives inside that function (see
    // lib/moderation/__tests__/admin-conduct.test.ts), not at the call
    // site. This just confirms the route hands it accurate content.
    const response = await POST(request('how many withdrawals are pending this week'));

    expect(response.status).toBe(200);
    expect(logAdminConductFlagIfNeeded).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      cleaned: expect.objectContaining({ hadProfanity: false, hadSlur: false }),
    }));
  });

  it('still flags when the question was typed but the assistant call itself fails', async () => {
    answerAdminQuestion.mockRejectedValue(new Error('gemini down'));

    const response = await POST(request('why is this fucking metric broken'));

    expect(response.status).toBe(503);
    expect(logAdminConductFlagIfNeeded).toHaveBeenCalled();
  });
});

describe('POST /api/admin-ai/ask access', () => {
  const insert = vi.fn();

  function mockSession(userId: string | null) {
    createServiceClient.mockReturnValue({
      from: (table: string) => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: () => Promise.resolve({ data: [], error: null }),
          maybeSingle: () => Promise.resolve({ data: { id: 'session-1', session_key: SESSION_KEY, user_id: userId }, error: null }),
          single: () => Promise.resolve({ data: { id: 'msg-1' }, error: null }),
          insert: (payload: unknown) => {
            insert(table, payload);
            return Object.assign(Promise.resolve({ error: null }), chain);
          },
        };
        if (table === 'moderation_custom_words') {
          return { select: () => ({ eq: () => Promise.resolve({ data: [] }) }) };
        }
        return chain;
      },
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    requireAccessControlSuperAdmin.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    answerAdminQuestion.mockResolvedValue({ answer: 'Here you go.', queryUsed: null });
  });

  it('refuses a permission holder who is not a super admin', async () => {
    requireAccessControlSuperAdmin.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: new Response(null, { status: 403 }) });

    expect((await POST(request('how many orders today'))).status).toBe(403);
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(answerAdminQuestion).not.toHaveBeenCalled();
  });

  it.each(['admin-2', null])('answers 404 and writes nothing for a session owned by %s', async (owner) => {
    mockSession(owner);

    const response = await POST(request('how many orders today', SESSION_KEY));

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
    expect(insert).not.toHaveBeenCalled();
    expect(answerAdminQuestion).not.toHaveBeenCalled();
  });

  it('continues the super admin\'s own session', async () => {
    mockSession('admin-1');

    const response = await POST(request('how many orders today', SESSION_KEY));

    expect(response.status).toBe(200);
    expect(insert).toHaveBeenCalledWith('chatbot_messages', expect.objectContaining({ session_id: 'session-1', role: 'user' }));
  });
});
