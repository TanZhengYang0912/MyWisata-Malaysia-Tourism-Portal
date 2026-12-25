import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: null, error: null }) };
  return { createServiceClient: () => ({ from: () => chain }) };
});

import { handleAffiliateRedirect } from '../redirect';

const open = (userAgent: string) => handleAffiliateRedirect(
  new NextRequest('https://0.0.0.0:3000/r/ABC123?src=whatsapp', { headers: { 'user-agent': userAgent } }), 'ABC123',
);

describe('share link address', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('sends visitors to the public site, not the internal server address', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://shop.example');
    expect((await open('Mozilla/5.0')).headers.get('location')).toBe('https://shop.example/');
  });

  it('gives link previews the public address', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://shop.example');
    const html = await (await open('facebookexternalhit/1.1')).text();
    expect(html).toContain('content="https://shop.example/r/ABC123?src=whatsapp"');
    expect(html).not.toContain('0.0.0.0');
  });
});
