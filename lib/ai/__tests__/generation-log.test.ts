import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ after: vi.fn(), insert: vi.fn(), result: vi.fn(), from: vi.fn(), reserveAiQuota: vi.fn() }));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('@/lib/rate-limit/ai', () => ({ reserveAiQuota: mocks.reserveAiQuota }));

import { startAiGenerationLog } from '../generation-log';

const start = () => startAiGenerationLog({
  request: new Request('http://localhost/'),
  db: { from: mocks.from } as never,
  userId: 'user-1',
  vendorId: 'vendor-1',
  surface: 'listing',
});
const runAfter = () => mocks.after.mock.calls[0][0]();

describe('AI generation log', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.from.mockReturnValue({ insert: mocks.insert });
    mocks.insert.mockReturnValue({ abortSignal: mocks.result });
    mocks.result.mockResolvedValue({ error: null });
    mocks.reserveAiQuota.mockResolvedValue(true);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('records a finished draft before it is returned, without any text', async () => {
    const log = start();
    await log.finished({ available: true, model: 'gemini-x', draft: 'secret draft' } as never);
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.result).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(mocks.from).toHaveBeenCalledWith('ai_generation_logs');
    expect(mocks.insert).toHaveBeenCalledTimes(1);
    expect(mocks.insert).toHaveBeenCalledWith({
      id: log.id, user_id: 'user-1', vendor_id: 'vendor-1', surface: 'listing', model: 'gemini-x',
      status: 'generated', latency_ms: expect.any(Number), created_at: expect.any(String),
    });
  });

  it.each([
    ['sensitive_input', 'blocked'],
    ['rate_limited', 'failed'], // the provider's own limit, not the user's
    ['not_configured', 'failed'],
    ['unavailable', 'failed'],
  ] as const)('counts a %s result as %s', async (reason, status) => {
    await start().finished({ available: false, reason });
    expect(mocks.insert).not.toHaveBeenCalled();
    await runAfter();
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ status }));
  });

  it('limits how many over-limit requests one user can write', async () => {
    start().rateLimited();
    await runAfter();
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ status: 'rate_limited' }));

    mocks.insert.mockClear();
    mocks.reserveAiQuota.mockResolvedValue(false);
    await runAfter();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('never throws when the row cannot be written or scheduled', async () => {
    mocks.result.mockResolvedValueOnce({ error: { message: 'down' } }).mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('timeout'));
    start().failed();
    await expect(runAfter()).resolves.toBeUndefined();
    await expect(runAfter()).resolves.toBeUndefined();
    await expect(start().finished({ available: true, model: 'gemini-x' })).resolves.toBeUndefined();

    mocks.after.mockImplementation(() => { throw new Error('outside a request scope'); });
    expect(() => start().failed()).not.toThrow();
  });
});
