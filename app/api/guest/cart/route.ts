import { createServiceClient } from "@/lib/supabase/service";
import { apiFail } from "@/lib/validation/schemas";
import { cartItemKey, sameStayDetails } from "@/backend/core/helpers";
import { mapCartItem } from "@/backend/domains/commerce";
import { guestPrivateResponse, isSameOriginMutation, readGuestJson, reserveGuestRateLimit, resolveGuestSession } from "@/lib/checkout/guest-session";
import {
  CART_ITEM_SELECT,
  CART_MAX_ITEMS,
  cartAddBodySchema,
  cartUpdateQuantitySchema,
  cartUpdateStayDetailsSchema,
  repriceCartLineForQuantity,
  resolveCartMutationError,
  validateAndPriceCartAdd,
} from "@/lib/cart/server-validation";

async function cartContext(request: Request, create = false) {
  const guest = await resolveGuestSession(request);
  if (!guest) return null;
  const db = createServiceClient();
  if (create) {
    const { error } = await db.from("carts").upsert({ guest_subject_id: guest.guestSubjectId }, { onConflict: "guest_subject_id", ignoreDuplicates: true });
    if (error) throw new Error("Guest cart unavailable");
  }
  const { data: cart, error } = await db.from("carts").select("id").eq("guest_subject_id", guest.guestSubjectId).maybeSingle();
  if (error) throw new Error("Guest cart unavailable");
  return { db, cartId: cart?.id as string | undefined, guestSubjectId: guest.guestSubjectId };
}

async function rows(ctx: NonNullable<Awaited<ReturnType<typeof cartContext>>>) {
  if (!ctx.cartId) return [];
  const { data, error } = await ctx.db
    .from("cart_items")
    .select(CART_ITEM_SELECT)
    .eq("cart_id", ctx.cartId)
    .order("last_added_at", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(CART_MAX_ITEMS);
  if (error) throw new Error("Guest cart unavailable");
  return data ?? [];
}

function relation<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

export async function GET(request: Request) {
  try {
    const ctx = await cartContext(request);
    return guestPrivateResponse({ items: ctx ? (await rows(ctx)).map((row) => mapCartItem(row as unknown as Parameters<typeof mapCartItem>[0])) : [] });
  } catch { return apiFail("GUEST_CART_UNAVAILABLE", "Unable to load cart", 503); }
}

async function mutate(request: Request, method: "POST" | "PATCH" | "DELETE") {
  if (!isSameOriginMutation(request)) return apiFail("FORBIDDEN", "Use the cart form", 403);
  try {
    const ctx = await cartContext(request, method === "POST");
    if (!ctx?.cartId) return apiFail("GUEST_SESSION_REQUIRED", "Refresh your guest cart", 401);
    if (!await reserveGuestRateLimit(`cart:${ctx.guestSubjectId}`, 120, 900)) return apiFail("RATE_LIMITED", "Try again later", 429);

    let error: { message?: string } | null = null;
    let changed = true;

    if (method === "POST") {
      const parsed = cartAddBodySchema.safeParse(await readGuestJson(request));
      if (!parsed.success) return apiFail("VALIDATION_FAILED", "Choose a valid item", 422);
      const validated = await validateAndPriceCartAdd(ctx.db, parsed.data.item);
      if (!validated.ok) return apiFail(validated.code, validated.message, validated.status);

      ({ error } = await ctx.db.rpc("upsert_guest_cart_item", {
        p_guest_subject_id: ctx.guestSubjectId,
        p_variant_id: validated.data.variantId,
        p_slot_id: validated.data.slotId,
        p_outlet_id: validated.data.outletId,
        p_qty: validated.data.qty,
        p_nights: validated.data.nights,
        p_unit_price: validated.data.unitPrice,
        p_stay_details: validated.data.stayDetails,
      }));
    } else {
      const current = await rows(ctx);
      if (method === "DELETE") {
        ({ error } = await ctx.db.from("cart_items").delete().eq("cart_id", ctx.cartId));
      } else {
        const body = await readGuestJson(request);
        const stayUpdate = cartUpdateStayDetailsSchema.safeParse(body);
        if (stayUpdate.success) {
          const row = current.find((entry) => entry.id === stayUpdate.data.cartItemId);
          if (!row) return apiFail("NOT_FOUND", "Cart item not found", 404);
          const line = mapCartItem(row as unknown as Parameters<typeof mapCartItem>[0]);
          const { data: product } = await ctx.db.from("products").select("id,categories(slug)").eq("id", line.activityId).eq("status", "active").eq("review_status", "approved").maybeSingle();
          if (relation((product as { categories?: { slug: string } | { slug: string }[] | null } | null)?.categories)?.slug !== "accommodation") {
            return apiFail("VALIDATION_FAILED", "Stay details can only be updated for accommodation", 422);
          }
          if (sameStayDetails(line.stayDetails, stayUpdate.data.stayDetails)) changed = false;
          else ({ error } = await ctx.db.from("cart_items").update({ stay_details: stayUpdate.data.stayDetails }).eq("id", row.id).eq("cart_id", ctx.cartId));
        } else {
          const parsed = cartUpdateQuantitySchema.safeParse(body);
          if (!parsed.success) return apiFail("VALIDATION_FAILED", "Choose a valid quantity", 422);
          const data = parsed.data;
          const row = "cartItemId" in data
            ? current.find((entry) => entry.id === data.cartItemId)
            : current.find((entry) => cartItemKey(mapCartItem(entry as unknown as Parameters<typeof mapCartItem>[0])) === data.key);
          if (!row) return apiFail("NOT_FOUND", "Cart item not found", 404);
          if (data.quantity === Number(row.quantity)) changed = false;
          else if (data.quantity === 0) {
            ({ error } = await ctx.db.from("cart_items").delete().eq("id", row.id).eq("cart_id", ctx.cartId));
          } else {
            const mappedRow = mapCartItem(row as unknown as Parameters<typeof mapCartItem>[0]);
            const cartProductIds = current.map((entry) => mapCartItem(entry as unknown as Parameters<typeof mapCartItem>[0]).activityId).filter(Boolean);
            const updatedUnitPrice = await repriceCartLineForQuantity(ctx.db, {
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
            ({ error } = await ctx.db.from("cart_items").update(updateFields).eq("id", row.id).eq("cart_id", ctx.cartId));
          }
        }
      }
      if (!error && !changed) {
        return guestPrivateResponse({ items: current.map((row) => mapCartItem(row as unknown as Parameters<typeof mapCartItem>[0])) });
      }
    }

    if (error) {
      const mapped = resolveCartMutationError(error, "GUEST_CART_UNAVAILABLE", "Unable to update cart");
      return apiFail(mapped.code, mapped.message, mapped.status);
    }
    return guestPrivateResponse({ items: (await rows(ctx)).map((row) => mapCartItem(row as unknown as Parameters<typeof mapCartItem>[0])) });
  } catch { return apiFail("GUEST_CART_UNAVAILABLE", "Unable to update cart", 503); }
}

export const POST = (request: Request) => mutate(request, "POST");
export const PATCH = (request: Request) => mutate(request, "PATCH");
export const DELETE = (request: Request) => mutate(request, "DELETE");
