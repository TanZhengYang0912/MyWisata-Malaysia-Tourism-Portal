import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { apiFail, apiOk, databaseUuidSchema, eventPromotionReviewSchema, parseBody } from '@/lib/validation/schemas';
import { createServiceClient } from '@/lib/supabase/service';
import { getEventPromotion, reviewEventPromotion, setEventPromotionVisibility } from '@/lib/admin/event-promotions';
import { notifyEventPromotionReview, notifyEventPromotionVisibility } from '@/lib/vendor-notifications/event-promotion';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';

interface Props { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Props) {
  const { id } = await params;
  const { user, response } = await requireStaffPermission('admin.event_promotion.review');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  if (!databaseUuidSchema.safeParse(id).success) {
    return apiFail('VALIDATION_FAILED', 'Event promotion ID is invalid', 422);
  }

  try {
    const promotion = await getEventPromotion(createServiceClient(), id);
    if (!promotion) return apiFail('NOT_FOUND', 'Event promotion not found', 404);
    return apiOk({ promotion });
  } catch (error) {
    console.error('[event-promotions] get failed:', error);
    return apiFail('DB_ERROR', 'Unable to load event promotion', 500);
  }
}

export async function PATCH(request: Request, { params }: Props) {
  const { id } = await params;
  const { db, user, response } = await requireStaffPermission('admin.event_promotion.review');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  if (!databaseUuidSchema.safeParse(id).success) {
    return apiFail('VALIDATION_FAILED', 'Event promotion ID is invalid', 422);
  }

  const parsed = await parseBody(request, eventPromotionReviewSchema);
  if (!parsed.ok) return parsed.response;

  if (parsed.data.action === 'pause' || parsed.data.action === 'resume') {
    const result = await setEventPromotionVisibility(db, id, parsed.data.action);
    if (!result.ok) {
      if (result.code === 'not_found') return apiFail('NOT_FOUND', 'Event promotion not found', 404);
      if (result.code === 'not_paid') return apiFail('INVALID_STATE', 'Only a paid promotion can be paused', 409);
      if (result.code === 'not_paused') return apiFail('INVALID_STATE', 'Only a paused promotion can be resumed', 409);
      if (result.code === 'promotion_ended') return apiFail('INVALID_STATE', 'This promotion\'s date range has already ended', 409);
      if (result.code === 'capacity_exceeded') return apiFail('CAPACITY_EXCEEDED', 'That day is already at the maximum number of concurrent promotions', 409);
      if (result.code === 'admin_required') return apiFail('FORBIDDEN', 'Admin role required', 403);
      if (result.code === 'self_dealing') return apiFail('SELF_DEALING', 'You cannot review or change items from a vendor you own or manage.', 403);
      return apiFail('DB_ERROR', 'Failed to update this promotion\'s visibility', 500);
    }
    await notifyEventPromotionVisibility(createServiceClient(), id, parsed.data.action);
    revalidatePublicCatalogue({ promotions: true, activities: true });
    return apiOk({ ok: true });
  }

  const result = await reviewEventPromotion(db, id, parsed.data.action, parsed.data.note);
  if (!result.ok) {
    if (result.code === 'not_found') return apiFail('NOT_FOUND', 'Event promotion not found', 404);
    if (result.code === 'not_pending') return apiFail('INVALID_STATE', 'Only a pending submission can be reviewed', 409);
    if (result.code === 'admin_required') return apiFail('FORBIDDEN', 'Admin role required', 403);
    if (result.code === 'self_dealing') return apiFail('SELF_DEALING', 'You cannot review or change items from a vendor you own or manage.', 403);
    if (result.code === 'dates_passed') return apiFail('INVALID_STATE', 'The start date has passed. Request changes, so the vendor can choose new dates.', 409);
    if (result.code === 'capacity_exceeded') return apiFail('CAPACITY_EXCEEDED', 'One of these days is already at the maximum number of promotions. Request changes, so the vendor can choose other dates.', 409);
    if (result.code === 'note_required') return apiFail('VALIDATION_FAILED', 'A note is required for this action', 422);
    return apiFail('DB_ERROR', 'Failed to record the review decision', 500);
  }
  await notifyEventPromotionReview(createServiceClient(), id);
  revalidatePublicCatalogue({ promotions: true, activities: true });
  return apiOk({ ok: true });
}
