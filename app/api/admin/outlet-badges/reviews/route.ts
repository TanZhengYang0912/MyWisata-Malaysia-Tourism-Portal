import { z } from 'zod';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';
import { scheduleEmailDelivery } from '@/lib/email/events';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { outletBadgeReviewSchema } from '@/lib/validation/outlet-badge-schemas';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { notifyOwnerOfBadgeDecision, type BadgeReviewReceipt } from '@/lib/vendor-notifications/badge-review';

const PAGE_SIZE = 10;
const querySchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1) });

export async function GET(request: Request) {
  const auth = await requireStaffPermission('admin.catalogue.review');
  if (auth.response) return auth.response;
  if (!auth.user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return apiFail('VALIDATION_FAILED', 'Invalid page', 422, parsed.error.flatten());
  const { data, error } = await createServiceClient().rpc('list_outlet_badge_queue', { p_page: parsed.data.page, p_page_size: PAGE_SIZE });
  if (error) {
    console.error('[outlet-badge-review] queue failed', error.message);
    return apiFail('DB_ERROR', 'Unable to load the badge requests', 500);
  }
  const queue = data as { items: unknown[]; total: number };
  return apiOk({ items: queue.items, total: queue.total, totalPages: Math.ceil(queue.total / PAGE_SIZE), pageSize: PAGE_SIZE });
}

export async function POST(request: Request) {
  const auth = await requireStaffPermission('admin.catalogue.review');
  if (auth.response) return auth.response;
  if (!auth.user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  const parsed = await parseBody(request, outletBadgeReviewSchema);
  if (!parsed.ok) return parsed.response;
  const { outletId, action, note, reasonCategory, expectedVersion } = parsed.data;

  const { data, error } = await auth.db.rpc('review_outlet_badges', {
    p_outlet_id: outletId,
    p_expected_version: expectedVersion,
    p_action: action,
    p_note: note || null,
    p_reason_category: action === 'reject' ? reasonCategory ?? null : null,
  });
  if (error) {
    const message = error.message ?? '';
    if (message.includes('outlet_badges_not_found')) return apiFail('NOT_FOUND', 'Outlet not found', 404);
    if (message.includes('self_dealing')) return apiFail('SELF_DEALING', 'You cannot review badges for a vendor you own or manage.', 403);
    if (message.includes('permission_required')) return apiFail('FORBIDDEN', 'Catalogue review permission required', 403);
    if (message.includes('outlet_badges_changed') || message.includes('outlet_badges_not_pending')) {
      return apiFail('REVIEW_CONFLICT', 'This request changed or was already decided. The list has the current version.', 409);
    }
    console.error('[outlet-badge-review] decision failed', { outletId, error: message });
    return apiFail('DB_ERROR', 'Unable to save the decision', 500);
  }

  const receipt = data as BadgeReviewReceipt;
  revalidatePublicCatalogue({ activities: true, outlets: true, vendors: true });
  try {
    await notifyOwnerOfBadgeDecision(createServiceClient(), receipt, note || null, reasonCategory ?? null);
    scheduleEmailDelivery();
  } catch (notificationError) {
    console.error('[outlet-badge-review] owner notification failed', { outletId, notificationError });
  }
  return apiOk({ outletId, status: receipt.status });
}
