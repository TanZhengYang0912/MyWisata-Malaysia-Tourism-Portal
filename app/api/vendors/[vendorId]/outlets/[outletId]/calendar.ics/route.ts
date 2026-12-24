import { createServiceClient } from '@/lib/supabase/service';
import { generateOutletIcalFeed } from '@/lib/integrations/ical-generator';
import { verifyOutletIcalToken } from '@/lib/integrations/ical-token';
import { authorizeOutlet } from '@/lib/vendor-authorization';

interface Props {
  params: Promise<{ vendorId: string; outletId: string }>;
}

// One PostgREST page: the next 1000 upcoming slots.
const MAX_FEED_SLOTS = 1000;

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: Props) {
  const { vendorId, outletId } = await params;
  const token = new URL(request.url).searchParams.get('token')?.trim() ?? '';

  let supabase;
  if (token) {
    if (!verifyOutletIcalToken(token, vendorId, outletId)) {
      return new Response('Unauthorized', { status: 401 });
    }
    supabase = createServiceClient();
  } else {
    const access = await authorizeOutlet(vendorId, outletId, undefined, { requireApproved: true });
    if (!access.ok) return access.response;
    supabase = access.access.serviceDb;
  }

  // Load outlet and verify both merchant and outlet are active/approved.
  const { data: outlet, error: outletError } = await supabase
    .from('outlets')
    .select('id, name, vendor_id, status, vendors!outlets_vendor_id_fkey(status)')
    .eq('id', outletId)
    .eq('vendor_id', vendorId)
    .maybeSingle();

  if (outletError || !outlet) {
    return new Response('Outlet not found', { status: 404 });
  }
  const vendorRelation = Array.isArray(outlet.vendors) ? outlet.vendors[0] : outlet.vendors;
  if (outlet.status !== 'active' || vendorRelation?.status !== 'approved') {
    return new Response('Outlet calendar unavailable', { status: 404 });
  }

  // Load upcoming and active slots (exclude cancelled slots)
  const { data: slots, error: slotsError } = await supabase
    .from('booking_slots')
    .select('id, starts_at, ends_at, capacity, booked, status, products(name)')
    .eq('outlet_id', outletId)
    .neq('status', 'cancelled')
    .gte('ends_at', new Date().toISOString())
    .order('starts_at', { ascending: true })
    .limit(MAX_FEED_SLOTS);

  if (slotsError) {
    return new Response('Unable to load calendar slots', { status: 500 });
  }

  const mappedSlots = (slots ?? []).map((s) => {
    const product = Array.isArray(s.products) ? s.products[0] : s.products;
    return {
      id: s.id,
      productName: product?.name || 'Activity Experience',
      startsAt: s.starts_at,
      endsAt: s.ends_at,
      capacity: Number(s.capacity),
      booked: Number(s.booked),
      status: s.status,
      outletName: outlet.name,
    };
  });

  const icalContent = generateOutletIcalFeed(outlet.name, mappedSlots);
  const safeSlug = outlet.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'outlet';

  return new Response(icalContent, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `inline; filename="${safeSlug}_calendar.ics"`,
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
