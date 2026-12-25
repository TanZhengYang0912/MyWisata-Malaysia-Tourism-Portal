import { z } from 'zod';
import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';
import { createServiceClient } from '@/lib/supabase/service';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { productImageUrl } from '@/lib/storage/product-image';

const querySchema = z.object({
  entityType: z.enum(['outlet', 'product', 'voucher']),
  entityId: databaseUuidSchema,
});

const MEDIA_LIMIT = 12;

// Only what a reviewer needs to judge the submission; contact and payout data stay on the vendor review page.
const DETAIL_SELECT: Record<z.infer<typeof querySchema>['entityType'], string> = {
  product: 'id,updated_at,description,product_type,base_price,requires_booking,default_capacity,ticket_entry_policy,ticket_validity_days,cover_url,tags,digital_asset_name,categories(name),outlets(name),outlet_offers(price,outlets(name)),product_variants(name,price_offset,is_default,is_active,inventory(quantity,reserved))',
  outlet: 'id,updated_at,address,city,state,postcode,phone,operating_hours,wheelchair_accessible,pet_friendly,food_service_modes',
  voucher: 'id,updated_at,code,voucher_type,discount_value,min_spend,max_uses,per_customer_limit,buy_quantity,free_quantity,valid_from,valid_until,redemption_mode,outlets(name),products(name)',
};
const DETAIL_TABLE = { product: 'products', outlet: 'outlets', voucher: 'vouchers' } as const;

export async function GET(request: Request) {
  const auth = await requireStaffPermission('admin.catalogue.review');
  if (auth.response) return auth.response;
  if (!auth.user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return apiFail('VALIDATION_FAILED', 'Invalid review item', 422);
  const { entityType, entityId } = parsed.data;
  const db = createServiceClient();

  const mediaColumn = entityType === 'outlet' ? 'outlet_id' : 'product_id';
  const loadMedia = () => {
    const query = db.from('media_assets').select('url,alt_text').eq(mediaColumn, entityId);
    // Product photos also carry the outlet id, so an outlet's own photos are the ones without a product.
    return (entityType === 'outlet' ? query.is('product_id', null) : query).order('sort_order', { ascending: true }).limit(MEDIA_LIMIT);
  };
  const [detail, media] = await Promise.all([
    db.from(DETAIL_TABLE[entityType]).select(DETAIL_SELECT[entityType]).eq('id', entityId).maybeSingle(),
    entityType === 'voucher' ? { data: [], error: null } : loadMedia(),
  ]);
  if (detail.error || media.error) return apiFail('DB_ERROR', 'Unable to load the submitted content', 500);
  if (!detail.data) return apiFail('NOT_FOUND', 'Review item not found', 404);

  const item = detail.data as unknown as Record<string, unknown> & { cover_url?: string | null };
  const urls = [productImageUrl(item.cover_url), ...(media.data ?? []).map((asset) => productImageUrl(asset.url))];
  return apiOk({ item, images: [...new Set(urls.filter((url): url is string => Boolean(url)))] });
}
