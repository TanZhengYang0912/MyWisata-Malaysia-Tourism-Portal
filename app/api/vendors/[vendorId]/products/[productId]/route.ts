// P2 — Member 2: Single product GET/PATCH/DELETE (B2)

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { OWNER_LISTING_FIELDS, productUpdateSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendor, authorizeVendorProductWrite } from '@/lib/vendor-authorization';
import { revalidateTag } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveProductModerationState } from '@/lib/vendor/moderation-policy';
import { BOOKING_UNSUPPORTED_MESSAGE, canProductKeepPrice, canProductRequireBooking, normalizeProductTags, PRICE_REQUIRED_MESSAGE } from '@/lib/vendor/product-form-helpers';
import { findListingsSoldElsewhere, getScopedProduct } from '@/lib/vendor/product-scope';
import { isValidProductTypeSelection } from '@/lib/vendor/taxonomy';
import { productImageUrl } from '@/lib/storage/product-image';
import { scheduleProductTranslation } from '@/lib/content-translations/worker';
import {
  DEFAULT_PRODUCT_TICKET_ADMISSION,
  isDefaultProductTicketAdmission,
  isMissingProductTicketAdmissionSchemaError,
  resolveProductTicketAdmission,
  type TicketEntryPolicy,
} from '@/lib/tickets/product-ticket-policy';

interface Props { params: Promise<{ vendorId: string; productId: string }> }
type StockVariant = { is_active: boolean; inventory?: { outlet_id?: string; quantity?: number | null; reserved?: number | null }[] };

async function hasSellableStock(serviceDb: SupabaseClient, productId: string) {
  const { data: variants, error } = await serviceDb.from('product_variants').select('is_active,inventory(quantity,reserved)').eq('product_id', productId);
  if (error) throw error;
  return ((variants || []) as StockVariant[]).some((variant) => variant.is_active && (variant.inventory ?? []).some((row) => Number(row.quantity || 0) - Number(row.reserved || 0) > 0));
}

async function refreshStockStatus(serviceDb: SupabaseClient, vendorId: string, productId: string) {
  const { data: product } = await serviceDb.from('products').select('requires_booking,product_type,review_status,status').eq('id', productId).eq('vendor_id', vendorId).maybeSingle();
  if (!product || product.requires_booking || product.product_type === 'digital') return;
  const available = await hasSellableStock(serviceDb, productId);
  const status = available && product.review_status === 'approved' ? 'active' : 'inactive';
  if (status === product.status || product.status === 'archived') return product.status;
  const { error } = await serviceDb.from('products').update({ status }).eq('id', productId).eq('vendor_id', vendorId)
    .eq('status', product.status).eq('review_status', product.review_status);
  if (error) throw error;
  return status;
}

export async function GET(_request: Request, { params }: Props) {
  const { vendorId, productId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { allowSuspended: true });
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  const { data, error } = await getScopedProduct(supabase, vendorId, productId, access.access.outletIds, `
    *,
    outlets(name, city),
    categories(name, slug),
    product_variants(*, inventory(*)),
    media_assets(id,url,alt_text,sort_order),
    booking_slots(*)
  `);

  if (error || !data) return apiFail('NOT_FOUND', 'Product not found', 404);
  return apiOk(data);
}

const SHARED_LISTING_MESSAGE = 'This listing is also sold at other outlets. To stop selling it here, set the stock to 0 or cancel its time slots.';

const SHARED_LISTING_CONTENT_MESSAGE = 'This listing is also sold at other outlets, so only its price and stock can be changed here.';

