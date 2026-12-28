import { revalidateTag } from 'next/cache';
import { resolveProductModerationState } from '@/lib/vendor/moderation-policy';
// P2 — Member 2: Product CRUD (B2)
// GET /api/vendors/[vendorId]/products — list products
// POST /api/vendors/[vendorId]/products — create product + default variant

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { productCreateSchema } from '@/lib/validation/vendor-schemas';
import { uniqueSlug } from '@/lib/utils';
import { outletShortName } from '@/lib/outlet-display';
import { authorizeVendor, authorizeVendorProductWrite } from '@/lib/vendor-authorization';
import { isVendorNotApprovedError, vendorNotApproved } from '@/lib/vendor/approval-gate';
import { BOOKING_UNSUPPORTED_MESSAGE, canProductRequireBooking } from '@/lib/vendor/product-form-helpers';
import { filterProductsByOutlet, getOutletStock, isInventoryConfiguredForOutlets, scopeProductOutletData, resolveProductOutlet, outletSellingPrice, type ProductOutletCandidate } from '@/lib/vendor/product-scope';
import { loadReviewMetrics, RANKED_LISTING_SORTS, rankListingIds, type ListingRankRow } from '@/lib/vendor/listing-rank';
import { getOutletProductIds } from '@/backend/domains/catalogue';
import { canonicalCategorySlug, getDiscoveryCategoryLabel } from '@/lib/customer/discovery-categories';
import {
  DEFAULT_PRODUCT_TICKET_ADMISSION,
  isDefaultProductTicketAdmission,
  isMissingProductTicketAdmissionSchemaError,
  resolveProductTicketAdmission,
} from '@/lib/tickets/product-ticket-policy';
import { loadNewestListingVersions } from '@/lib/vendor/listing-version';
import { readAllRows } from '@/lib/supabase/read-all';
import { postgrestSearchTerm } from '@/lib/validation/postgrest-filter';
import { isValidProductTypeSelection } from '@/lib/vendor/taxonomy';

interface Props { params: Promise<{ vendorId: string }> }

async function failIncompleteProductCreation(supabase: ReturnType<typeof import('@/lib/supabase/service').createServiceClient>, productId: string, reason: string) {
  console.error('[products] incomplete product creation rolled back', { productId, reason });
  let cleanupFailed = false;
  try {
    const { error } = await supabase.from('products').delete().eq('id', productId);
    cleanupFailed = Boolean(error);
    if (error) console.error('Failed to remove incomplete product after child write failure', { productId, error: error.message });
  } catch (error) {
    cleanupFailed = true;
    console.error('Failed to remove incomplete product after child write failure', {
      productId,
      error: error instanceof Error ? error.message : 'Unknown cleanup error',
    });
  }
  return apiFail('DB_ERROR', 'Unable to finish creating product.', 500, cleanupFailed ? { incompleteProductId: productId } : undefined);
}

