import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ review: vi.fn(), service: vi.fn(), translate: vi.fn(), revalidateTag: vi.fn(), notify: vi.fn() }));
vi.mock('next/cache', () => ({ revalidateTag: mocks.revalidateTag }));
vi.mock('@/lib/email/events', () => ({ scheduleEmailDelivery: vi.fn() }));
vi.mock('@/lib/content-translations/worker', () => ({ scheduleProductTranslation: mocks.translate }));
vi.mock('@/lib/vendor-notifications/review-outcome', () => ({ notifyOutletManagersOfReview: mocks.notify }));
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: vi.fn(async () => ({ user: { id: 'admin-1' }, db: { rpc: mocks.review } })) }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ rpc: mocks.service }) }));

import { GET, POST } from '../route';

const updateId = 'c7712d04-8c53-4f1d-ab57-f1da28c29f2a';
const productId = '22222222-2222-4222-8222-222222222222';
const version = '2026-12-20T07:00:00.123456+00:00';
const review = (body: Record<string, unknown>) => POST(new Request('http://localhost', {
  method: 'POST', body: JSON.stringify({ entityType: 'product_version', entityId: updateId, expectedVersion: version, ...body }),
}));
const receipt = (status: string) => ({ data: { reviewId: 'r1', entityId: updateId, entityType: 'product_version', status, vendorId: 'v1', productId }, error: null });

describe('admin review of a listing update', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.service.mockResolvedValue({ data: { items: [] }, error: null });
  });

  it('refreshes and translates the listing behind an approved update', async () => {
    mocks.review.mockResolvedValue(receipt('approved'));
    expect((await review({ action: 'approve' })).status).toBe(200);
    expect(mocks.review).toHaveBeenCalledWith('review_catalogue_item', expect.objectContaining({ p_entity_type: 'product_version', p_entity_id: updateId, p_expected_updated_at: version }));
    expect(mocks.translate).toHaveBeenCalledWith(productId);
    expect(mocks.revalidateTag.mock.calls.map(([tag]) => tag)).toEqual(['activities', 'promotions']);
    expect(mocks.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ productId }));
  });

  it('translates nothing after a rejection, which needs a reason', async () => {
    mocks.review.mockResolvedValue(receipt('rejected'));
    expect((await review({ action: 'reject' })).status).toBe(422);
    expect(mocks.review).not.toHaveBeenCalled();
    expect((await review({ action: 'reject', note: 'The photo shows another place', reasonCategory: 'image_problem' })).status).toBe(200);
    expect(mocks.translate).not.toHaveBeenCalled();
  });

  it.each([['catalogue_item_changed', 409], ['catalogue_item_not_pending', 409], ['proposed_category_missing', 422], ['self_dealing', 403]])('answers %s with %d', async (message, status) => {
    mocks.review.mockResolvedValue({ data: null, error: { message } });
    expect((await review({ action: 'approve' })).status).toBe(status);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it('filters the queue by listing updates', async () => {
    expect((await GET(new Request('http://localhost?entityType=product_version'))).status).toBe(200);
    expect(mocks.service).toHaveBeenCalledWith('list_catalogue_review_queue', { p_page: 1, p_page_size: 10, p_entity_type: 'product_version' });
  });
});