export async function PATCH(request: Request, { params }: Props) {
  const { vendorId, productId } = await params;
  const access = await authorizeVendorProductWrite(vendorId, { allowOwnerContent: true });
  if (!access.ok) return access.response;

  type ProductSnapshot = {
    [key: string]: unknown;
    id: string;
    outlet_id: string | null;
    requires_booking: boolean;
    product_type: string;
    ticket_entry_policy: TicketEntryPolicy | null;
    ticket_entry_limit: number | null;
    ticket_validity_days: number | null;
    category_id: string | null;
    categories: { slug: string } | { slug: string }[] | null;
    type_slugs: string[] | null;
    status: string;
    review_status: string;
    reviewed_by: string | null;
    updated_at: string;
  };
  const snapshotFields = 'id,outlet_id,requires_booking,product_type,category_id,categories(slug),type_slugs,status,review_status,reviewed_by,updated_at,name,description,base_price,cover_url,tags,default_capacity,digital_asset_url,digital_asset_name,digital_asset_type,digital_asset_size';
  const scopedTicketProduct = await getScopedProduct<ProductSnapshot>(
    access.access.serviceDb,
    vendorId,
    productId,
    access.access.outletIds,
    `${snapshotFields},ticket_entry_policy,ticket_entry_limit,ticket_validity_days`,
  );
  let existingProduct = scopedTicketProduct.data;
  let productOutlet = scopedTicketProduct.outlet;
  let isLegacyTicketSchema = false;
  if (!existingProduct && isMissingProductTicketAdmissionSchemaError(scopedTicketProduct.error)) {
    const legacyProduct = await getScopedProduct<ProductSnapshot>(
      access.access.serviceDb,
      vendorId,
      productId,
      access.access.outletIds,
      snapshotFields,
    );
    existingProduct = legacyProduct.data
      ? {
          ...legacyProduct.data,
          ticket_entry_limit: DEFAULT_PRODUCT_TICKET_ADMISSION.ticketEntryLimit,
          ticket_entry_policy: DEFAULT_PRODUCT_TICKET_ADMISSION.ticketEntryPolicy,
          ticket_validity_days: DEFAULT_PRODUCT_TICKET_ADMISSION.ticketValidityDays,
        }
      : null;
    productOutlet = legacyProduct.outlet;
    isLegacyTicketSchema = true;
  }
  if (!existingProduct || !productOutlet) return apiFail('NOT_FOUND', 'Product not found in an assigned outlet', 404);

  const parsed = await parseBody(request, productUpdateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  // Bringing back a listing that was never approved returns it to the shop's list; it still cannot go on sale.
  if (body.status === 'active' && existingProduct.status === 'archived' && existingProduct.review_status !== 'approved') {
    body.status = 'inactive';
  }

  const isOwner = access.access.isOwner;
  if (isOwner) {
    const hasManagerField = Object.entries(body).some(([key, value]) => value !== undefined
      && !(OWNER_LISTING_FIELDS as readonly string[]).includes(key));
    if (hasManagerField) {
      return apiFail('OWNER_CONTENT_ONLY', 'Owners can change listing content only. Price, stock, options, booking and status are managed by Outlet Managers.', 403);
    }
    if (existingProduct.status === 'archived' || existingProduct.review_status === 'draft') {
      return apiFail('OWNER_LISTING_LOCKED', 'Draft and archived listings can only be changed by an Outlet Manager.', 409);
    }
  }

  if (body.basePrice !== undefined && !canProductKeepPrice(body.basePrice, existingProduct.base_price)) {
    return apiFail('INVALID_PRICE', PRICE_REQUIRED_MESSAGE, 422);
  }

  if ((body.status === 'archived' || body.status === 'inactive') && existingProduct.status === 'active') {
    try {
      const soldElsewhere = await findListingsSoldElsewhere(access.access.serviceDb, [productId], access.access.outletIds);
      if (soldElsewhere.has(productId)) return apiFail('SHARED_LISTING', SHARED_LISTING_MESSAGE, 409);
    } catch {
      return apiFail('DB_ERROR', 'Unable to verify the other outlets', 500);
    }
  }

  const effectiveProductType = body.productType ?? existingProduct.product_type;
  const effectiveRequiresBooking = body.requiresBooking ?? existingProduct.requires_booking;
  if (effectiveRequiresBooking && typeof effectiveProductType === 'string' && !canProductRequireBooking(effectiveProductType)) {
    return apiFail('INVALID_BOOKING_CONFIG', BOOKING_UNSUPPORTED_MESSAGE, 400);
  }

  const currentCategory = Array.isArray(existingProduct.categories) ? existingProduct.categories[0] : existingProduct.categories;
  let categorySlug = currentCategory?.slug;
  if (body.categoryId !== undefined && body.categoryId !== existingProduct.category_id) {
    const { data: category, error: categoryError } = await access.access.serviceDb
      .from('categories').select('slug').eq('id', body.categoryId).maybeSingle();
    if (categoryError) return apiFail('DB_ERROR', 'Unable to verify product category.', 500);
    if (!category) return apiFail('INVALID_CATEGORY', 'Product category was not found', 422);
    categorySlug = category.slug;
  }
  if ((body.typeSlugs !== undefined || body.categoryId !== undefined)
    && !isValidProductTypeSelection(categorySlug, body.typeSlugs ?? existingProduct.type_slugs ?? [])) {
    return apiFail('INVALID_PRODUCT_TYPES', 'One or more product types do not match the selected category', 422);
  }

  const ticketAdmission = resolveProductTicketAdmission({
    requiresBooking: body.requiresBooking ?? existingProduct.requires_booking,
    ticketEntryPolicy: body.ticketEntryPolicy ?? existingProduct.ticket_entry_policy,
    ticketEntryLimit: body.ticketEntryLimit ?? existingProduct.ticket_entry_limit,
    ticketValidityDays: body.ticketValidityDays ?? existingProduct.ticket_validity_days,
  });
  if (!ticketAdmission.ok) return apiFail('INVALID_TICKET_ADMISSION', ticketAdmission.message, 400);

  const updateData: Record<string, unknown> = {};
  const ticketAdmissionChanged = ['requiresBooking', 'ticketEntryPolicy', 'ticketEntryLimit', 'ticketValidityDays'].some((key) => body[key as keyof typeof body] !== undefined);
  if (body.name !== undefined) updateData.name = body.name;
  if (body.description !== undefined) updateData.description = body.description || null;
  if (body.productType !== undefined) updateData.product_type = body.productType;
  if (body.requiresBooking !== undefined) updateData.requires_booking = body.requiresBooking;
  if (ticketAdmissionChanged) {
    if (isLegacyTicketSchema && !isDefaultProductTicketAdmission(ticketAdmission.value)) {
      return apiFail(
        'TICKET_ADMISSION_SCHEMA_REQUIRED',
        'Multi-entry ticket settings are unavailable until this workspace is updated.',
        409,
      );
    }
    if (!isLegacyTicketSchema) {
      updateData.ticket_entry_policy = ticketAdmission.value.ticketEntryPolicy;
      updateData.ticket_entry_limit = ticketAdmission.value.ticketEntryLimit;
      updateData.ticket_validity_days = ticketAdmission.value.ticketValidityDays;
    }
  }
  if (body.basePrice !== undefined) updateData.base_price = body.basePrice;
  if (body.categoryId !== undefined) updateData.category_id = body.categoryId;
  if (body.typeSlugs !== undefined) updateData.type_slugs = body.typeSlugs;
  if (body.coverUrl !== undefined) updateData.cover_url = body.coverUrl || null;
  if (body.tags !== undefined) updateData.tags = normalizeProductTags(body.tags);
  if (body.status !== undefined) updateData.status = body.status;
  if (body.defaultCapacity !== undefined) updateData.default_capacity = effectiveRequiresBooking ? body.defaultCapacity : null;
  if (body.digitalAssetUrl !== undefined) updateData.digital_asset_url = body.digitalAssetUrl || null;
  if (body.digitalAssetName !== undefined) updateData.digital_asset_name = body.digitalAssetName || null;
  if (body.digitalAssetType !== undefined) updateData.digital_asset_type = body.digitalAssetType || null;
  if (body.digitalAssetSize !== undefined) updateData.digital_asset_size = body.digitalAssetSize ?? null;
  for (const [key, value] of Object.entries(updateData)) {
    const previous = existingProduct[key];
    const unchanged = Array.isArray(value)
      ? JSON.stringify(value) === JSON.stringify(key === 'tags' ? normalizeProductTags(previous) : previous ?? [])
      // Older covers are stored as a path; the form sends the same picture as a full address.
      : Object.is(previous, value) || (key === 'cover_url' && typeof previous === 'string' && productImageUrl(previous) === value);
    if (unchanged) delete updateData[key];
  }

  const db = access.access.serviceDb;
  const stockProductType = body.productType ?? existingProduct.product_type;
  const requiresBooking = body.requiresBooking ?? existingProduct.requires_booking;
  const editsStock = (body.availableStock !== undefined || body.lowStockThreshold !== undefined)
    && !requiresBooking && stockProductType !== 'digital';
  type InventorySnapshot = { quantity: number; reserved: number; low_stock_threshold: number | null };
  let inventoryVariant: { id: string } | null = null;
  let existingInventory: InventorySnapshot | null = null;
  // A listing switched off while any option still had stock was hidden on purpose; restocking must not republish it.
  let wasHiddenByVendor = false;
  if (editsStock) {
    // Read and check stock before anything is written, so a stale form saves nothing.
    const { data: variant, error: variantError } = await db
      .from('product_variants')
      .select('id')
      .eq('product_id', productId)
      .eq('is_default', true)
      .eq('is_active', true)
      .maybeSingle();
    if (variantError) return apiFail('DB_ERROR', 'Unable to load product stock variant.', 500);
    inventoryVariant = variant;
    if (inventoryVariant) {
      const { data: inventory, error: inventoryReadError } = await db
        .from('inventory')
        .select('quantity,reserved,low_stock_threshold')
        .eq('variant_id', inventoryVariant.id)
        .eq('outlet_id', productOutlet.id)
        .maybeSingle();
      if (inventoryReadError) return apiFail('DB_ERROR', 'Unable to load product inventory.', 500);
      existingInventory = inventory;
    }
    if (!existingInventory && body.availableStock === undefined) {
      return apiFail('INVENTORY_SETUP_REQUIRED', 'Enter the actual stock quantity before configuring inventory.', 400);
    }
    if (existingProduct.status === 'inactive') {
      try {
        wasHiddenByVendor = await hasSellableStock(db, productId);
      } catch {
        return apiFail('DB_ERROR', 'Unable to load product stock.', 500);
      }
    }
    const currentAvailable = existingInventory ? Math.max(0, existingInventory.quantity - existingInventory.reserved) : undefined;
    if (body.availableStock !== undefined && body.expectedAvailableStock !== undefined
      && currentAvailable !== undefined && currentAvailable !== body.expectedAvailableStock) {
      return apiFail('INVENTORY_CONFLICT', `Stock changed to ${currentAvailable} while you were editing. Refresh and try again.`, 409, { currentAvailable });
    }
  }
  const newMedia: Array<{ vendor_id: string; outlet_id: string | null; product_id: string; url: string; alt_text: string; media_type: string; sort_order: number }> = [];
  if (body.gallery?.length) {
    const { data: existingMedia, error: mediaReadError } = await db.from('media_assets').select('url').eq('product_id', productId);
    if (mediaReadError) return apiFail('DB_ERROR', 'Unable to load product gallery.', 500);
    const existingUrls = new Set((existingMedia ?? []).map((media) => media.url));
    for (const media of body.gallery) {
      if (existingUrls.has(media.url)) continue;
      existingUrls.add(media.url);
      newMedia.push({
        vendor_id: vendorId,
        outlet_id: existingProduct.outlet_id,
        product_id: productId,
        url: media.url,
        alt_text: media.alt || body.name || 'Product image',
        media_type: 'image',
        sort_order: (existingMedia?.length ?? 0) + newMedia.length,
      });
    }
  }

  // Price and stock belong to each outlet. Everything else is one listing for all of them.
  const changesSharedListing = newMedia.length > 0 || Object.keys(updateData).some((key) => !['status', 'base_price'].includes(key));
  if (changesSharedListing) {
    try {
      const soldElsewhere = await findListingsSoldElsewhere(db, [productId], access.access.outletIds);
      if (soldElsewhere.has(productId)) return apiFail('SHARED_LISTING_CONTENT', SHARED_LISTING_CONTENT_MESSAGE, 409);
    } catch {
      return apiFail('DB_ERROR', 'Unable to verify the other outlets', 500);
    }
  }

  const needsReview = newMedia.length > 0
    || Object.keys(updateData).some((key) => !['status', 'base_price', 'type_slugs', 'default_capacity'].includes(key))
    || (body.submissionMode === 'review' && existingProduct.review_status === 'draft');
  if (needsReview || body.submissionMode === 'draft' || updateData.status !== undefined) {
    if (!needsReview && body.submissionMode !== 'draft' && body.status === 'active' && existingProduct.review_status !== 'approved') {
      return apiFail('INVALID_STATE', 'Product must be approved before activation', 409);
    }
    const state = resolveProductModerationState({
      // Writes here require an approved vendor. An owner's edit never gets the fast track that approves
      // an unapproved listing: it stays in review and off sale, whatever the new category.
      vendorApproved: !isOwner || existingProduct.review_status === 'approved',
      categorySlug,
      productType: body.productType ?? existingProduct.product_type,
      requiresBooking: body.requiresBooking ?? existingProduct.requires_booking,
      submissionMode: body.submissionMode,
      currentReviewStatus: existingProduct.review_status,
      currentStatus: existingProduct.status,
      requestedStatus: body.status ?? (existingProduct.status === 'archived' ? 'archived' : undefined),
      hasPriorAdminDecision: Boolean(existingProduct.reviewed_by),
      needsReview,
    });
    if (state.status === existingProduct.status) {
      delete updateData.status;
    } else {
      updateData.status = state.status;
    }
    if (state.review_status === existingProduct.review_status) {
      delete updateData.review_status;
    } else {
      updateData.review_status = state.review_status;
    }
  }

  // Customers pay the outlet's own price for a shared product, so that is the price to change.
  const isSharedProduct = existingProduct.outlet_id === null;
  const nextOfferPrice = isSharedProduct && updateData.base_price !== undefined ? Number(updateData.base_price) : undefined;
  if (nextOfferPrice !== undefined) {
    const { count, error: offerCountError } = await db.from('outlet_offers')
      .select('id', { count: 'exact', head: true }).eq('product_id', productId);
    if (offerCountError || count === null) return apiFail('DB_ERROR', 'Unable to load outlet prices.', 500);
    // Other outlets keep their price, so the catalogue default only follows when this is the only outlet.
    if (count > 1) delete updateData.base_price;
  }

  let data: Record<string, unknown> = existingProduct;
  let didWrite = false;
  if (Object.keys(updateData).length) {
    const { data: updated, error } = await db.from('products')
      .update(updateData)
      .eq('id', productId)
      .eq('vendor_id', vendorId)
      .eq('updated_at', existingProduct.updated_at)
      .select()
      .maybeSingle();
    if (error) return apiFail('DB_ERROR', 'Failed to update product', 500);
    if (!updated) return apiFail('INVALID_STATE', 'Product changed. Refresh and try again.', 409);
    data = updated;
    didWrite = true;
  }

  try {
    if (nextOfferPrice !== undefined) {
      const { data: offer, error: offerError } = await db.from('outlet_offers')
        .update({ price: nextOfferPrice })
        .eq('product_id', productId)
        .eq('outlet_id', productOutlet.id)
        .select('id')
        .maybeSingle();
      if (offerError || !offer) return apiFail('DB_ERROR', 'Unable to update the outlet price.', 500);
      didWrite = true;
      data = { ...data, base_price: nextOfferPrice };
    }

    if (newMedia.length) {
      const { error: mediaError } = await db.from('media_assets').insert(newMedia);
      if (mediaError) return apiFail('DB_ERROR', 'Unable to save product gallery.', 500);
      didWrite = true;
    }

    if (editsStock) {
      if (!inventoryVariant) {
        const { data: createdVariant, error: createVariantError } = await db
          .from('product_variants')
          .insert({ product_id: productId, name: 'Standard', price_offset: 0, is_default: true, is_active: true })
          .select('id')
          .single();
        if (createVariantError || !createdVariant) return apiFail('DB_ERROR', 'Unable to create the default stock variant.', 500);
        inventoryVariant = createdVariant;
        didWrite = true;
      }

      // Vendors enter what is available to sell; units held by open checkouts stay on top of it.
      const nextQuantity = body.availableStock === undefined ? undefined : body.availableStock + (existingInventory?.reserved ?? 0);
      const quantityChanged = nextQuantity !== undefined && existingInventory?.quantity !== nextQuantity;
      const thresholdChanged = body.lowStockThreshold !== undefined && existingInventory?.low_stock_threshold !== body.lowStockThreshold;
      if (quantityChanged || thresholdChanged) {
        if (existingInventory) {
          let inventoryUpdate = db.from('inventory').update({
            ...(quantityChanged ? { quantity: nextQuantity, updated_at: new Date().toISOString() } : {}),
            ...(thresholdChanged ? { low_stock_threshold: body.lowStockThreshold } : {}),
          }).eq('variant_id', inventoryVariant!.id).eq('outlet_id', productOutlet.id);
          if (quantityChanged) {
            // Only write over the exact stock that was checked; a sale in between must not be undone.
            inventoryUpdate = inventoryUpdate.eq('quantity', existingInventory.quantity).eq('reserved', existingInventory.reserved);
          }
          const { data: written, error: inventoryError } = await inventoryUpdate.select('id').maybeSingle();
          if (inventoryError) return apiFail('DB_ERROR', 'Unable to update product inventory.', 500);
          if (!written) return apiFail('INVENTORY_CONFLICT', 'Stock changed while you were editing. Other changes were saved; refresh and set the stock again.', 409);
        } else {
          const { error: inventoryError } = await db.from('inventory').insert({
            variant_id: inventoryVariant!.id,
            outlet_id: productOutlet.id,
            quantity: nextQuantity,
            reserved: 0,
            low_stock_threshold: body.lowStockThreshold ?? 5,
          });
          if (inventoryError?.code === '23505') return apiFail('INVALID_STATE', 'Stock was configured concurrently. Refresh and try again.', 409);
          if (inventoryError) return apiFail('DB_ERROR', 'Unable to update product inventory.', 500);
        }
        didWrite = true;
      }
      if (quantityChanged && !wasHiddenByVendor && body.status !== 'inactive' && body.submissionMode !== 'draft') {
        try {
          const stockStatus = await refreshStockStatus(db, vendorId, productId);
          if (stockStatus) data = { ...data, status: stockStatus };
        } catch {
          return apiFail('DB_ERROR', 'Unable to refresh product stock status', 500);
        }
      }
    }

    if ((body.name !== undefined || body.description !== undefined) && data?.status === 'active' && data?.review_status === 'approved') {
      scheduleProductTranslation(productId);
    }

    return apiOk(data);
  } finally {
    if (didWrite) {
      revalidateTag('activities', { expire: 0 });
      // The public event list shows product names and images.
      revalidateTag('promotions', { expire: 0 });
    }
  }
}

export async function DELETE(_request: Request, { params }: Props) {
  const { vendorId, productId } = await params;
  const access = await authorizeVendorProductWrite(vendorId);
  if (!access.ok) return access.response;

  const { data: existingProduct } = await getScopedProduct<{ id: string }>(
    access.access.serviceDb,
    vendorId,
    productId,
    access.access.outletIds,
    'id',
  );
  if (!existingProduct) return apiFail('NOT_FOUND', 'Product not found', 404);

  try {
    const soldElsewhere = await findListingsSoldElsewhere(access.access.serviceDb, [productId], access.access.outletIds);
    if (soldElsewhere.has(productId)) return apiFail('SHARED_LISTING', SHARED_LISTING_MESSAGE, 409);
  } catch {
    return apiFail('DB_ERROR', 'Unable to verify the other outlets', 500);
  }

  // Soft delete
  const { error } = await access.access.serviceDb
    .from('products')
    .update({ status: 'archived' })
    .eq('id', productId)
    .eq('vendor_id', vendorId);

  if (error) return apiFail('DB_ERROR', 'Failed to archive product', 500);
  revalidateTag('activities', { expire: 0 });
  return apiOk({ id: productId, status: 'archived' });
}
