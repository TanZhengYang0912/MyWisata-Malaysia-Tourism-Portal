import { describe, expect, it, vi } from 'vitest';
import { autoDisableLink, reactivateLink } from '../fraud';

describe('affiliate link state transitions', () => {
  it('calls set_affiliate_link_active_state and throws if audit/state RPC fails', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { changed: true }, error: null });
    const service = { rpc } as never;

    await autoDisableLink(service, 'link-1', 'fraud confirmed', 'admin-1', 'fraud');
    expect(rpc).toHaveBeenCalledWith('set_affiliate_link_active_state', {
      p_link_id: 'link-1',
      p_active: false,
      p_actor_id: 'admin-1',
      p_note: 'fraud confirmed',
      p_reason: 'fraud',
    });

    await reactivateLink(service, 'link-1', 'admin-1');
    expect(rpc).toHaveBeenCalledWith('set_affiliate_link_active_state', {
      p_link_id: 'link-1',
      p_active: true,
      p_actor_id: 'admin-1',
      p_note: 'admin re-enabled link link-1',
    });

    const failing = {
      rpc: vi.fn().mockResolvedValue({ data: null, error: { message: 'audit failed' } }),
    } as never;
    await expect(autoDisableLink(failing, 'link-1', 'fraud', 'admin-1', 'fraud')).rejects.toThrow('audit failed');
    await expect(reactivateLink(failing, 'link-1', 'admin-1')).rejects.toThrow('audit failed');
  });
});
