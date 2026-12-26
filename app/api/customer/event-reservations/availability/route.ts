import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

/** GET ?registrationId=&date=YYYY-MM-DD — pickup times and stock left for one stall on one day. Public. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const registrationId = url.searchParams.get('registrationId') ?? '';
  const date = url.searchParams.get('date') ?? '';
  if (!databaseUuidSchema.safeParse(registrationId).success || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return apiFail('VALIDATION_FAILED', 'A stall and a date are required', 422);
  }

  // Use the cookie-free service client so CDN caches never strip or leak Set-Cookie headers.
  const db = createServiceClient();
  const { data, error } = await db.rpc('get_event_pickup_availability', { p_registration_id: registrationId, p_pickup_date: date });
  if (error) {
    if (error.message.includes('not_found')) return apiFail('NOT_FOUND', 'This stall is not taking reservations', 404);
    return apiFail('DB_ERROR', 'Availability could not be loaded', 500);
  }
  type Item = { id: string; remaining?: number };
  let items = Array.isArray((data as { items?: Item[] } | null)?.items) ? (data as { items: Item[] }).items : [];
  if (items.length > 0) {
    // Checkout refuses an item closed for the day, so it must not look available here.
    const { data: closed, error: closedError } = await db.from('event_listing_closed_dates')
      .select('listing_id').eq('pickup_date', date).in('listing_id', items.map((item) => item.id));
    if (closedError) return apiFail('DB_ERROR', 'Availability could not be loaded', 500);
    const closedIds = new Set((closed ?? []).map((row: { listing_id: string }) => row.listing_id));
    items = items.map((item) => (closedIds.has(item.id) ? { ...item, remaining: 0 } : item));
  }
  const response = apiOk({ ...(data as object), items });
  const allSoldOut = items.length > 0 && items.every((item) => Number(item.remaining ?? 0) <= 0);
  response.headers.set(
    'Cache-Control',
    allSoldOut
      ? 'public, max-age=0, s-maxage=3, stale-while-revalidate=5'
      : 'public, max-age=0, s-maxage=2, stale-while-revalidate=3',
  );
  return response;
}
