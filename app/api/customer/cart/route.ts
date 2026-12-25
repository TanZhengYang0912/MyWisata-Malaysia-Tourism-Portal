import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail } from '@/lib/validation/schemas';
import { cartItemKey, sameStayDetails } from '@/backend/core/helpers';
import { mapCartItem } from '@/backend/domains/commerce';
import { isSameOriginMutation, privateCheckoutJson } from '@/lib/checkout/guest-session';
import { reserveSlidingWindowRateLimit } from '@/lib/rate-limit/sliding-window';
import {
  CART_ITEM_SELECT,
  CART_MAX_ITEMS,
  cartAddBodySchema,
  cartDeleteSchema,
  cartUpdateQuantitySchema,
  cartUpdateStayDetailsSchema,
  repriceCartLineForQuantity,
  resolveCartMutationError,
  validateAndPriceCartAdd,
} from '@/lib/cart/server-validation';

export const dynamic = 'force-dynamic';

type RawCartItemRow = Parameters<typeof mapCartItem>[0];

function relation<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

async function readAuthenticatedCart(
  db: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<{ cartId: string | null; rows: RawCartItemRow[] }> {
  const { data: cart, error: cartError } = await db
    .from('carts')
    .select('id')
    .eq('user_id', userId)
    .maybeSingle();
  if (cartError) throw new Error('cart_lookup_failed');
  if (!cart?.id) return { cartId: null, rows: [] };

  const { data: rows, error: rowsError } = await db
    .from('cart_items')
    .select(CART_ITEM_SELECT)
    .eq('cart_id', cart.id)
    .order('last_added_at', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(CART_MAX_ITEMS);
  if (rowsError) throw new Error('cart_lookup_failed');

  return {
    cartId: cart.id as string,
    rows: (rows ?? []) as unknown as RawCartItemRow[],
  };
}

function mapRows(rows: RawCartItemRow[]) {
  return rows.map((row) => mapCartItem(row)).filter((item) => item.activityId);
}

export async function GET() {
  try {
    const db = await createClient();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

    const { rows } = await readAuthenticatedCart(db, user.id);
    return privateCheckoutJson({ data: { items: mapRows(rows) }, error: null });
  } catch {
    return apiFail('CART_UNAVAILABLE', 'Unable to load cart', 503);
  }
}

async function mutate(request: Request, method: 'POST' | 'PATCH' | 'DELETE') {
  if (!isSameOriginMutation(request)) return apiFail('FORBIDDEN', 'Use the cart form', 403);
  try {
    const db = await createClient();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

    if (!await reserveSlidingWindowRateLimit(`customer-cart:${user.id}`, 120, 900)) {
      return apiFail('RATE_LIMITED', 'Try again later', 429);
    }

    if (method === 'POST') {
      const parsed = cartAddBodySchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return apiFail('VALIDATION_FAILED', 'Choose a valid item', 422);

      const validated = await validateAndPriceCartAdd(db, parsed.data.item);
      if (!validated.ok) return apiFail(validated.code, validated.message, validated.status);

      const idempotencyKey = parsed.data.idempotencyKey;
      const { data: savedCartItemId, error: rpcError } = await createServiceClient().rpc('add_trip_checkout_cart_item', {
        p_user_id: user.id,
        p_request_id: idempotencyKey ?? null,
        p_variant_id: validated.data.variantId,
        p_slot_id: validated.data.slotId,
        p_outlet_id: validated.data.outletId,
        p_qty: validated.data.qty,
        p_nights: validated.data.nights,
        p_unit_price: validated.data.unitPrice,
        p_stay_details: validated.data.stayDetails,
      });
      if (rpcError) {
        if (idempotencyKey && rpcError.message === 'idempotency_key_reused') {
          return apiFail('IDEMPOTENCY_KEY_REUSED', 'Refresh the trip checkout before retrying', 409);
        }
        const mapped = resolveCartMutationError(rpcError);
        return apiFail(mapped.code, mapped.message, mapped.status);
      }

      const { rows } = await readAuthenticatedCart(db, user.id);
      return privateCheckoutJson({
        data: { items: mapRows(rows), cartItemId: savedCartItemId as string },
        error: null,
      });
    }

    const { cartId, rows } = await readAuthenticatedCart(db, user.id);
    if (!cartId) {
      if (method === 'DELETE') return privateCheckoutJson({ data: { items: [] }, error: null });
      return apiFail('NOT_FOUND', 'Cart item not found', 404);
    }

    // Signed-in customers have read-only database access to cart_items, so writes use the service client.
    // cartId comes from the verified user's own cart; every write below must stay scoped to it.
    const writer = createServiceClient();
    let mutationError: { message?: string } | null = null;
    let changed = true;

    if (method === 'DELETE') {
      const rawBody = await request.json().catch(() => null);
      if (rawBody && typeof rawBody === 'object' && 'keys' in rawBody) {
        const parsed = cartDeleteSchema.safeParse(rawBody);
        if (!parsed.success) return apiFail('VALIDATION_FAILED', 'Choose valid cart items to remove', 422);
        const keySet = new Set(parsed.data.keys);
        const idsToDelete = rows.filter((row) => keySet.has(cartItemKey(mapCartItem(row)))).map((row) => row.id);
        if (idsToDelete.length === 0) changed = false;
        else ({ error: mutationError } = await writer.from('cart_items').delete().in('id', idsToDelete).eq('cart_id', cartId));
      } else {
        ({ error: mutationError } = await writer.from('cart_items').delete().eq('cart_id', cartId));
      }
    } else {
      const body = await request.json().catch(() => null);
      const stayUpdate = cartUpdateStayDetailsSchema.safeParse(body);
      if (stayUpdate.success) {
        const row = rows.find((entry) => entry.id === stayUpdate.data.cartItemId);
        if (!row) return apiFail('NOT_FOUND', 'Cart item not found', 404);
        const line = mapCartItem(row);
        const { data: product, error: productError } = await db
          .from('products')
          .select('id,categories(slug)')
          .eq('id', line.activityId)
          .eq('status', 'active')
          .eq('review_status', 'approved')
          .maybeSingle();
        if (productError) return apiFail('CART_UNAVAILABLE', 'Unable to verify item', 503);
        if (relation((product as { categories?: { slug: string } | { slug: string }[] | null } | null)?.categories)?.slug !== 'accommodation') {
          return apiFail('VALIDATION_FAILED', 'Stay details can only be updated for accommodation', 422);
        }
        if (sameStayDetails(line.stayDetails, stayUpdate.data.stayDetails)) {
          changed = false;
        } else {
          ({ error: mutationError } = await writer
            .from('cart_items')
            .update({ stay_details: stayUpdate.data.stayDetails })
            .eq('id', row.id)
            .eq('cart_id', cartId));
        }
      } else {
        const parsed = cartUpdateQuantitySchema.safeParse(body);
        if (!parsed.success) return apiFail('VALIDATION_FAILED', 'Choose a valid quantity', 422);
        const data = parsed.data;
        const row = 'cartItemId' in data
          ? rows.find((entry) => entry.id === data.cartItemId)
          : rows.find((entry) => cartItemKey(mapCartItem(entry)) === data.key);
        if (!row) return apiFail('NOT_FOUND', 'Cart item not found', 404);
        if (data.quantity === Number(row.quantity)) {
          changed = false;
        } else if (data.quantity === 0) {
          ({ error: mutationError } = await writer.from('cart_items').delete().eq('id', row.id).eq('cart_id', cartId));
        } else {
          const mappedRow = mapCartItem(row);
          const cartProductIds = rows.map((entry) => mapCartItem(entry).activityId).filter(Boolean);
          const updatedUnitPrice = await repriceCartLineForQuantity(db, {
            productId: mappedRow.activityId,
            variantId: row.variant_id,
            slotId: row.slot_id,
            outletId: row.outlet_id,
            nights: Number(row.nights ?? 1),
            currentUnitPrice: Number(row.unit_price),
            newQuantity: data.quantity,
            cartProductIds,
          });
          const updateFields = updatedUnitPrice !== null
            ? { quantity: data.quantity, unit_price: updatedUnitPrice }
            : { quantity: data.quantity };
          ({ error: mutationError } = await writer.from('cart_items').update(updateFields).eq('id', row.id).eq('cart_id', cartId));
        }
      }
    }

    if (mutationError) {
      const mapped = resolveCartMutationError(mutationError);
      return apiFail(mapped.code, mapped.message, mapped.status);
    }

    const updatedRows = changed ? (await readAuthenticatedCart(db, user.id)).rows : rows;
    return privateCheckoutJson({ data: { items: mapRows(updatedRows) }, error: null });
  } catch {
    return apiFail('CART_UNAVAILABLE', 'Unable to update cart', 503);
  }
}

export const POST = (request: Request) => mutate(request, 'POST');
export const PATCH = (request: Request) => mutate(request, 'PATCH');
export const DELETE = (request: Request) => mutate(request, 'DELETE');
