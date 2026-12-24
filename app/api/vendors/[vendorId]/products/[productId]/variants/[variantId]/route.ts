// P2 — Single variant PATCH/DELETE with vendor + outlet scope enforcement.

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { variantUpdateSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendorProductWrite } from '@/lib/vendor-authorization';
import { getScopedProduct } from '@/lib/vendor/product-scope';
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
  if (!scoped.outlet) return apiFail('NOT_FOUND', 'Product not found', 404);

  const { data, error } = await serviceDb.rpc('write_vendor_variant_atomic', {
    p_vendor: vendorId, p_actor: userId, p_outlet: scoped.outlet.id,
    p_product: productId, p_variant: variantId, p_body: change,
  });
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
