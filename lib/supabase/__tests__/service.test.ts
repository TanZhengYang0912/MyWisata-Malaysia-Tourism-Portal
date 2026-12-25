import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServiceClient, isUnsafeRequestUrl } from '../service';

const PREFIX = 'https://x.invalid/storage/v1/object/sign/sample-files/T/';

describe('isUnsafeRequestUrl', () => {
  it.each([
    '../../k/a', '%2e%2e/%2e%2e/x', '..\\..\\x', '.%2e/x', '..%2f..%2fx', '\t../x', '.\t./x',
    '%252e%252e/x', '..', '100%/%2e%2e/x', '.. ',
  ])('refuses %j', (name) => {
    expect(isUnsafeRequestUrl(PREFIX + name)).toBe(true);
  });

  it.each([
    'a.pdf', 'a..b.pdf', 'my file.pdf', '文件 1.png', '50%.png', 'a+b.jpg', '...x/a.png',
  ])('allows %j', (name) => {
    expect(isUnsafeRequestUrl(PREFIX + name)).toBe(false);
  });

  it('looks at the path only, not at filter values', () => {
    expect(isUnsafeRequestUrl('https://x.invalid/rest/v1/places?name=eq.../x')).toBe(false);
  });
});

describe('createServiceClient', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://x.invalid');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-key');
    fetchMock.mockReset().mockImplementation(async () => Response.json({ signedURL: '/object/sign/b/T/a.pdf?token=t' }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('answers with an error and sends nothing for an unsafe path', async () => {
    const { data, error } = await createServiceClient().storage.from('b').createSignedUrl('T/../../x', 60);
    expect(data).toBeNull();
    expect(error).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends an ordinary path once', async () => {
    const { data, error } = await createServiceClient().storage.from('b').createSignedUrl('T/a.pdf', 60);
    expect(error).toBeNull();
    expect(data?.signedUrl).toContain('/object/sign/b/T/a.pdf');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('still aborts with the signal it was given', async () => {
    const controller = new AbortController();
    await createServiceClient({ signal: controller.signal }).storage.from('b').createSignedUrl('T/a.pdf', 60);
    const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    controller.abort();
    expect(signal.aborted).toBe(true);
  });
});
