// P2 — Member 2: Booking slot CRUD (B3)

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { slotCreateSchema } from '@/lib/validation/vendor-schemas';
import { outletShortName } from '@/lib/outlet-display';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { postgrestSearchTerm } from '@/lib/validation/postgrest-filter';
import { parseMalaysiaDateFilterParam } from '@/lib/datetime/malaysia';

interface Props { params: Promise<{ vendorId: string }> }

export async function GET(_request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { allowSuspended: true });
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;
  const request = _request;
  const url = new URL(request.url);
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '10', 10) || 10));
  const q = postgrestSearchTerm(url.searchParams.get('q'));
  const status = url.searchParams.get('status');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const outletId = url.searchParams.get('outletId');
  const productId = url.searchParams.get('productId');

  const parsedFrom = parseMalaysiaDateFilterParam(from, 'start');
  const parsedTo = parseMalaysiaDateFilterParam(to, 'end');
  if (!parsedFrom.ok || !parsedTo.ok) {
    return apiFail('INVALID_DATE', 'Date filters must be valid YYYY-MM-DD dates or ISO timestamps.', 422);
  }

  // Get vendor outlets
  const outletIds = access.access.outletIds;
  if (!outletIds.length) {
    return apiOk({ items: [], pagination: { page, pageSize, total: 0, totalPages: 1 } });
  }

  let query = supabase
    .from('booking_slots')
    .select('id,product_id,outlet_id,starts_at,ends_at,capacity,booked,price_override,status,products(name,base_price,cover_url),outlets(id,name,city,state)', { count: 'exact' })
    .in('outlet_id', outletIds);
  if (outletId && outletIds.includes(outletId)) query = query.eq('outlet_id', outletId);
  if (productId) query = query.eq('product_id', productId);
  if (status && status !== 'all') query = query.eq('status', status);
  if (parsedFrom.iso) query = query.gte('starts_at', parsedFrom.iso);
  if (parsedTo.iso) query = query.lte('starts_at', parsedTo.iso);
  if (q) {
    const [{ data: productMatches }, { data: outletMatches }] = await Promise.all([
      supabase.from('products').select('id').eq('vendor_id', vendorId).or(`name.ilike.%${q}%,slug.ilike.%${q}%`).limit(100),
      supabase.from('outlets').select('id').in('id', outletIds).or(`name.ilike.%${q}%,city.ilike.%${q}%`).limit(100),
    ]);
    const conditions = [
      ...((productMatches || []).map((item: { id: string }) => `product_id.eq.${item.id}`)),
      ...((outletMatches || []).map((item: { id: string }) => `outlet_id.eq.${item.id}`)),
    ];
    if (!conditions.length) return apiOk({ items: [], pagination: { page, pageSize, total: 0, totalPages: 1 } });
    query = query.or(conditions.join(','));
  }
  const { data, error, count } = await query.order('starts_at').range((page - 1) * pageSize, page * pageSize - 1);

  if (error) {
    console.error('[slots] list failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to load booking slots', 500);
  }
  const items = (data ?? []).map((slot: { outlets?: { name: string } | { name: string }[] | null; [key: string]: unknown }) => {
    const outletRow = Array.isArray(slot.outlets) ? slot.outlets[0] : slot.outlets;
    return {
      ...slot,
      outlets: outletRow ? { ...outletRow, full_name: outletRow.name, name: outletShortName(outletRow.name) } : slot.outlets,
    };
  });
  return apiOk({ items, pagination: { page, pageSize, total: count || 0, totalPages: Math.max(1, Math.ceil((count || 0) / pageSize)) } });
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId);
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  const parsed = await parseBody(request, slotCreateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (access.access.isOutletManager && body.priceOverride !== undefined) {
    return apiFail('FORBIDDEN', 'Outlet managers cannot set custom slot pricing', 403);
  }

  if (!access.access.outletIds.includes(body.outletId)) {
    return apiFail('FORBIDDEN', 'This outlet is outside your assigned scope', 403);
  }
  if (new Date(body.startsAt).getTime() <= Date.now()) {
    return apiFail('SLOT_IN_PAST', 'Choose a start time in the future', 422);
  }

  // Verify product requires booking and belongs to vendor (supports outlet-owned and shared multi-outlet offers).
  const { data: product, error: productError } = await supabase
    .from('products')
    .select('id, requires_booking, outlet_id')
    .eq('id', body.productId)
    .eq('vendor_id', vendorId)
    .maybeSingle();
  if (productError) {
    console.error('[slots] product lookup failed:', productError.message);
    return apiFail('DB_ERROR', 'Unable to verify product', 500);
  }
  if (!product) return apiFail('NOT_FOUND', 'Product not found', 404);
  if (product.outlet_id && product.outlet_id !== body.outletId) {
    return apiFail('NOT_FOUND', 'Product not found at this outlet', 404);
  }
  if (!product.outlet_id) {
    const { data: offer } = await supabase
      .from('outlet_offers')
      .select('id')
      .eq('product_id', body.productId)
      .eq('outlet_id', body.outletId)
      .maybeSingle();
    if (!offer) return apiFail('NOT_FOUND', 'Product is not offered at this outlet', 404);
  }
  if (!product.requires_booking) {
    return apiFail('INVALID_PRODUCT', 'Product does not require booking — create inventory instead', 400);
  }

  // Verify outlet belongs to vendor
  const { data: outlet } = await supabase
    .from('outlets')
    .select('id')
    .eq('id', body.outletId)
    .eq('vendor_id', vendorId)
    .maybeSingle();
  if (!outlet) return apiFail('INVALID_OUTLET', 'Outlet not found or not owned by this vendor', 400);

  const { data, error } = await supabase.from('booking_slots').insert({
    product_id: body.productId,
    outlet_id: body.outletId,
    starts_at: body.startsAt,
    ends_at: body.endsAt,
    capacity: body.capacity,
    booked: 0,
    price_override: body.priceOverride ?? null,
    status: 'available',
  }).select().single();

  if (error) {
    console.error('[slots] create failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to create booking slot', 400);
  }
  return apiOk(data, { status: 201 });
}
