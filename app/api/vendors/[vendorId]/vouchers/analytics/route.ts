import { apiFail, apiOk } from '@/lib/validation/schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { aggregateVoucherAnalytics } from '@/lib/vendor/voucher-analytics';
import { parseMalaysiaDateFilterParam } from '@/lib/datetime/malaysia';

interface Props { params: Promise<{ vendorId: string }> }
type RedemptionRow = { voucher_id: string; user_id: string | null; discount: number | null; created_at: string; orders: { id?: string; total_amount: number | null } | null };
type VoucherRow = { id: string; code: string; name: string; max_uses: number | null; outlet_id: string | null; outlets: { name: string } | { name: string }[] | null };
type EventRow = { voucher_id: string; user_id: string | null; event_type: string };

export async function GET(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner']);
  if (!access.ok) return access.response;
  const url = new URL(request.url);
  const outletId = url.searchParams.get('outletId');
  const parsedFrom = parseMalaysiaDateFilterParam(url.searchParams.get('from'), 'start');
  const parsedTo = parseMalaysiaDateFilterParam(url.searchParams.get('to'), 'end');
  if (!parsedFrom.ok || !parsedTo.ok) {
    return apiFail('INVALID_DATE', 'Date filters must be valid YYYY-MM-DD dates or ISO timestamps.', 422);
  }
  if (outletId && !access.access.outletIds.includes(outletId)) return apiFail('FORBIDDEN', 'This outlet is outside your vendor scope', 403);

  const db = access.access.serviceDb;
  let voucherQuery = db.from('vouchers').select('id,code,name,max_uses,outlet_id,outlets(name)').eq('vendor_id', vendorId).order('created_at', { ascending: false });
  if (outletId) voucherQuery = voucherQuery.or(`outlet_id.eq.${outletId},outlet_id.is.null`);
  const { data: vouchers, error: voucherError } = await voucherQuery;
  if (voucherError) return apiFail('DB_ERROR', 'Unable to load voucher analytics.', 500);
  const voucherRows = (vouchers || []) as VoucherRow[];
  const voucherIds = voucherRows.map((voucher) => voucher.id);
  if (!voucherIds.length) return apiOk([]);
  let eventQuery = db.from('voucher_events').select('voucher_id,user_id,event_type').in('voucher_id', voucherIds);
  if (parsedFrom.iso) eventQuery = eventQuery.gte('created_at', parsedFrom.iso);
  if (parsedTo.iso) eventQuery = eventQuery.lte('created_at', parsedTo.iso);
  const { data: eventRows, error: eventError } = await eventQuery;
  if (eventError) return apiFail('DB_ERROR', 'Unable to load voucher events.', 500);
  const orderIds = new Set<string>();
  let redemptionQuery = db.from('voucher_redemptions').select('voucher_id,user_id,discount,created_at,orders(id,total_amount)').in('voucher_id', voucherIds).order('created_at', { ascending: false });
  if (parsedFrom.iso) redemptionQuery = redemptionQuery.gte('created_at', parsedFrom.iso);
  if (parsedTo.iso) redemptionQuery = redemptionQuery.lte('created_at', parsedTo.iso);
  const { data, error } = await redemptionQuery;
  if (error) return apiFail('DB_ERROR', 'Failed to load voucher analytics', 500);
  for (const row of (data ?? []) as unknown as RedemptionRow[]) if (row.orders?.id) orderIds.add(row.orders.id);
  let allowedOrderIds: Set<string> | null = null;
  if (outletId && orderIds.size) {
    const { data: orderItems, error: itemError } = await db.from('order_items').select('order_id').in('order_id', [...orderIds]).eq('outlet_id', outletId);
    if (itemError) return apiFail('DB_ERROR', 'Unable to load voucher redemptions.', 500);
    allowedOrderIds = new Set(((orderItems || []) as Array<{ order_id: string }>).map((item) => item.order_id));
  }
  const filteredRedemptions = ((data ?? []) as unknown as RedemptionRow[]).filter((row) => !allowedOrderIds || allowedOrderIds.has(row.orders?.id || ''));
  const analytics = aggregateVoucherAnalytics(
    voucherRows.map((voucher) => {
      const outlet = Array.isArray(voucher.outlets) ? voucher.outlets[0] : voucher.outlets;
      return { id: voucher.id, code: voucher.code, name: voucher.name, maxUses: voucher.max_uses, outletName: outlet?.name || 'All outlets' };
    }),
    ((eventRows ?? []) as EventRow[]).map((event) => ({ voucherId: event.voucher_id, eventType: event.event_type, userId: event.user_id })),
    filteredRedemptions.map((row) => ({ voucherId: row.voucher_id, discount: row.discount, revenue: row.orders?.total_amount ?? 0, userId: row.user_id })),
  );
  return apiOk(analytics);
}
