import { describe, expect, it, vi } from 'vitest';
import { loadBadgeLabels } from '@/lib/outlet-badge-labels';
import { badgeLabel, outletBadgeChoice, sameBadges } from '@/lib/outlet-badges';

const db = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => db }));

const badge = (slug: string, isActive = true) => ({ slug, label_en: `${slug} en`, label_ms: `${slug} ms`, label_zh: `${slug} zh`, is_active: isActive });
const link = (status: string, slug: string, extra = {}) => ({ status, reason_category: null, decision_note: null, badges: badge(slug), ...extra });

describe('outlet badge choice', () => {
  it('separates what the owner chose from what still waits', () => {
    expect(outletBadgeChoice([link('approved', 'a'), link('removing', 'b'), link('pending', 'c')])).toEqual({ chosen: ['a', 'c'], pending: ['c'], rejected: null });
  });

  it('keeps the reason of a rejected choice and ignores switched-off badges', () => {
    const choice = outletBadgeChoice([
      link('approved', 'a', { badges: badge('a', false) }),
      link('rejected', 'b', { reason_category: 'image_problem', decision_note: 'The photos are too dark' }),
    ]);
    expect(choice.chosen).toEqual([]);
    expect(choice.rejected).toMatchObject({ badges: [{ slug: 'b' }], reasonCategory: 'image_problem', note: 'The photos are too dark' });
  });

  it('reads a missing choice as none and compares without order', () => {
    expect(outletBadgeChoice(undefined)).toEqual({ chosen: [], pending: [], rejected: null });
    expect(sameBadges(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameBadges(['a'], ['a', 'b'])).toBe(false);
  });
});

describe('badge names', () => {
  it('follows the page language', () => {
    expect(['en', 'ms', 'zh-CN', undefined].map((locale) => badgeLabel(badge('x'), locale))).toEqual(['x en', 'x ms', 'x zh', 'x en']);
  });

  it('reads each name once, skips the read without badges and survives a failed read', async () => {
    const inFilter = vi.fn(async () => ({ data: [badge('x')], error: null as null | { message: string } }));
    db.from.mockReturnValue({ select: () => ({ in: inFilter }) });
    expect(await loadBadgeLabels([], 'en')).toEqual({});
    expect(db.from).not.toHaveBeenCalled();
    expect(await loadBadgeLabels(['x', 'x'], 'ms')).toEqual({ x: 'x ms' });
    expect(inFilter).toHaveBeenCalledWith('slug', ['x']);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    inFilter.mockResolvedValueOnce({ data: [], error: { message: 'down' } });
    expect(await loadBadgeLabels(['x'], 'en')).toEqual({});
  });
});
