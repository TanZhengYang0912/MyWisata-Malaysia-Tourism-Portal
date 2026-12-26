import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { getMalaysiaDateInputValue } from '@/lib/datetime/date-input';

interface Props { params: Promise<{ vendorId: string }> }

type OrderUser = { full_name?: string | null; avatar_url?: string | null };
type OrderEmbed = {
  display_id: string;
  status: string;
  users?: OrderUser | OrderUser[] | null;
};

type Row = {
  id: string;
  order_id: string;
  event_location_id: string;
  promotion_campaign_locations: { id: string; name: string } | { id: string; name: string }[] | null;
  pickup_date: string;
  variant_name: string | null;
  product_name: string;
  quantity: number;
  line_total: number;
  fulfil_status: string;
  orders: OrderEmbed | OrderEmbed[] | null;
};

/**
 * GET ?date=YYYY-MM-DD&campaignId=<uuid> — paid event reservations to hand over;
 * without a date, everything from today on; with campaignId, only that event's locations.
 */
export async function GET(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { allowEventVendor: true, allowSuspended: true });
  if (!access.ok) return access.response;

  const searchParams = new URL(request.url).searchParams;
  const date = searchParams.get('date');
  if (date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return apiFail('VALIDATION_FAILED', 'Date must be YYYY-MM-DD', 422);
  const campaignId = searchParams.get('campaignId');
  if (campaignId !== null && !databaseUuidSchema.safeParse(campaignId).success) return apiFail('VALIDATION_FAILED', 'Invalid event', 422);

  let query = access.access.serviceDb
    .from('order_items')
    // The location embed is inner only when filtering by event, so the unfiltered list keeps every row.
    .select(`id,order_id,event_location_id,promotion_campaign_locations${campaignId ? '!inner' : ''}(id,name,campaign_id),pickup_date,variant_name,product_name,quantity,line_total,fulfil_status,orders!inner(display_id,status,users(full_name,avatar_url))`)
    .eq('vendor_id', vendorId)
    .not('event_location_id', 'is', null)
    .in('orders.status', ['paid', 'completed'])
    // A cancelled line stays on a paid order until its refund is done; it is not waiting for anyone.
    .in('fulfil_status', ['pending', 'ready', 'fulfilled'])
    .order('pickup_date', { ascending: true })
    .order('slot_starts_at', { ascending: true })
    .limit(500);
  query = date ? query.eq('pickup_date', date) : query.gte('pickup_date', getMalaysiaDateInputValue());
  if (campaignId) query = query.eq('promotion_campaign_locations.campaign_id', campaignId);

  const { data, error } = await query;
  if (error) return apiFail('DB_ERROR', 'Reservations could not be loaded', 500);

  return apiOk({
    items: ((data ?? []) as Row[]).map((row) => {
      const order = Array.isArray(row.orders) ? row.orders[0] : row.orders;
      const customer = Array.isArray(order?.users) ? order?.users[0] : order?.users;
      const location = Array.isArray(row.promotion_campaign_locations) ? row.promotion_campaign_locations[0] : row.promotion_campaign_locations;
      return {
        id: row.id,
        orderId: row.order_id,
        displayId: order?.display_id ?? row.order_id.slice(0, 8).toUpperCase(),
        customerName: customer?.full_name?.trim() || null,
        customerAvatarUrl: customer?.avatar_url?.trim() || null,
        locationId: row.event_location_id,
        locationName: location?.name ?? 'Event location',
        pickupDate: row.pickup_date,
        pickupLabel: row.variant_name,
        itemName: row.product_name,
        quantity: row.quantity,
        lineTotal: Number(row.line_total),
        status: row.fulfil_status,
      };
    }),
  });
}
