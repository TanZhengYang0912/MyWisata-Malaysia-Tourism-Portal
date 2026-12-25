import { apiFail, apiOk } from '@/lib/validation/schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { aggregateVoucherAnalytics, voucherOrderShare } from '@/lib/vendor/voucher-analytics';
import { readAllRows } from '@/lib/supabase/read-all';
import { parseMalaysiaDateFilterParam } from '@/lib/datetime/malaysia';

interface Props { params: Promise<{ vendorId: string }> }
type OrderLine = { vendor_id: string | null; outlet_id: string | null; product_id: string | null; line_total: number | string | null };
type RedemptionOrder = { status: string; order_items: OrderLine[] | null };
type RedemptionRow = { voucher_id: string; user_id: string | null; discount: number | string | null; orders: RedemptionOrder | RedemptionOrder[] | null };
type VoucherRow = { id: string; code: string; name: string; max_uses: number | null; outlet_id: string | null; product_id: string | null; outlets: { name: string } | { name: string }[] | null };
type EventRow = { voucher_id: string; user_id: string | null; event_type: string };

export async function GET(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { allowSuspended: true });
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
  let voucherQuery = db.from('vouchers').select('id,code,name,max_uses,outlet_id,product_id,outlets(name)').eq('vendor_id', vendorId).order('created_at', { ascending: false });
  if (outletId) voucherQuery = voucherQuery.or(`outlet_id.eq.${outletId},outlet_id.is.null`);
  const { data: vouchers, error: voucherError } = await voucherQuery;
  if (voucherError) return apiFail('DB_ERROR', 'Unable to load voucher analytics.', 500);
  const voucherRows = (vouchers || []) as VoucherRow[];
  const voucherIds = voucherRows.map((voucher) => voucher.id);
  if (!voucherIds.length) return apiOk([]);
  const { data: eventRows, error: eventError } = await readAllRows<EventRow>((rangeFrom, rangeTo) => {
    let eventQuery = db.from('voucher_events').select('voucher_id,user_id,event_type').in('voucher_id', voucherIds);
    if (parsedFrom.iso) eventQuery = eventQuery.gte('created_at', parsedFrom.iso);
    if (parsedTo.iso) eventQuery = eventQuery.lte('created_at', parsedTo.iso);
    return eventQuery.order('id').range(rangeFrom, rangeTo);
  });
  if (eventError) return apiFail('DB_ERROR', 'Unable to load voucher events.', 500);
  // Only orders that stayed paid count as a conversion.
  const { data: redemptionRows, error } = await readAllRows<RedemptionRow>((rangeFrom, rangeTo) => {
    let redemptionQuery = db.from('voucher_redemptions')
      .select('voucher_id,user_id,discount,orders!inner(status,order_items(vendor_id,outlet_id,product_id,line_total))')
      .in('voucher_id', voucherIds).in('orders.status', ['paid', 'completed']);
    if (parsedFrom.iso) redemptionQuery = redemptionQuery.gte('created_at', parsedFrom.iso);
    if (parsedTo.iso) redemptionQuery = redemptionQuery.lte('created_at', parsedTo.iso);
    return redemptionQuery.order('id').range(rangeFrom, rangeTo);
  });
  if (error) return apiFail('DB_ERROR', 'Failed to load voucher analytics', 500);
  // In-store redemptions have no online order, so they add a conversion but no sales figure.
  const { data: storeRows, error: storeError } = await readAllRows<{ voucher_id: string; user_id: string | null }>((rangeFrom, rangeTo) => {
    let storeQuery = db.from('voucher_store_redemptions').select('voucher_id,user_id').eq('vendor_id', vendorId).in('voucher_id', voucherIds);
    if (outletId) storeQuery = storeQuery.eq('outlet_id', outletId);
    if (parsedFrom.iso) storeQuery = storeQuery.gte('redeemed_at', parsedFrom.iso);
    if (parsedTo.iso) storeQuery = storeQuery.lte('redeemed_at', parsedTo.iso);
    return storeQuery.order('id').range(rangeFrom, rangeTo);
  });
  if (storeError) return apiFail('DB_ERROR', 'Unable to load in-store voucher redemptions.', 500);

  const voucherById = new Map(voucherRows.map((voucher) => [voucher.id, voucher]));
  const redemptions = (redemptionRows ?? []).flatMap((row) => {
    const order = Array.isArray(row.orders) ? row.orders[0] : row.orders;
    const share = voucherOrderShare(order?.order_items ?? [], vendorId, outletId, Number(row.discount || 0), voucherById.get(row.voucher_id));
    return share ? [{ voucherId: row.voucher_id, userId: row.user_id, ...share }] : [];
  });
  const analytics = aggregateVoucherAnalytics(
    voucherRows.map((voucher) => {
      const outlet = Array.isArray(voucher.outlets) ? voucher.outlets[0] : voucher.outlets;
      return { id: voucher.id, code: voucher.code, name: voucher.name, maxUses: voucher.max_uses, outletName: outlet?.name || 'All outlets' };
    }),
    (eventRows ?? []).map((event) => ({ voucherId: event.voucher_id, eventType: event.event_type, userId: event.user_id })),
    [
      ...redemptions,
      ...(storeRows ?? []).map((row) => ({ voucherId: row.voucher_id, userId: row.user_id, discount: 0, revenue: 0 })),
    ],
  );
  return apiOk(analytics);
}
