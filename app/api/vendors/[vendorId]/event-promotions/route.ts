import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { eventPromotionSubmitSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { getMyEventPromotions, hasDuplicateEventPromotion, isOwnEventPoster, submitEventPromotion } from '@/lib/vendor/event-promotions';

interface Props { params: Promise<{ vendorId: string }> }

export async function GET(_request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { allowSuspended: true });
  if (!access.ok) return access.response;

  const promotions = await getMyEventPromotions(access.access.serviceDb, vendorId);
  return apiOk({ promotions });
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { requireApproved: true });
  if (!access.ok) return access.response;

  const { data: vendor, error: vendorError } = await access.access.serviceDb
    .from('vendors')
    .select('status')
    .eq('id', vendorId)
    .maybeSingle();
  if (vendorError) {
    console.error('[event-promotions] vendor status lookup failed:', vendorError.message);
    return apiFail('DB_ERROR', 'Unable to verify merchant status', 500);
  }
  if (!vendor || vendor.status !== 'approved') {
    return apiFail('INVALID_STATE', 'Vendor is not approved', 403);
  }

  const parsed = await parseBody(request, eventPromotionSubmitSchema);
  if (!parsed.ok) return parsed.response;
  if (!isOwnEventPoster(access.access.serviceDb, vendorId, parsed.data.posterUrl)) {
    return apiFail('INVALID_POSTER', 'Upload the poster on this page', 422);
  }

  try {
    if (await hasDuplicateEventPromotion(access.access.serviceDb, vendorId, parsed.data)) {
      return apiFail('DUPLICATE_EVENT_PROMOTION', 'You already promote an event with this name for these dates', 409);
    }
    const promotion = await submitEventPromotion(access.access.serviceDb, vendorId, access.access.userId, parsed.data);
    return apiOk({ promotion }, { status: 201 });
  } catch (error) {
    console.error('[event-promotions] submit failed:', error instanceof Error ? error.message : error);
    return apiFail('DB_ERROR', 'Failed to submit event promotion', 500);
  }
}
