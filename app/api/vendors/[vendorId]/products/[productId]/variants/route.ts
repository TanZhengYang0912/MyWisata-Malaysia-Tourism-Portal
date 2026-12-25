// P2 — Member 2: Variant list + create (B2)

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { variantCreateSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendor, authorizeVendorProductWrite } from '@/lib/vendor-authorization';
import { findListingsSoldElsewhere, getScopedProduct, scopeVariantInventory } from '@/lib/vendor/product-scope';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';

interface Props { params: Promise<{ vendorId: string; productId: string }> }

export async function GET(_request: Request, { params }: Props) {
  const { vendorId, productId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { allowSuspended: true });
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  const { data: product } = await getScopedProduct<{ id: string }>(supabase, vendorId, productId, access.access.outletIds, 'id');
  if (!product) return apiFail('NOT_FOUND', 'Product not found', 404);

  const { data, error } = await supabase
    .from('product_variants')
    .select('*, inventory(*)')
    .eq('product_id', productId)
    .order('sort_order');

  if (error) {
    console.error('[variants] list failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to load variants.', 500);
  }
  return apiOk((data ?? []).map((variant) => scopeVariantInventory(variant, access.access.outletIds)));
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId, productId } = await params;
  const access = await authorizeVendorProductWrite(vendorId);
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  // Verify product belongs to vendor
  const { data: product, outlet: productOutlet } = await getScopedProduct<{ id: string; requires_booking: boolean }>(
    supabase,
    vendorId,
    productId,
    access.access.outletIds,
    'id,requires_booking',
  );
  if (!product || !productOutlet) return apiFail('NOT_FOUND', 'Product not found in an assigned outlet', 404);

  const parsed = await parseBody(request, variantCreateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  try {
    const soldElsewhere = await findListingsSoldElsewhere(supabase, [productId], access.access.outletIds);
    if (soldElsewhere.has(productId)) return apiFail('SHARED_LISTING_CONTENT', 'This listing is also sold at other outlets, so its options cannot be changed here. You can still change the stock.', 409);
  } catch {
    return apiFail('DB_ERROR', 'Unable to verify the other outlets', 500);
  }

  const { data: existing, error: existingError } = await supabase.from('product_variants').select('name').eq('product_id', productId).eq('is_active', true);
  if (existingError) return apiFail('DB_ERROR', 'Unable to load variants.', 500);
  if ((existing ?? []).some((variant) => variant.name.trim().toLowerCase() === body.name.toLowerCase())) {
    return apiFail('VARIANT_EXISTS', 'This listing already has a variant with that name', 409);
  }

  const { data, error } = await supabase.rpc('write_vendor_variant_atomic', {
    p_vendor: vendorId, p_actor: access.access.userId, p_outlet: productOutlet.id,
    p_product: productId, p_variant: null, p_body: body,
  });
  if (error?.message === 'vendor_scope_changed') return apiFail('FORBIDDEN', 'Outlet permission changed', 403);
  if (error?.message === 'variant_not_found') return apiFail('NOT_FOUND', 'Product not found', 404);
  if (error?.message === 'invalid_variant_price') return apiFail('VALIDATION_FAILED', 'Final price cannot be negative', 422);
  if (error || !data?.variant) {
    console.error('[variants] create failed:', error?.code);
    return apiFail('DB_ERROR', 'Unable to confirm variant creation. Refresh before retrying.', 503);
  }
  revalidatePublicCatalogue({ activities: true, outlets: true });
  return apiOk(data.variant, { status: 201 });
}