export async function GET(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { allowSuspended: true });
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;
  const url = new URL(request.url);
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const listingMetadataOnly = url.searchParams.get('view') === 'listing_metadata';
  const metadataOnly = url.searchParams.get('view') === 'booking_metadata';
  const maximumPageSize = listingMetadataOnly ? 100 : 24;
  const pageSize = Math.min(maximumPageSize, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '10', 10) || 10));
  const outletId = url.searchParams.get('outlet_id');
  const categoryId = url.searchParams.get('category_id');
  const status = url.searchParams.get('status');
  const reviewStatus = url.searchParams.get('review_status');
  const productType = url.searchParams.get('product_type');
  const q = url.searchParams.get('q')?.trim() || '';
  const sort = url.searchParams.get('sort') || 'newest';
  const featured = url.searchParams.get('featured');

  const selection = listingMetadataOnly
    ? 'id,name,base_price,requires_booking,status,outlet_id,categories(name,slug),outlets(id,name),outlet_offers(outlet_id,status,price,outlets(id,name))'
    : metadataOnly
      ? 'id,name,requires_booking,status,default_capacity,outlet_id,outlets(id,name),outlet_offers(outlet_id,status,outlets(id,name))'
      : 'id,display_id,name,slug,description,product_type,requires_booking,ticket_entry_policy,ticket_entry_limit,ticket_validity_days,base_price,cover_url,status,review_status,review_note,category_id,type_slugs,categories(name,slug),outlet_id,created_at,tags,default_capacity,digital_asset_url,digital_asset_name,digital_asset_type,digital_asset_size,media_assets(id,url,alt_text,sort_order),outlets(id,display_id,name,city,state,status),outlet_offers(outlet_id,status,price,outlets(id,display_id,name,city,state,status)),product_variants(id,name,price_offset,is_default,is_active,inventory(outlet_id,quantity,reserved,low_stock_threshold,updated_at)),booking_slots(outlet_id,starts_at,status,capacity,booked)';
  const legacySelection = selection.replace('ticket_entry_policy,ticket_entry_limit,ticket_validity_days,', '');
  let outletProductIds: Set<string> | null = null;

  // Products became vendor-level records when outlet offers were introduced.
  // Keep direct outlet products and shared products in the same vendor view;
  // resolveProductOutlet below enforces the caller's outlet scope for shared
  // rows after their offers have been loaded.
  if (outletId && !access.access.outletIds.includes(outletId)) {
      return apiFail('FORBIDDEN', 'This outlet is outside your assigned scope', 403);
  }
  const scopedOutletIds = outletId ? [outletId] : access.access.outletIds;
  if (scopedOutletIds.length) {
    try {
      outletProductIds = await getOutletProductIds(supabase, scopedOutletIds);
    } catch {
      return apiFail('DB_ERROR', 'Unable to verify outlet products', 500);
    }
    if (!outletProductIds.size) {
      return apiOk({ items: [], pagination: { page, pageSize, total: 0, totalPages: 1 } });
    }
  }

  const listProducts = (productSelection: string, range: { from: number; to: number }, ids?: string[], orderBy?: 'id') => {
    let query = supabase
      .from('products')
      .select(productSelection, { count: 'exact' })
      .eq('vendor_id', vendorId)
      .range(range.from, range.to);

    if (ids) return query.in('id', ids).order('created_at', { ascending: false }).order('id');

    if (outletProductIds) {
      query = query.in('id', [...outletProductIds]);
    } else {
      query = access.access.outletIds.length
        ? query.or(`outlet_id.in.(${access.access.outletIds.join(',')}),outlet_id.is.null`)
        : query.eq('outlet_id', 'none');
    }
    if (categoryId) query = query.eq('category_id', categoryId);
    if (status) query = query.eq('status', status);
    if (reviewStatus) query = query.eq('review_status', reviewStatus);
    if (productType) query = query.eq('product_type', productType);
    if (featured === 'true') query = query.contains('tags', ['featured']);
    if (q) {
      const safeQ = postgrestSearchTerm(q);
      // We now have a true database display_id, so we can natively search it!
      query = query.or(`display_id.ilike.%${safeQ}%,name.ilike.%${safeQ}%,slug.ilike.%${safeQ}%`);
    }
    // Many listings share a name or creation time; without a last key the order shifts after any update.
    if (orderBy) return query.order(orderBy).order('id');
    if (sort === 'name') return query.order('name', { ascending: true }).order('id');
    return query.order('created_at', { ascending: false }).order('id');
  };

  // These orders depend on figures kept outside the products table, so the whole (light) list is ranked before it is cut into pages.
  let rankedIds: string[] | null = null;
  if (!metadataOnly && !listingMetadataOnly && RANKED_LISTING_SORTS.has(sort)) {
    const { data: rankRows, error: rankError } = await readAllRows<ListingRankRow>((from, to) => (
      listProducts('id,created_at,base_price,tags,outlet_id,outlet_offers(outlet_id,status,price)', { from, to }, undefined, 'id')
    ));
    if (rankError) return apiFail('DB_ERROR', 'Failed to load products', 500);
    const rows = rankRows ?? [];
    const rankMetrics = await loadReviewMetrics(supabase, sort === 'rating' || sort === 'reviews' ? rows.map((row) => row.id) : []);
    rankedIds = rankListingIds(rows, sort, scopedOutletIds, rankMetrics);
  }

  const pageRange = { from: (page - 1) * pageSize, to: page * pageSize - 1 };
  const pageIds = rankedIds?.slice(pageRange.from, pageRange.to + 1);
  const readPage = (productSelection: string) => (
    pageIds ? listProducts(productSelection, { from: 0, to: pageSize - 1 }, pageIds) : listProducts(productSelection, pageRange)
  );
  let listResult = await readPage(selection);
  const isLegacyTicketSchema = !metadataOnly && !listingMetadataOnly
    && isMissingProductTicketAdmissionSchemaError(listResult.error);
  if (isLegacyTicketSchema) listResult = await readPage(legacySelection);

  const { data, error } = listResult;
  const count = rankedIds ? rankedIds.length : listResult.count;
  if (error) return apiFail('DB_ERROR', 'Failed to load products', 500);
  const productRows = ((data ?? []) as unknown as ProductOutletCandidate[]).map((product) => (
    isLegacyTicketSchema
      ? {
          ...product,
          ticket_entry_limit: DEFAULT_PRODUCT_TICKET_ADMISSION.ticketEntryLimit,
          ticket_entry_policy: DEFAULT_PRODUCT_TICKET_ADMISSION.ticketEntryPolicy,
          ticket_validity_days: DEFAULT_PRODUCT_TICKET_ADMISSION.ticketValidityDays,
        }
      : product
  ));
  const scopedProducts = outletId
    ? filterProductsByOutlet(productRows, outletId)
    : productRows;

  // Query review metrics for all scoped products
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const productIds = scopedProducts.map((p: any) => p.id);
  const metricsMap = await loadReviewMetrics(supabase, metadataOnly || listingMetadataOnly ? [] : productIds);

  let listingUpdates: Awaited<ReturnType<typeof loadNewestListingVersions>>;
  try {
    listingUpdates = await loadNewestListingVersions(supabase, metadataOnly || listingMetadataOnly ? [] : productIds);
  } catch {
    return apiFail('DB_ERROR', 'Failed to load products', 500);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = scopedProducts.flatMap((product: any) => {
    const allowedOutletIds = new Set(outletId ? [outletId] : access.access.outletIds);
    const scopedOffers = (product.outlet_offers ?? []).filter(
      (offer: { outlet_id: string }) => allowedOutletIds.has(offer.outlet_id),
    );
    const scopedProduct = scopeProductOutletData(product, [...allowedOutletIds]);
    const resolvedOutlet = resolveProductOutlet(scopedProduct, [...allowedOutletIds]);
    if (!resolvedOutlet) return [];
    if (listingMetadataOnly) {
      const offer = scopedOffers.find(
        (candidate: { outlet_id: string; price: number | string; status: string }) =>
          candidate.outlet_id === resolvedOutlet.id && candidate.status === 'active',
      );
      const categorySlug = product.categories?.slug as string | undefined;
      const category = canonicalCategorySlug(categorySlug)
        ? getDiscoveryCategoryLabel(categorySlug)
        : product.categories?.name ?? '';

      return [{
        id: product.id,
        name: product.name,
        outlet_id: resolvedOutlet.id,
        outlet: { id: resolvedOutlet.id, name: resolvedOutlet.name ?? '' },
        category,
        requires_booking: Boolean(product.requires_booking),
        price: Number(offer?.price ?? product.base_price),
      }];
    }
    if (metadataOnly) {
      return [{
        id: product.id,
        name: product.name,
        outlet_id: resolvedOutlet.id,
        outlet_ids: product.outlet_id
          ? [resolvedOutlet.id]
          : scopedOffers.filter((offer: { status?: string }) => offer.status !== 'inactive').map((offer: { outlet_id: string }) => offer.outlet_id),
        status: product.status,
        requires_booking: product.requires_booking,
        default_capacity: product.default_capacity ?? null,
      }];
    }
    const outlet = resolvedOutlet;

    // Collect all unique outlets offering this product
    const allOutletsMap = new Map<string, { id: string; display_id?: string; name: string; short_name: string; city?: string | null; state?: string | null; status?: string | null }>();
    if (product.outlets?.id && allowedOutletIds.has(product.outlets.id)) {
      allOutletsMap.set(product.outlets.id, {
        id: product.outlets.id,
        display_id: product.outlets.display_id,
        name: product.outlets.name,
        short_name: outletShortName(product.outlets.name),
        city: product.outlets.city,
        state: product.outlets.state,
        status: product.outlets.status,
      });
    }
    for (const offer of scopedOffers) {
      if (offer.outlets?.id && allowedOutletIds.has(offer.outlets.id)) {
        allOutletsMap.set(offer.outlets.id, {
          id: offer.outlets.id,
          display_id: offer.outlets.display_id,
          name: offer.outlets.name,
          short_name: outletShortName(offer.outlets.name),
          city: offer.outlets.city,
          state: offer.outlets.state,
          status: offer.outlets.status,
        });
      }
    }
    // Only a shared listing has a price of its own at each outlet.
    const pricedOutletIds = new Set(product.outlet_id ? [] : scopedOffers.filter((offer: { status?: string }) => offer.status !== 'inactive').map((offer: { outlet_id: string }) => offer.outlet_id));
    const allOutlets = Array.from(allOutletsMap.values(), (item) => (pricedOutletIds.has(item.id) ? { ...item, price: outletSellingPrice(product, item.id) } : item));
    const activeProductOutletIds = allOutlets.filter((candidate) => candidate.status !== 'inactive').map((candidate) => candidate.id);
    const isFeatured = Array.isArray(product.tags) && product.tags.includes('featured');
    const metric = metricsMap.get(product.id) ?? { rating: 0, reviews: 0 };

    return [{
      ...scopedProduct,
      base_price: outletSellingPrice(product, resolvedOutlet.id),
      outlet_offers: scopedOffers,
      outlet_id: resolvedOutlet.id,
      outlet: { ...outlet, full_name: outlet.name, name: outletShortName(outlet.name) },
      outlets: allOutlets,
      outlets_count: allOutlets.length,
      // Outlets of other managers share this listing's text and options.
      sold_elsewhere: product.outlet_id === null && (product.outlet_offers ?? []).some(
        (offer: { outlet_id: string; status?: string | null }) => offer.status !== 'inactive' && !access.access.outletIds.includes(offer.outlet_id),
      ),
      rating: metric.rating,
      reviews: metric.reviews,
      is_featured: isFeatured,
      listing_update: listingUpdates.get(product.id) ?? null,
      variants: scopedProduct.product_variants ?? [],
      availableSlotCount: (scopedProduct.booking_slots ?? []).filter((slot: { starts_at: string; status: string; capacity: number; booked: number }) => slot.status === 'available' && new Date(slot.starts_at).getTime() > Date.now() && slot.booked < slot.capacity).length,
      fullFutureSlotCount: (scopedProduct.booking_slots ?? []).filter((slot: { starts_at: string; status: string; capacity: number; booked: number }) => new Date(slot.starts_at).getTime() > Date.now() && (slot.status === 'full' || slot.booked >= slot.capacity)).length,
      ...getOutletStock(scopedProduct.product_variants ?? [], activeProductOutletIds),
      inventoryConfigured: product.requires_booking || product.product_type === 'digital'
        ? true
        : isInventoryConfiguredForOutlets(scopedProduct.product_variants ?? [], activeProductOutletIds),
    }];
  });

  if (pageIds) {
    const position = new Map(pageIds.map((id, index) => [id, index]));
    items.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
  }

  let stats: { active: number; inactive: number; archived: number; pendingReview: number; needsAttention: number } | undefined;
  if (!metadataOnly && !listingMetadataOnly) {
    try {
      const statsBase = supabase.from('products');
      if (statsBase && typeof statsBase.select === 'function') {
        let statsQuery = statsBase
          .select('status, review_status, requires_booking, product_type, outlet_id, outlets(id, status), outlet_offers(outlet_id, status, outlets(id, status)), product_variants(is_active, inventory(outlet_id, quantity, reserved, low_stock_threshold))')
          .eq('vendor_id', vendorId);
        if (outletProductIds) {
          statsQuery = statsQuery.in('id', [...outletProductIds]);
        } else {
          statsQuery = access.access.outletIds.length
            ? statsQuery.or(`outlet_id.in.(${access.access.outletIds.join(',')}),outlet_id.is.null`)
            : statsQuery.eq('outlet_id', 'none');
        }
        if (categoryId) statsQuery = statsQuery.eq('category_id', categoryId);
        if (productType) statsQuery = statsQuery.eq('product_type', productType);
        if (featured === 'true') statsQuery = statsQuery.contains('tags', ['featured']);
        if (q) {
          const safeQ = postgrestSearchTerm(q);
          statsQuery = statsQuery.or(`display_id.ilike.%${safeQ}%,name.ilike.%${safeQ}%,slug.ilike.%${safeQ}%`);
        }
        const orderedStats = statsQuery.order('id');
        if (typeof orderedStats?.range === 'function') {
          type StatusRow = {
            status?: string | null;
            review_status?: string | null;
            requires_booking?: boolean | null;
            product_type?: string | null;
            outlet_id?: string | null;
            outlets?: { id?: string; status?: string | null } | Array<{ id?: string; status?: string | null }> | null;
            outlet_offers?: Array<{ outlet_id: string; status?: string | null; outlets?: { id?: string; status?: string | null } | Array<{ id?: string; status?: string | null }> | null }> | null;
            product_variants?: Array<{ is_active?: boolean | null; inventory?: Array<{ outlet_id?: string | null; quantity?: number | null; reserved?: number | null; low_stock_threshold?: number | null }> | null }> | null;
            };
          const { data: statusRows } = await readAllRows<StatusRow>((from, to) => orderedStats.range(from, to));
          if (Array.isArray(statusRows)) {
            const allowedOutletIdSet = new Set(outletId ? [outletId] : access.access.outletIds);
            const counters = { active: 0, inactive: 0, archived: 0, pendingReview: 0, needsAttention: 0 };
            for (const row of statusRows) {
              if (row.status === 'active') counters.active += 1;
              else if (row.status === 'archived') counters.archived += 1;
              else counters.inactive += 1;
              if (row.review_status === 'pending_review' || row.review_status === 'change_requested') {
                counters.pendingReview += 1;
              }
              if (row.status !== 'archived' && !row.requires_booking && typeof row.product_type === 'string' && row.product_type !== 'digital') {
                const activeOutletIds = new Set<string>();
                const directOutlet = Array.isArray(row.outlets) ? row.outlets[0] : row.outlets;
                if (directOutlet?.id && allowedOutletIdSet.has(directOutlet.id) && directOutlet.status !== 'inactive') {
                  activeOutletIds.add(directOutlet.id);
                } else if (row.outlet_id && allowedOutletIdSet.has(row.outlet_id) && !directOutlet) {
                  activeOutletIds.add(row.outlet_id);
                }
                for (const offer of row.outlet_offers ?? []) {
                  const offerOutlet = Array.isArray(offer.outlets) ? offer.outlets[0] : offer.outlets;
                  if (offer.outlet_id && allowedOutletIdSet.has(offer.outlet_id) && offerOutlet?.status !== 'inactive') {
                    activeOutletIds.add(offer.outlet_id);
                  }
                }
                const targetOutletIds = activeOutletIds.size > 0 ? [...activeOutletIds] : [...allowedOutletIdSet];
                const variants = (row.product_variants ?? []).map((variant) => ({
                  ...variant,
                  is_active: variant.is_active ?? true,
                  inventory: (variant.inventory ?? []).filter(
                    (inv): inv is { outlet_id: string; quantity?: number | null; reserved?: number | null; low_stock_threshold?: number | null } =>
                      typeof inv.outlet_id === 'string' && targetOutletIds.includes(inv.outlet_id),
                  ),
                }));
                const configured = isInventoryConfiguredForOutlets(variants, targetOutletIds);
                const stock = getOutletStock(variants, targetOutletIds);
                if (!configured || stock.availableStock <= stock.lowStockThreshold) {
                  counters.needsAttention += 1;
                }
              }
            }
            stats = counters;
          }
        }
      }
    } catch {
      stats = undefined;
    }
  }

  return apiOk({
    items,
    stats,
    outletCount: access.access.outletIds.length,
    pagination: { page, pageSize, total: count || 0, totalPages: Math.max(1, Math.ceil((count || 0) / pageSize)) },
  });
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendorProductWrite(vendorId);
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  const parsed = await parseBody(request, productCreateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  if (body.requiresBooking && !canProductRequireBooking(body.productType)) {
    return apiFail('INVALID_BOOKING_CONFIG', BOOKING_UNSUPPORTED_MESSAGE, 400);
  }
  const ticketAdmission = resolveProductTicketAdmission(body);
  if (!ticketAdmission.ok) return apiFail('INVALID_TICKET_ADMISSION', ticketAdmission.message, 400);

  const { data: category, error: categoryError } = body.categoryId
    ? await supabase.from('categories').select('slug').eq('id', body.categoryId).maybeSingle()
    : { data: null, error: null };
  if (categoryError) return apiFail('DB_ERROR', 'Unable to verify product category.', 500);
  if (body.categoryId && !category) return apiFail('INVALID_CATEGORY', 'Product category was not found', 422);
  if (!isValidProductTypeSelection(category?.slug, body.typeSlugs)) {
    return apiFail('INVALID_PRODUCT_TYPES', 'One or more product types do not match the selected category', 422);
  }

  // Verify outlet belongs to vendor
  const { data: outlet } = await supabase
    .from('outlets')
    .select('id')
    .eq('id', body.outletId)
    .eq('vendor_id', vendorId)
    .single();
  if (!outlet) return apiFail('INVALID_OUTLET', 'Outlet not found or not owned by this vendor', 400);
  if (!access.access.outletIds.includes(body.outletId)) {
    return apiFail('FORBIDDEN', 'This outlet is outside your assigned scope', 403);
  }

  const finalSlug = body.slug || uniqueSlug(body.name, 'product');

  const moderation = resolveProductModerationState({
    vendorApproved: true,
    categorySlug: category?.slug,
    productType: body.productType,
    requiresBooking: body.requiresBooking,
    submissionMode: body.submissionMode,
    requestedStatus: body.status,
    needsReview: true,
  });

  // Publish only after the product's media, variant and initial stock exist.
  const productInput = {
    vendor_id: vendorId,
    outlet_id: body.outletId,
    category_id: body.categoryId ?? null,
    type_slugs: body.typeSlugs,
    name: body.name,
    slug: finalSlug,
    description: body.description ?? null,
    product_type: body.productType,
    requires_booking: body.requiresBooking,
    ticket_entry_policy: ticketAdmission.value.ticketEntryPolicy,
    ticket_entry_limit: ticketAdmission.value.ticketEntryLimit,
    ticket_validity_days: ticketAdmission.value.ticketValidityDays,
    base_price: body.basePrice,
    cover_url: body.coverUrl || null,
    tags: body.tags ?? null,
    status: 'inactive',
    review_status: moderation.status === 'active' ? 'draft' : moderation.review_status,
    default_capacity: body.requiresBooking ? (body.defaultCapacity ?? null) : null,
    digital_asset_url: body.digitalAssetUrl || null,
    digital_asset_name: body.digitalAssetName || null,
    digital_asset_type: body.digitalAssetType || null,
    digital_asset_size: body.digitalAssetSize ?? null,
  };
  let productResult = await supabase.from('products').insert(productInput).select().single();
  if (isMissingProductTicketAdmissionSchemaError(productResult.error)) {
    if (!isDefaultProductTicketAdmission(ticketAdmission.value)) {
      return apiFail(
        'TICKET_ADMISSION_SCHEMA_REQUIRED',
        'Multi-entry ticket settings are unavailable until this workspace is updated.',
        409,
      );
    }
    const legacyProductInput = { ...productInput };
    Reflect.deleteProperty(legacyProductInput, 'ticket_entry_policy');
    Reflect.deleteProperty(legacyProductInput, 'ticket_entry_limit');
    Reflect.deleteProperty(legacyProductInput, 'ticket_validity_days');
    productResult = await supabase.from('products').insert(legacyProductInput).select().single();
  }
  const { data: product, error: prodErr } = productResult;

  if (isVendorNotApprovedError(prodErr)) return vendorNotApproved();
  if (prodErr) return apiFail('DB_ERROR', 'Unable to create product.', 400);
  if (!product) return apiFail('DB_ERROR', 'Product creation returned no record', 500);

  if (body.gallery?.length) {
    const { error: mediaError } = await supabase.from('media_assets').insert(body.gallery.map((media, index) => ({
      vendor_id: vendorId,
      outlet_id: body.outletId,
      product_id: product.id,
      url: media.url,
      alt_text: media.alt || body.name,
      media_type: 'image',
      sort_order: index,
    })));
    if (mediaError) return failIncompleteProductCreation(supabase, product.id, mediaError.message);
  }

  // Auto-create default variant "Standard"
  const { data: variant, error: variantError } = await supabase.from('product_variants').insert({
    product_id: product.id,
    name: 'Standard',
    price_offset: 0,
    is_default: true,
    is_active: true,
  }).select().single();
  if (variantError || !variant) {
    return failIncompleteProductCreation(supabase, product.id, variantError?.message ?? 'Default product variant was not created');
  }

  // Stock-backed products start with the explicitly configured quantity. A
  // digital product is file-backed and does not need a finite inventory row.
  if (!body.requiresBooking && body.productType !== 'digital' && variant) {
    const { error: inventoryError } = await supabase.from('inventory').insert({
      variant_id: variant.id,
      outlet_id: body.outletId,
      quantity: body.availableStock ?? 0,
      reserved: 0,
      low_stock_threshold: body.lowStockThreshold ?? 5,
    });
    if (inventoryError) return failIncompleteProductCreation(supabase, product.id, inventoryError.message);
  }

  if (moderation.status !== 'active') return apiOk(product, { status: 201 });

  const { data: published, error: publishError } = await supabase.from('products')
    .update(moderation)
    .eq('id', product.id)
    .eq('vendor_id', vendorId)
    .eq('updated_at', product.updated_at)
    .select()
    .maybeSingle();
  if (publishError) return apiFail('DB_ERROR', 'Unable to publish product.', 500);
  if (!published) return apiFail('INVALID_STATE', 'Product changed before publishing. Refresh and try again.', 409);
  revalidateTag('activities', { expire: 0 });
  return apiOk(published, { status: 201 });
}
