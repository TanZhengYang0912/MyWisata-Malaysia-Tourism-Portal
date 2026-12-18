import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { log } from '@/lib/log';
import { getRequestId } from '@/lib/request-id';

const BATCH_SIZE = 1000;
const GUEST_CART_RETENTION_DAYS = 30;
const GUEST_CART_BATCH_LIMIT = 100;
const TRIP_CHECKOUT_CART_ADD_RETENTION_DAYS = 90;
const TRIP_CHECKOUT_CART_ADD_BATCH_LIMIT = 100;

async function purgeGuestRateLimits(request: Request) {
  const requestId = getRequestId(request);
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'unauthorized', requestId }, { status: 401 });
  }

  try {
    const service = createServiceClient();
    const { data, error } = await service.rpc('purge_expired_guest_rate_limits', { p_batch_size: BATCH_SIZE });
    if (error || typeof data !== 'number' || !Number.isInteger(data) || data < 0 || data > BATCH_SIZE) {
      log('error', '[cron/purge-guest-rate-limits] purge failed', { requestId });
      return NextResponse.json({ error: 'purge_unavailable', requestId }, { status: 500 });
    }

    const { data: guestCartPurge, error: guestCartError } = await service.rpc('purge_expired_guest_carts', {
      p_retention_days: GUEST_CART_RETENTION_DAYS,
    });
    if (
      guestCartError
      || !guestCartPurge
      || typeof guestCartPurge !== 'object'
      || typeof (guestCartPurge as { deleted_subjects?: unknown }).deleted_subjects !== 'number'
    ) {
      log('error', '[cron/purge-guest-rate-limits] guest cart purge failed', { requestId });
      return NextResponse.json({ error: 'purge_unavailable', requestId }, { status: 500 });
    }

    const counts = guestCartPurge as {
      deleted_subjects: number;
      deleted_carts?: number;
      deleted_items?: number;
    };

    const { data: tripCheckoutCartAddPurge, error: tripCheckoutCartAddError } = await service.rpc(
      'purge_expired_trip_checkout_cart_adds',
      { p_batch_size: TRIP_CHECKOUT_CART_ADD_BATCH_LIMIT },
    );
    if (
      tripCheckoutCartAddError
      || typeof tripCheckoutCartAddPurge !== 'number'
      || !Number.isInteger(tripCheckoutCartAddPurge)
      || tripCheckoutCartAddPurge < 0
      || tripCheckoutCartAddPurge > TRIP_CHECKOUT_CART_ADD_BATCH_LIMIT
    ) {
      log('error', '[cron/purge-guest-rate-limits] trip cart receipt purge failed', { requestId });
      return NextResponse.json({ error: 'purge_unavailable', requestId }, { status: 500 });
    }

    return NextResponse.json({
      deleted: data,
      batchLimit: BATCH_SIZE,
      limitReached: data === BATCH_SIZE,
      guestCarts: {
        retentionDays: GUEST_CART_RETENTION_DAYS,
        batchLimit: GUEST_CART_BATCH_LIMIT,
        deletedSubjects: counts.deleted_subjects,
        deletedCarts: counts.deleted_carts ?? 0,
        deletedItems: counts.deleted_items ?? 0,
      },
      tripCheckoutCartAdds: {
        retentionDays: TRIP_CHECKOUT_CART_ADD_RETENTION_DAYS,
        batchLimit: TRIP_CHECKOUT_CART_ADD_BATCH_LIMIT,
        deleted: tripCheckoutCartAddPurge,
      },
      requestId,
    });
  } catch {
    log('error', '[cron/purge-guest-rate-limits] purge failed', { requestId });
    return NextResponse.json({ error: 'purge_unavailable', requestId }, { status: 500 });
  }
}

export const dynamic = 'force-dynamic';
export const GET = purgeGuestRateLimits;
export const POST = purgeGuestRateLimits;
