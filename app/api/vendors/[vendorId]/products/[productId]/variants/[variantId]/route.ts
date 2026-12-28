// P2 — Single variant PATCH/DELETE with vendor + outlet scope enforcement.

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { variantUpdateSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendorProductWrite } from '@/lib/vendor-authorization';
import { getScopedProduct, isListingSoldElsewhere, needsOutletChoice } from '@/lib/vendor/product-scope';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';

interface Props { params: Promise<{ vendorId: string; productId: string; variantId: string }> }

async function writeVariant(request: Request, { params }: Props, deactivate: boolean) {
  const { vendorId, productId, variantId } = await params;
  const access = await authorizeVendorProductWrite(vendorId);
  if (!access.ok) return access.response;
  const { serviceDb, outletIds, userId } = access.access;
  const parsed = deactivate
    ? { ok: true as const, data: { isActive: false } }
    : await parseBody(request, variantUpdateSchema);
  if (!parsed.ok) return parsed.response;
  const { outletId, ...change } = { outletId: undefined, ...parsed.data };
  if (outletId && !outletIds.includes(outletId)) return apiFail('FORBIDDEN', 'This outlet is outside your assigned scope', 403);

  const scoped = await getScopedProduct<{ id: string }>(serviceDb, vendorId, productId, outletId ? [outletId] : outletIds, 'id,outlet_id');
  if (scoped.error) return apiFail('DB_ERROR', 'Could not verify product scope', 503);
  if (!scoped.outlet || !scoped.data) return apiFail('NOT_FOUND', 'Product not found', 404);
  if (!outletId && 'quantity' in change && change.quantity !== undefined && needsOutletChoice(scoped.data, outletIds)) {
    return apiFail('OUTLET_REQUIRED', 'Choose the outlet whose stock you are changing.', 409);
  }

  // Only the stock belongs to one outlet; name, price step and on/off are the same everywhere.
  if (['name', 'priceOffset', 'isDefault', 'sku', 'isActive'].some((field) => (change as Record<string, unknown>)[field] !== undefined)) {
    try {
      if (await isListingSoldElsewhere(serviceDb, productId, outletIds)) return apiFail('SHARED_LISTING_CONTENT', 'This listing is also sold at other outlets, so its options cannot be changed here. You can still change the stock.', 409);
    } catch {
      return apiFail('DB_ERROR', 'Unable to verify the other outlets', 500);
    }
  }

  const isArchiving = 'isActive' in change && change.isActive === false;
  let nextDefaultId: string | null = null;
  if (isArchiving) {
    const { data: others, error: othersError } = await serviceDb.from('product_variants')
      .select('id,is_default').eq('product_id', productId).eq('is_active', true).neq('id', variantId).order('sort_order').order('created_at');
    if (othersError) return apiFail('DB_ERROR', 'Could not load the other variants', 503);
    // Customers buy a variant, so a listing always keeps one.
    if (!others?.length) return apiFail('LAST_VARIANT', 'A listing needs at least one variant. Archive the listing instead.', 409);
    if (!others.some((variant) => variant.is_default)) nextDefaultId = others[0].id;
  }

  if (('isActive' in change && change.isActive === true) || ('name' in change && change.name)) {
    const { data: siblings, error: siblingsError } = await serviceDb.from('product_variants').select('id,name,is_active').eq('product_id', productId);
    if (siblingsError) return apiFail('DB_ERROR', 'Could not load the other variants', 503);
    const target = siblings?.find((variant) => variant.id === variantId);
    const nextName = (('name' in change ? change.name : undefined) ?? target?.name ?? '').trim().toLowerCase();
    if (nextName && siblings?.some((variant) => variant.id !== variantId && variant.is_active && variant.name.trim().toLowerCase() === nextName)) {
      return apiFail('VARIANT_EXISTS', 'This listing already has a variant with that name', 409);
    }
  }

  const write = (targetId: string, body: Record<string, unknown>) => serviceDb.rpc('write_vendor_variant_atomic', {
    p_vendor: vendorId, p_actor: userId, p_outlet: scoped.outlet!.id,
    p_product: productId, p_variant: targetId, p_body: body,
  });
  // The default moves first: if archiving then fails, the listing still has a valid default.
  if (nextDefaultId) {
    const { error: defaultError } = await write(nextDefaultId, { isDefault: true });
    if (defaultError) return apiFail('DB_ERROR', 'Could not move the default variant', 503);
  }
  const { data, error } = await write(variantId, change);
  if (error?.message === 'vendor_scope_changed') return apiFail('FORBIDDEN', 'Outlet permission changed', 403);
  if (error?.message === 'variant_not_found') return apiFail('NOT_FOUND', 'Variant not found', 404);
  if (error?.message === 'invalid_variant_price') return apiFail('VALIDATION_FAILED', 'Final price cannot be negative', 422);
  if (error?.message === 'invalid_variant_quantity') return apiFail('VALIDATION_FAILED', 'Invalid stock for this product', 422);
  if (error?.code === '23505' || (!error && data?.conflict)) {
    return apiFail('INVENTORY_CONFLICT', 'Stock changed while you were editing. Refresh and try again.', 409, data?.conflict);
  }
  if (error || !data?.variant) {
    console.error('[variants] transaction failed:', error?.code);
    return apiFail('DB_ERROR', 'Unable to confirm variant changes. Refresh before retrying.', 503);
  }
  if (data.changed) revalidatePublicCatalogue({ activities: true, outlets: true });
  return apiOk(deactivate ? { id: variantId, is_active: false } : data.variant);
}

export async function PATCH(request: Request, props: Props) {
  return writeVariant(request, props, false);
}

export async function DELETE(request: Request, props: Props) {
  return writeVariant(request, props, true);
}
