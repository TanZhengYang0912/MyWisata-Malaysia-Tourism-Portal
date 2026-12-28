import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { priceRuleCreateSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendor, authorizeVendorProductWrite } from '@/lib/vendor-authorization';
import { getScopedProduct, needsOutletChoice } from '@/lib/vendor/product-scope';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';

interface Props { params: Promise<{ vendorId: string; productId: string }> }

export async function GET(_request: Request, { params }: Props) {
  const { vendorId, productId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { allowSuspended: true });
  if (!access.ok) return access.response;
  const { data: product } = await getScopedProduct<{ id: string }>(access.access.serviceDb, vendorId, productId, access.access.outletIds, 'id');
  if (!product) return apiFail('NOT_FOUND', 'Product not found', 404);
  const { data, error } = await access.access.serviceDb.from('price_rules').select('*,outlets(name)').eq('product_id', productId)
    .or(`outlet_id.is.null,outlet_id.in.(${access.access.outletIds.join(',')})`).order('created_at', { ascending: false });
  if (error) {
    console.error('[price-rules] list failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to load pricing rules.', 500);
  }
  return apiOk(data || []);
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId, productId } = await params;
  const access = await authorizeVendorProductWrite(vendorId);
  if (!access.ok) return access.response;
  const parsed = await parseBody(request, priceRuleCreateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const { outletIds } = access.access;
  if (body.outletId && !outletIds.includes(body.outletId)) return apiFail('FORBIDDEN', 'This outlet is outside your assigned scope', 403);
  const { data: product, outlet } = await getScopedProduct<{ id: string }>(access.access.serviceDb, vendorId, productId, outletIds, 'id', body.outletId);
  if (!product || !outlet) return apiFail('NOT_FOUND', 'Product not found', 404);
  if (!body.outletId && needsOutletChoice(product, outletIds)) return apiFail('OUTLET_REQUIRED', 'Choose the outlet this pricing rule is for.', 409);
  const { data, error } = await access.access.serviceDb.from('price_rules').insert({
    product_id: productId,
    // The listing may also be sold at outlets run by other managers, who set their own prices.
    outlet_id: outlet.id,
    rule_type: body.ruleType,
    label: body.label,
    multiplier: body.multiplier ?? null,
    fixed_amount: body.fixedAmount ?? null,
    valid_from: body.validFrom ?? null,
    valid_until: body.validUntil ?? null,
    min_quantity: body.minQuantity ?? null,
    bundle_product_ids: body.bundleProductIds ?? null,
    priority: body.priority ?? 0,
  }).select().single();
  if (error) {
    console.error('[price-rules] create failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to create pricing rule.', 400);
  }
  revalidatePublicCatalogue({ activities: true });
  return apiOk(data, { status: 201 });
}
