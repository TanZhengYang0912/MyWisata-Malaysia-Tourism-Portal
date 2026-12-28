// P2 — Member 2: Outlet CRUD (B2)
// GET /api/vendors/[vendorId]/outlets — list outlets
// POST /api/vendors/[vendorId]/outlets — create outlet

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { normalizeVendorBusinessTypes, outletCreateSchema } from '@/lib/validation/vendor-schemas';
import { uniqueSlug } from '@/lib/utils';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { resolveOutletImage, type ManagedPlaceImage } from '@/lib/outlet-images';
import { selectEntityGallery, type EntityMediaRow } from '@/lib/customer/entity-media';
import { postgrestSearchTerm } from '@/lib/validation/postgrest-filter';
import { ACCOMMODATION_CATEGORY_ID } from '@/lib/customer/hotel-outlet';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';
import { isOutletBadgeError, OUTLET_BADGE_LINKS, outletBadgeChoice } from '@/lib/outlet-badges';
import { isVendorNotApprovedError, vendorNotApproved } from '@/lib/vendor/approval-gate';

interface Props { params: Promise<{ vendorId: string }> }

export async function GET(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { allowSuspended: true });
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;
  const url = new URL(request.url);
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const metadataOnly = url.searchParams.get('view') === 'booking_metadata';
  const maxPageSize = metadataOnly ? 200 : 100;
  const pageSize = Math.min(maxPageSize, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '10', 10) || 10));
  const includeCapabilities = url.searchParams.get('includeCapabilities') === '1';
  const q = url.searchParams.get('q')?.trim() || '';
  const state = url.searchParams.get('state');
  const status = url.searchParams.get('status');
  const sort = url.searchParams.get('sort') || 'newest';

  const operationalFields = 'id,display_id,name,slug,address,city,state,postcode,country,lat,lng,phone,email,operating_hours,welcome_message,welcome_enabled,wheelchair_accessible,pet_friendly,food_service_modes,badge_slugs,accommodation_type_slugs,status,review_status,review_note,created_at,outlet_pages(hero_url,brand_colour)';
  const ownerFields = `outlet_managers(user_id,users(id,full_name,email)),outlet_manager_invitations(id,invited_email,expires_at,email_delivery_status,email_delivery_started_at),${OUTLET_BADGE_LINKS}`;
  const selection = metadataOnly
    ? 'id,name,city,state,status,operating_hours'
    : access.access.isOwner ? `${operationalFields},${ownerFields}` : operationalFields;
  let query = supabase
    .from('outlets')
    .select(selection, { count: 'exact' })
    .in('id', access.access.outletIds.length ? access.access.outletIds : ['none'])
    .range((page - 1) * pageSize, page * pageSize - 1);

  const now = new Date();
  if (!metadataOnly && access.access.isOwner) {
    // Filter the embedded relation without filtering out outlets with no invite.
    query = query.eq('outlet_manager_invitations.status', 'pending')
      .gt('outlet_manager_invitations.expires_at', now.toISOString());
  }

  if (q) {
    const safeQ = postgrestSearchTerm(q);
    query = query.or(`display_id.ilike.%${safeQ}%,name.ilike.%${safeQ}%,city.ilike.%${safeQ}%`);
  }
  if (state) query = query.eq('state', state);
  if (status) query = query.eq('status', status);
  query = query.order(sort === 'name' ? 'name' : 'created_at', { ascending: sort === 'name' });

  if (metadataOnly) {
    if (!includeCapabilities) {
      const { data, error, count } = await query;
      if (error) return apiFail('DB_ERROR', 'Failed to load outlets', 500);
      return apiOk({
        items: data ?? [],
        pagination: { page, pageSize, total: count || 0, totalPages: Math.max(1, Math.ceil((count || 0) / pageSize)) },
      });
    }

    const scopedOutletIds = access.access.outletIds.length ? access.access.outletIds : ['none'];
    const [outletsResult, vendorResult, productsResult, sharedOffersResult] = await Promise.all([
      query,
      supabase.from('vendors').select('business_type,business_types').eq('id', vendorId).maybeSingle(),
      supabase
        .from('products')
        .select('outlet_id,product_type,categories(slug)')
        .eq('vendor_id', vendorId)
        .in('outlet_id', scopedOutletIds)
        .eq('status', 'active'),
      supabase
        .from('outlet_offers')
        .select('outlet_id,products!inner(vendor_id,status,product_type,categories(slug))')
        .in('outlet_id', scopedOutletIds)
        .eq('status', 'active')
        .eq('products.vendor_id', vendorId)
        .eq('products.status', 'active'),
    ]);
    if (outletsResult.error) return apiFail('DB_ERROR', 'Failed to load outlets', 500);

    const productCategorySlugsByOutlet: Record<string, string[]> = {};
    const productTypesByOutlet: Record<string, string[]> = {};
    const recordOutletCapability = (
      outletId: string | null | undefined,
      productType: string | null | undefined,
      categories: { slug: string } | { slug: string }[] | null | undefined,
    ) => {
      if (!outletId) return;
      const cat = Array.isArray(categories) ? categories[0] : categories;
      if (cat?.slug) {
        const existing = productCategorySlugsByOutlet[outletId] ?? [];
        if (!existing.includes(cat.slug)) existing.push(cat.slug);
        productCategorySlugsByOutlet[outletId] = existing;
      }
      if (productType) {
        const existingTypes = productTypesByOutlet[outletId] ?? [];
        if (!existingTypes.includes(productType)) existingTypes.push(productType);
        productTypesByOutlet[outletId] = existingTypes;
      }
    };

    for (const row of (productsResult.data ?? []) as Array<{ outlet_id: string | null; product_type: string | null; categories: { slug: string } | { slug: string }[] | null }>) {
      recordOutletCapability(row.outlet_id, row.product_type, row.categories);
    }
    for (const offer of (sharedOffersResult.data ?? []) as Array<{
      outlet_id: string | null;
      products: { product_type: string | null; categories: { slug: string } | { slug: string }[] | null } | Array<{ product_type: string | null; categories: { slug: string } | { slug: string }[] | null }> | null;
    }>) {
      const product = Array.isArray(offer.products) ? offer.products[0] : offer.products;
      if (!product) continue;
      recordOutletCapability(offer.outlet_id, product.product_type, product.categories);
    }

    const vendorRow = vendorResult.data as { business_type?: string | null; business_types?: string[] | null } | null;
    return apiOk({
      items: outletsResult.data ?? [],
      scannerCapabilities: {
        businessTypes: normalizeVendorBusinessTypes({
          businessTypes: vendorRow?.business_types,
          businessType: vendorRow?.business_type,
        }),
        productCategorySlugsByOutlet,
        productTypesByOutlet,
      },
      pagination: { page, pageSize, total: outletsResult.count || 0, totalPages: Math.max(1, Math.ceil((outletsResult.count || 0) / pageSize)) },
    });
  }

  const [{ data, error, count }, { data: stateRows, error: stateError }, { data: managedPlaces, error: managedPlacesError }, { data: badgeOptions, error: badgeError }] = await Promise.all([
    query,
    supabase.from('outlets').select('state').in('id', access.access.outletIds.length ? access.access.outletIds : ['none']).not('state', 'is', null).order('state'),
    supabase.from('places').select('name,image_url').eq('managed_by_vendor_id', vendorId).eq('level', 'poi').eq('status', 'active'),
    access.access.isOwner
      ? supabase.from('badges').select('slug,label_en,label_ms,label_zh').eq('is_active', true).order('sort_order').order('slug')
      : { data: null, error: null },
  ]);
  if (error || stateError || managedPlacesError || badgeError) return apiFail('DB_ERROR', 'Failed to load outlets', 500);

  const outletIds = ((data ?? []) as unknown as Array<{ id: string }>).map((outlet) => outlet.id);
  const [
    { data: listingSummaries, error: listingSummaryError },
    { data: outletMedia, error: outletMediaError },
  ] = outletIds.length
    ? await Promise.all([
      supabase.rpc('get_vendor_outlet_listing_summary', {
        p_vendor_id: vendorId,
        p_outlet_ids: outletIds,
        p_accommodation_category_id: ACCOMMODATION_CATEGORY_ID,
      }),
      supabase
        .from('media_assets')
        .select('outlet_id,url,alt_text,media_type,sort_order')
        .in('outlet_id', outletIds)
        .is('product_id', null)
        .in('media_type', ['gallery', 'image'])
        .order('sort_order'),
    ])
    : [{ data: [], error: null }, { data: [], error: null }];
  if (listingSummaryError || outletMediaError) return apiFail('DB_ERROR', 'Failed to load outlet media and summaries', 500);

  const listingSummaryByOutletId = new Map<string, { products_count: number; is_accommodation_outlet: boolean }>(
    (listingSummaries ?? []).map((summary: { outlet_id: string; products_count: number; is_accommodation_outlet: boolean }) => [summary.outlet_id, summary]),
  );

  const outletMediaById = new Map<string, EntityMediaRow[]>();
  for (const media of outletMedia ?? []) {
    const rows = outletMediaById.get(media.outlet_id) ?? [];
    rows.push({
      url: media.url,
      altText: media.alt_text,
      mediaType: media.media_type,
      sortOrder: media.sort_order,
    });
    outletMediaById.set(media.outlet_id, rows);
  }

  const managedPlaceImages = (managedPlaces ?? []).map((place: { name: string; image_url: string | null }) => ({ name: place.name, imageUrl: place.image_url })) as ManagedPlaceImage[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = (data ?? []).map((outlet: any) => {
    const outletPage = Array.isArray(outlet.outlet_pages) ? outlet.outlet_pages[0] : outlet.outlet_pages;
    const outletGalleryUrl = selectEntityGallery(outletMediaById.get(outlet.id) ?? [])[0]?.url;
    const assignment = Array.isArray(outlet.outlet_managers) ? outlet.outlet_managers[0] : outlet.outlet_managers;
    const manager = Array.isArray(assignment?.users) ? assignment.users[0] : assignment?.users;
    const { outlet_manager_invitations: invitations, outlet_badges: badgeLinks, ...outletFields } = outlet;
    const pendingInvite = Array.isArray(invitations) ? invitations[0] : null;
    const emailDeliveryStatus = pendingInvite?.email_delivery_status === 'sending'
      && Date.parse(pendingInvite.email_delivery_started_at) <= now.getTime() - 120_000
      ? 'unconfirmed' : pendingInvite?.email_delivery_status;
    const listingSummary = listingSummaryByOutletId.get(outlet.id);
    return { ...outletFields, ...(access.access.isOwner ? { badgeChoice: outletBadgeChoice(badgeLinks) } : {}), coverUrl: resolveOutletImage({ outletName: outlet.name, outletGalleryUrl, outletHeroUrl: outletPage?.hero_url, managedPlaceImages }), productsCount: listingSummary?.products_count ?? 0, isAccommodationOutlet: listingSummary?.is_accommodation_outlet ?? false, manager: manager ? { id: manager.id, fullName: manager.full_name, email: manager.email } : null, pendingInvitation: pendingInvite ? { id: pendingInvite.id, email: pendingInvite.invited_email, expiresAt: pendingInvite.expires_at, emailDeliveryStatus } : null };
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return apiOk({ items, ...(badgeOptions ? { badgeOptions } : {}), availableStates: [...new Set((stateRows || []).map((row: any) => row.state))], pagination: { page, pageSize, total: count || 0, totalPages: Math.max(1, Math.ceil((count || 0) / pageSize)) } });
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { requireApproved: true });
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  const parsed = await parseBody(request, outletCreateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (body.accommodationTypeSlugs.length > 0) {
    const { data: accommodationProduct, error: accommodationError } = await supabase.from('products').select('id')
      .eq('vendor_id', vendorId).eq('category_id', ACCOMMODATION_CATEGORY_ID).limit(1).maybeSingle();
    if (accommodationError) return apiFail('DB_ERROR', 'Unable to verify outlet settings.', 500);
    if (!accommodationProduct) return apiFail('INVALID_PROPERTY_TYPES', 'Accommodation property types require an accommodation product in this vendor', 422);
  }

  const finalSlug = body.slug || uniqueSlug(`${body.name}-${body.city || 'outlet'}`, 'outlet');

  const { data, error } = await supabase.from('outlets').insert({
    vendor_id: vendorId,
    name: body.name,
    slug: finalSlug,
    address: body.address ?? null,
    city: body.city ?? null,
    state: body.state ?? null,
    postcode: body.postcode ?? null,
    country: body.country ?? 'Malaysia',
    lat: body.lat ?? null,
    lng: body.lng ?? null,
    phone: body.phone ?? null,
    email: body.email || null,
    operating_hours: body.operatingHours ?? null,
    welcome_message: body.welcomeMessage || null,
    welcome_enabled: body.welcomeEnabled ?? true,
    wheelchair_accessible: body.wheelchairAccessible ?? null,
    pet_friendly: body.petFriendly ?? null,
    food_service_modes: body.foodServiceModes,
    badge_slugs: body.badgeSlugs,
    accommodation_type_slugs: body.accommodationTypeSlugs,
    status: 'inactive',
    review_status: 'pending_review',
  }).select().single();

  if (isVendorNotApprovedError(error)) return vendorNotApproved();
  if (isOutletBadgeError(error)) return apiFail('INVALID_BADGES', 'A chosen badge is no longer available. Refresh and choose again.', 422);
  if (error) return apiFail('DB_ERROR', 'Failed to create outlet', 400);
  revalidatePublicCatalogue({ outlets: true, vendors: true });
  return apiOk(data, { status: 201 });
}
