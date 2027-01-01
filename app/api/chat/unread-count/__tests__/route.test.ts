import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), shop: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => ({ rpc: mocks.rpc })) }));
vi.mock('@/lib/auth/claims-user', () => ({ getClaimsUserId: vi.fn(async () => 'manager-1') }));
vi.mock('@/lib/vendor/workspace', () => ({ getRequestShop: mocks.shop }));

import { GET } from '../route';

const outlet = '11111111-1111-4111-8111-111111111111';
const ask = (query = '') => GET(new Request(`http://localhost/api/chat/unread-count${query}`));

describe('GET /api/chat/unread-count', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.rpc.mockResolvedValue({ data: 3, error: null }); });

  it('counts only the outlet the portal page names', async () => {
    mocks.shop.mockResolvedValue(`outlet:${outlet}`);
    expect(await (await ask('?scope=vendor')).json()).toMatchObject({ data: { count: 3 } });
    expect(mocks.rpc).toHaveBeenCalledWith('get_chat_unread_count', { p_outlet_ids: [outlet] });
  });

  it.each([null, 'owner:22222222-2222-4222-8222-222222222222', 'outlet:not-an-id'])('counts every readable thread for %s', async (shop) => {
    mocks.shop.mockResolvedValue(shop);
    await ask('?scope=vendor');
    expect(mocks.rpc).toHaveBeenCalledWith('get_chat_unread_count', {});
  });

  it('ignores the shop outside the portal', async () => {
    mocks.shop.mockResolvedValue(`outlet:${outlet}`);
    await ask();
    expect(mocks.rpc).toHaveBeenCalledWith('get_chat_unread_count', {});
  });
});
