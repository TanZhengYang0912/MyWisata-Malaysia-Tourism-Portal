import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logFraudFlag, runFraudSweep } from '@/lib/affiliate/fraud';

vi.mock('@/lib/affiliate/settings', () => ({
  getFraudThresholds: async () => ({ clickVelocityMax: 20, clickVelocityWindowMinutes: 60, visitorClusteringMinClicks: 10, visitorClusteringRatio: 0.5, zeroConversionMinClicks: 50 }),
}));

describe('logFraudFlag', () => {
  it('records a self-purchase without touching the link', async () => {
    const tables: string[] = [];
    const insert = vi.fn(() => ({ select: () => ({ single: async () => ({ data: { id: 'flag-1' }, error: null }) }) }));
    const service = { from: vi.fn((table: string) => { tables.push(table); return { insert }; }) } as unknown as SupabaseClient;

    for (let i = 0; i < 5; i++) {
      await logFraudFlag(service, { linkId: 'link-1', userId: 'u1', orderId: `o${i}`, flagType: 'self_referral', severity: 'low', detail: {} });
    }

    expect(tables.every((table) => table === 'affiliate_fraud_flags')).toBe(true);
    expect(insert).toHaveBeenCalledTimes(5);
  });
});

describe('runFraudSweep and links of people who may earn again', () => {
  function sweep(link: Record<string, unknown>) {
    const rpc = vi.fn(async (name: string) => {
      if (name === 'claim_affiliate_job') return { data: { outcome: 'claimed', token: 't', cutoff: '2026-12-28T00:00:00Z' }, error: null };
      if (name === 'get_affiliate_fraud_sweep_batch') {
        return { data: [{ id: 'link-1', user_id: 'u1', created_at: '2026-01-01', total_clicks: 0, recent_clicks: 0, top_visitor_count: 0, has_referral: false, ...link }], error: null };
      }
      return { data: name === 'advance_affiliate_job' ? true : null, error: null };
    });
    return { rpc, run: () => runFraudSweep({ rpc } as unknown as SupabaseClient) };
  }
  const stateCalls = (rpc: ReturnType<typeof sweep>['rpc']) => rpc.mock.calls.filter(([name]) => name === 'set_affiliate_link_active_state');

  it('switches a link back on when its owner is no longer a shop or a manager', async () => {
    const { rpc, run } = sweep({ is_active: false, disabled_reason: 'vendor_ineligible', ineligible_role: null });
    await run();
    expect(stateCalls(rpc)).toEqual([['set_affiliate_link_active_state', expect.objectContaining({ p_link_id: 'link-1', p_active: true, p_actor_id: null, p_reason: 'vendor_ineligible' })]]);
  });

  it.each([
    ['fraud', { disabled_reason: 'fraud', ineligible_role: null }],
    ['an admin', { disabled_reason: 'admin', ineligible_role: null }],
    ['an unknown cause', { disabled_reason: null, ineligible_role: null }],
    ['a role they still have', { disabled_reason: 'vendor_ineligible', ineligible_role: 'vendor_owner' }],
  ])('leaves a link off that was switched off for %s', async (_label, link) => {
    const { rpc, run } = sweep({ is_active: false, ...link });
    await run();
    expect(stateCalls(rpc)).toEqual([]);
  });

  it('records why it switches off the link of a shop owner', async () => {
    const { rpc, run } = sweep({ is_active: true, disabled_reason: null, ineligible_role: 'vendor_owner' });
    await run();
    expect(stateCalls(rpc)).toEqual([['set_affiliate_link_active_state', expect.objectContaining({ p_active: false, p_reason: 'vendor_ineligible' })]]);
  });
});
