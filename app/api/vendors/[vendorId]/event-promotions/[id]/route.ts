import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { eventPromotionResubmitSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { hasDuplicateEventPromotion, resubmitEventPromotion } from '@/lib/vendor/event-promotions';
import { expireCheckoutFailure, expirePendingPromotionCheckout } from '@/lib/vendor/event-promotion-checkout';

interface Props { params: Promise<{ vendorId: string; id: string }> }

// Edit + resubmit — only valid while the entry is changes_requested. The RPC
// (called via the auth-bound client, not serviceDb — see event-promotions.ts)
// enforces that itself, so this route can't be used to edit anything else
// even if called directly.
export async function PATCH(request: Request, { params }: Props) {
  const { vendorId, id } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { requireApproved: true });
  if (!access.ok) return access.response;

  const parsed = await parseBody(request, eventPromotionResubmitSchema);
  if (!parsed.ok) return parsed.response;

  try {
    if (await hasDuplicateEventPromotion(access.access.serviceDb, vendorId, parsed.data, id)) {
      return apiFail('DUPLICATE_EVENT_PROMOTION', 'You already promote an event with this name for these dates', 409);
    }
  } catch (error) {
    console.error('[event-promotions] duplicate check failed:', error instanceof Error ? error.message : error);
    return apiFail('DB_ERROR', 'Failed to resubmit event promotion', 500);
  }

  // Resubmitting can change the dates and so the fee: close any open Checkout
  // first. A late payment on it is refunded by the webhook ("superseded").
  const expired = await expirePendingPromotionCheckout(access.access.serviceDb, vendorId, id);
  if (!expired.ok) {
    const failure = expireCheckoutFailure(expired.reason);
    return apiFail(failure.code, failure.message, failure.status);
  }

  const result = await resubmitEventPromotion(access.access.authDb, id, parsed.data);
  if (!result.ok) {
    if (result.code === 'not_found') return apiFail('NOT_FOUND', 'Event promotion not found', 404);
    if (result.code === 'not_editable') return apiFail('INVALID_STATE', 'Only an entry with requested changes can be resubmitted', 409);
    if (result.code === 'payment_in_progress') {
      const failure = expireCheckoutFailure('completed');
      return apiFail(failure.code, failure.message, failure.status);
    }
    if (result.code === 'forbidden') return apiFail('FORBIDDEN', 'You do not have access to this event promotion', 403);
    return apiFail('DB_ERROR', 'Failed to resubmit event promotion', 500);
  }
  return apiOk({ ok: true });
}
