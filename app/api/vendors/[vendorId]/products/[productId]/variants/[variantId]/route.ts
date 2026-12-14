// P2 — Single variant PATCH/DELETE with vendor + outlet scope enforcement.

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { variantUpdateSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendorProductWrite } from '@/lib/vendor-authorization';
import { getScopedProduct, scopeVariantInventory } from '@/lib/vendor/product-scope';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';

interface Props { params: Promise<{ vendorId: string; productId: string; variantId: string }> }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function scopedProduct(serviceDb: any, vendorId: string, productId: string, outletIds: string[]) {
  return getScopedProduct<{ id: string; outlet_id: string | null; requires_booking: boolean; review_status: string | null }>(
    serviceDb,
    vendorId,
    productId,
    outletIds,
    'id,outlet_id,requires_booking,review_status',
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function refreshStockStatus(serviceDb: any, vendorId: string, productId: string) {
  const { data: variants } = await serviceDb
    .from('product_variants')
    .select('id,is_active,inventory(quantity,reserved)')
    .eq('product_id', productId);
  const available = (variants || []).some((variant: { is_active?: boolean; inventory?: Array<{ quantity?: number | string | null; reserved?: number | string | null }> | null }) =>
    Boolean(variant.is_active)
    && (variant.inventory || []).some((row) => Number(row.quantity || 0) - Number(row.reserved || 0) > 0)
  );
  const { data: product } = await serviceDb.from('products').select('requires_booking,review_status').eq('id', productId).eq('vendor_id', vendorId).maybeSingle();
  if (!product?.requires_booking) {
    await serviceDb
      .from('products')
      .update({ status: available && product.review_status === 'approved' ? 'active' : 'inactive' })
      .eq('id', productId)
      .eq('vendor_id', vendorId);
  }
}

export async function PATCH(request: Request, { params }: Props) {
  const { vendorId, productId, variantId } = await params;
  const access = await authorizeVendorProductWrite(vendorId);
  if (!access.ok) return access.response;
  const serviceDb = access.access.serviceDb;

  const scoped = await scopedProduct(serviceDb, vendorId, productId, access.access.outletIds);
  const product = scoped.data;
  const productOutlet = scoped.outlet;
  if (!product || !productOutlet) return apiFail('NOT_FOUND', 'Product not found in an assigned outlet', 404);
  const { data: variant } = await serviceDb.from('product_variants').select('id').eq('id', variantId).eq('product_id', productId).maybeSingle();
  if (!variant) return apiFail('NOT_FOUND', 'Variant not found', 404);

  const parsed = await parseBody(request, variantUpdateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const variantUpdate: Record<string, unknown> = {};
  if (body.name !== undefined) variantUpdate.name = body.name;
  if (body.priceOffset !== undefined) variantUpdate.price_offset = body.priceOffset;
  if (body.sku !== undefined) variantUpdate.sku = body.sku;
  if (body.isActive !== undefined) variantUpdate.is_active = body.isActive;

  if (body.isDefault) {
    await serviceDb.from('product_variants').update({ is_default: false }).eq('product_id', productId);
    variantUpdate.is_default = true;
  }

  if (Object.keys(variantUpdate).length) {
    const { error } = await serviceDb.from('product_variants').update(variantUpdate).eq('id', variantId).eq('product_id', productId);
    if (error) {
      console.error('[variants] update failed:', error.message);
      return apiFail('DB_ERROR', 'Unable to update variant.', 500);
    }
  }

  if (body.quantity !== undefined) {
    // Atomically enforce reserved <= new quantity and optional inventory version / reservation checks
    // in the same UPDATE statement so concurrent checkout holds cannot be invalidated.
    let invUpdateQuery = serviceDb
      .from('inventory')
      .update({ quantity: body.quantity, updated_at: new Date().toISOString() })
      .eq('variant_id', variantId)
      .eq('outlet_id', productOutlet.id)
      .lte('reserved', body.quantity);

    if (body.expectedUpdatedAt) {
      invUpdateQuery = invUpdateQuery.eq('updated_at', body.expectedUpdatedAt);
    }
    if (body.expectedReserved !== undefined) {
      invUpdateQuery = invUpdateQuery.eq('reserved', body.expectedReserved);
    }

    const { data: updatedInventory, error: invUpdateError } = await invUpdateQuery
      .select('variant_id,outlet_id,quantity,reserved,updated_at')
      .maybeSingle();
    if (invUpdateError) {
      console.error('[variants] inventory update failed:', invUpdateError.message);
      return apiFail('DB_ERROR', 'Unable to update inventory.', 500);
    }

    if (!updatedInventory) {
      const { data: currentInventory, error: currentReadError } = await serviceDb
        .from('inventory')
        .select('quantity,reserved,updated_at')
        .eq('variant_id', variantId)
        .eq('outlet_id', productOutlet.id)
        .maybeSingle();
      if (currentReadError) {
        console.error('[variants] inventory read failed:', currentReadError.message);
        return apiFail('DB_ERROR', 'Unable to verify inventory.', 500);
      }

      if (currentInventory) {
        const currentReserved = Number(currentInventory.reserved || 0);
        const message = currentReserved > body.quantity
          ? `Cannot set stock to ${body.quantity} while ${currentReserved} unit(s) are reserved for active checkouts.`
          : 'Stock changed while you were editing. Refresh and try again.';
        return apiFail('INVENTORY_CONFLICT', message, 409, {
          currentQuantity: Number(currentInventory.quantity || 0),
          currentReserved,
          currentUpdatedAt: currentInventory.updated_at ?? null,
        });
      }

      if (body.expectedUpdatedAt || (body.expectedReserved !== undefined && body.expectedReserved > 0)) {
        return apiFail('INVENTORY_CONFLICT', 'Stock changed while you were editing. Refresh and try again.', 409);
      }

      const { error: insertError } = await serviceDb
        .from('inventory')
        .insert({ variant_id: variantId, outlet_id: productOutlet.id, quantity: body.quantity, reserved: 0 });
      if (insertError?.code === '23505') {
        return apiFail('INVENTORY_CONFLICT', 'Stock was initialized concurrently. Refresh and try again.', 409);
      }
      if (insertError) {
        console.error('[variants] inventory insert failed:', insertError.message);
        return apiFail('DB_ERROR', 'Unable to initialize inventory.', 500);
      }
    }

    await refreshStockStatus(serviceDb, vendorId, productId);
  } else if (body.isActive !== undefined) {
    await refreshStockStatus(serviceDb, vendorId, productId);
  }

  const { data: updated, error } = await serviceDb.from('product_variants').select('*, inventory(*)').eq('id', variantId).single();
  if (error) {
    console.error('[variants] reload failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to load updated variant.', 500);
  }
  revalidatePublicCatalogue({ activities: true, outlets: true });
  return apiOk(updated ? scopeVariantInventory(updated, access.access.outletIds) : updated);
}

export async function DELETE(_request: Request, { params }: Props) {
  const { vendorId, productId, variantId } = await params;
  const access = await authorizeVendorProductWrite(vendorId);
  if (!access.ok) return access.response;
  const serviceDb = access.access.serviceDb;
  const { data: product } = await scopedProduct(serviceDb, vendorId, productId, access.access.outletIds);
  if (!product) return apiFail('NOT_FOUND', 'Product not found', 404);

  const { error } = await serviceDb.from('product_variants').update({ is_active: false }).eq('id', variantId).eq('product_id', productId);
  if (error) {
    console.error('[variants] delete failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to deactivate variant.', 500);
  }
  await refreshStockStatus(serviceDb, vendorId, productId);
  revalidatePublicCatalogue({ activities: true, outlets: true });
  return apiOk({ id: variantId, is_active: false });
}
