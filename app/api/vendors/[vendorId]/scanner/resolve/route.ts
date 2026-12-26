import { z } from "zod";
import { apiFail, apiOk, databaseUuidSchema, parseBody } from "@/lib/validation/schemas";
import { authorizeVendor } from "@/lib/vendor-authorization";
import { getBookingOrderItem } from "@/lib/vendor/booking-scope";
import { signTicketPassToken, verifyTicketPassToken } from "@/lib/tickets/tokens";
import { isTicketEligibleProduct } from "@/lib/tickets/product-ticket-policy";
import { isBeforeCheckInWindow } from "@/lib/tickets/check-in-window";
import { findOrdersWithActiveRefund } from "@/lib/orders/active-refund";
import { verifyVoucherStoreToken } from "@/lib/vouchers/store-token";
import { signFoodFulfilmentToken, verifyFoodFulfilmentToken } from "@/lib/food/food-fulfilment-token";
import { signEventPickupToken, verifyEventPickupToken } from "@/lib/events/event-pickup-token";
import { verifyRetailPickupToken } from "@/lib/orders/retail-pickup-token";
import { signRetailPickupToken } from "@/lib/orders/retail-pickup-token";
import { normalizeRetailPickupCode } from "@/lib/orders/retail-pickup-code";
import { normalizePickupCode } from "@/lib/pickup-code";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";
import { refuseEventPickup } from "@/lib/events/event-pickup-access";
import { log } from "@/lib/log";
import { CustomerPassSigningConfigError, isCustomerPassToken, verifyCustomerPassToken } from "@/lib/customer/my-pass-token";
import { CustomerPassAggregatorError, resolveCustomerPassAtStation } from "@/lib/customer/customer-pass-aggregator";

interface Props { params: Promise<{ vendorId: string }> }

const scanSchema = z.object({
  rawValue: z.string().trim().min(1).max(4_000),
  outletId: databaseUuidSchema.optional(),
  eventLocationId: databaseUuidSchema.optional(),
  pickupDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();

function selectedOutlet(outletId: string | undefined, allowedOutletIds: string[]) {
  const value = outletId ?? (allowedOutletIds.length === 1 ? allowedOutletIds[0] : undefined);
  if (!value) return { ok: false as const, response: apiFail("OUTLET_REQUIRED", "Choose an outlet before scanning", 400) };
  if (!allowedOutletIds.includes(value)) return { ok: false as const, response: apiFail("FORBIDDEN", "This outlet is outside your assigned scope", 403) };
  return { ok: true as const, outletId: value };
}

function parseBookingPayload(rawValue: string) {
  try {
    const url = new URL(rawValue, "http://localhost:3000");
    const match = url.pathname.match(/^\/customer\/bookings\/([^/]+)$/);
    if (!match) return null;
    return { bookingId: decodeURIComponent(match[1]), passToken: url.searchParams.get("t") ?? undefined };
  } catch {
    return null;
  }
}

function parseFoodOrderPayload(rawValue: string) {
  try {
    const url = new URL(rawValue, "http://localhost:3000");
    const match = url.pathname.match(/^\/customer\/orders\/([^/]+)$/);
    const foodToken = url.searchParams.get("food_t");
    if (!match || !foodToken) return null;
    return { orderId: decodeURIComponent(match[1]), foodToken };
  } catch {
    return null;
  }
}

function parseEventPickupPayload(rawValue: string) {
  try {
    const url = new URL(rawValue, "http://localhost:3000");
    const match = url.pathname.match(/^\/customer\/orders\/([^/]+)$/);
    const eventToken = url.searchParams.get("event_t");
    if (!match || !eventToken) return null;
    return { orderId: decodeURIComponent(match[1]), eventToken };
  } catch {
    return null;
  }
}

function parseRetailPickupPayload(rawValue: string) {
  try {
    const url = new URL(rawValue, "http://localhost:3000");
    const match = url.pathname.match(/^\/customer\/orders\/([^/]+)$/);
    const retailToken = url.searchParams.get("retail_t");
    if (!match || !retailToken) return null;
    return { orderId: decodeURIComponent(match[1]), retailToken };
  } catch {
    return null;
  }
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  // Event vendors have no outlets: they can only resolve event pickups below;
  // every other code still requires one of the caller's outlets.
  // Event staff come in here too, limited below to their event's locations.
  const access = await authorizeVendor(vendorId, undefined, { allowEventVendor: true, allowEventStaff: true, allowSuspended: true });
  if (!access.ok) return access.response;

  const { data: authorizedVendor, error: authorizedVendorError } = await access.access.serviceDb.from("vendors")
    .select("id,status,kind").eq("id", vendorId).maybeSingle();
  if (authorizedVendorError) return apiFail("DB_ERROR", "Unable to verify merchant access", 500);
  // Past authorizeVendor, only the owner of a suspended vendor can still be here, to hand over paid orders.
  if (!authorizedVendor || !["approved", "suspended"].includes(authorizedVendor.status)) return apiFail("FORBIDDEN", "This merchant is not available for redemptions", 403);

  const parsed = await parseBody(request, scanSchema);
  if (!parsed.ok) return parsed.response;

  // Event staff only ever scan at one of the stalls they joined. With an
  // event context set, every non-event code already stops at EVENT_CODE_REQUIRED
  // below, and staff have no outlets for the other branches.
  if (access.access.role === "event_staff") {
    if (!parsed.data.eventLocationId || !parsed.data.pickupDate) {
      return apiFail("EVENT_CONTEXT_REQUIRED", "Open event scanning from a reservation at the selected location and date", 409);
    }
    if (!access.access.eventLocationIds.includes(parsed.data.eventLocationId)) {
      return apiFail("FORBIDDEN", "This location is outside your stall", 403);
    }
  }

  if (isCustomerPassToken(parsed.data.rawValue)) {
    try {
      const verification = verifyCustomerPassToken(parsed.data.rawValue);
      if (!verification.valid && verification.expired === true) {
        return apiFail("CUSTOMER_PASS_EXPIRED", "This customer pass has expired. Ask the customer to refresh My Pass.", 409);
      }
      if (!verification.valid) {
        return apiFail("INVALID_CUSTOMER_PASS", "This customer pass code is invalid", 400);
      }

      const customerUserId = verification.payload.userId;
      const hasEventContext = Boolean(parsed.data.eventLocationId || parsed.data.pickupDate);
      if (hasEventContext && parsed.data.outletId) {
        return apiFail("INVALID_SCAN_CONTEXT", "Specify either an outlet or an event pickup context, not both", 400);
      }

      if (hasEventContext) {
        if (access.access.role === "outlet_manager") {
          return apiFail("FORBIDDEN", "Outlet managers cannot scan event pickups", 403);
        }
        if (!parsed.data.eventLocationId || !parsed.data.pickupDate) {
          return apiFail("EVENT_CONTEXT_REQUIRED", "Open event scanning from a reservation at the selected location and date", 409);
        }
        const resolved = await resolveCustomerPassAtStation(access.access.serviceDb, customerUserId, {
          mode: "event",
          vendorId,
          eventLocationId: parsed.data.eventLocationId,
          pickupDate: parsed.data.pickupDate,
        });
        if (resolved.items.length === 0) {
          return apiFail("CUSTOMER_PASS_EMPTY", "No ready items found on this customer pass at this event stall", 404);
        }

        const uniqueOrderIds = [...new Set(resolved.items.filter((item) => item.kind === "event_pickup").map((item) => item.orderId))];
        for (const orderId of uniqueOrderIds) {
          const { error: auditError } = await access.access.serviceDb.from("audit_logs").insert({
            actor_id: access.access.userId,
            action: "event_pickup.scanned",
            entity_type: "order",
            entity_id: orderId,
            after_data: {
              vendor_id: vendorId,
              location_id: parsed.data.eventLocationId,
              pickup_date: parsed.data.pickupDate,
              role: access.access.role,
              source: "customer_pass",
            },
          });
          if (auditError) {
            return apiFail("SCAN_NOT_RECORDED", "This scan could not be recorded. Try again.", 500);
          }
        }
        return apiOk(resolved);
      }

      if (authorizedVendor.kind === "event") {
        return apiFail("EVENT_CONTEXT_REQUIRED", "Open event scanning from a reservation at the selected location and date", 409);
      }

      const outlet = selectedOutlet(parsed.data.outletId, access.access.outletIds);
      if (!outlet.ok) return outlet.response;

      const resolved = await resolveCustomerPassAtStation(access.access.serviceDb, customerUserId, {
        mode: "outlet",
        vendorId,
        outletId: outlet.outletId,
      });
      if (resolved.items.length === 0) {
        return apiFail("CUSTOMER_PASS_EMPTY", "No active tickets, orders, or vouchers found on this customer pass for the selected outlet", 404);
      }
      return apiOk(resolved);
    } catch (error) {
      if (error instanceof CustomerPassSigningConfigError) {
        log("error", "scanner_customer_pass_signing_config_missing", {
          vendorId,
          reason: error.name,
        });
        return apiFail("PASS_CONFIG_UNAVAILABLE", "Unable to verify customer pass right now", 503);
      }
      if (error instanceof CustomerPassAggregatorError) {
        if (error.status >= 500) {
          log("error", "scanner_customer_pass_aggregator_failed", {
            vendorId,
            code: error.code,
            status: error.status,
          });
        }
        return apiFail(error.code, error.message, error.status);
      }
      log("error", "scanner_customer_pass_unexpected_error", {
        vendorId,
        errorName: error instanceof Error ? error.name : "UnknownError",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      return apiFail("DB_ERROR", "Unable to resolve customer pass", 500);
    }
  }

  // Order QR (O- code): what this outlet hands over or admits from one order.
  // The customer chooses the order by showing its QR; other vendors' items never appear.
  const orderCode = normalizePickupCode(parsed.data.rawValue, "order");
  if (orderCode) {
    if (parsed.data.eventLocationId || parsed.data.pickupDate || authorizedVendor.kind === "event") {
      return apiFail("INVALID_SCAN_CONTEXT", "Order QR codes are scanned at an outlet", 400);
    }
    const outlet = selectedOutlet(parsed.data.outletId, access.access.outletIds);
    if (!outlet.ok) return outlet.response;

    const { data: codeRow, error: codeError } = await access.access.serviceDb.from("order_pickup_codes")
      .select("order_id")
      .eq("code", orderCode)
      .maybeSingle();
    if (codeError) return apiFail("DB_ERROR", "Unable to verify this order code", 500);
    if (!codeRow) return apiFail("INVALID_ORDER_CODE", "This order code is invalid", 400);

    const { data: order, error: orderError } = await access.access.serviceDb.from("orders")
      .select("id,display_id,status,user_id")
      .eq("id", codeRow.order_id)
      .maybeSingle();
    if (orderError) return apiFail("DB_ERROR", "Unable to resolve order code.", 500);
    if (!order || !["paid", "completed"].includes(String(order.status).toLowerCase())) {
      return apiFail("ORDER_NOT_PAID", "This order has not been paid", 409);
    }

    try {
      const resolved = await resolveCustomerPassAtStation(access.access.serviceDb, order.user_id ?? null, {
        mode: "outlet",
        vendorId,
        outletId: outlet.outletId,
        orderId: order.id,
      });
      if (resolved.items.length === 0) {
        const refunds = await findOrdersWithActiveRefund(access.access.serviceDb, [order.id]);
        if (refunds.error) return apiFail("DB_ERROR", "Unable to verify the refund status", 500);
        if (refunds.orderIds.has(order.id)) return apiFail("REFUND_ACTIVE", "This order has a refund request, so nothing can be handed over", 409);
        // Same code as My Pass so the scanner treats "all collected" as done, not an error.
        return apiFail("CUSTOMER_PASS_EMPTY", "Nothing in this order is ready to collect at this outlet", 404);
      }
      return apiOk({ ...resolved, orderDisplayId: order.display_id ?? null });
    } catch (error) {
      if (error instanceof CustomerPassAggregatorError) return apiFail(error.code, error.message, error.status, error.details);
      log("error", "scanner_order_pass_unexpected_error", {
        vendorId,
        errorName: error instanceof Error ? error.name : "UnknownError",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      return apiFail("DB_ERROR", "Unable to resolve order code", 500);
    }
  }

  let eventPickup = parseEventPickupPayload(parsed.data.rawValue);
  if (!eventPickup) {
    const shortCode = normalizePickupCode(parsed.data.rawValue, "event");
    if (shortCode) {
      if (!parsed.data.eventLocationId || !parsed.data.pickupDate) {
        return apiFail("EVENT_CONTEXT_REQUIRED", "Open event scanning from a reservation at the selected location and date", 409);
      }

      const { data: codeRow, error: codeError } = await access.access.serviceDb.from("event_pickup_codes")
        .select("order_id,vendor_id,location_id,pickup_date,pickup_slot_id")
        .eq("code", shortCode)
        .maybeSingle();
      if (codeError) return apiFail("DB_ERROR", "Unable to verify this event pickup code", 500);
      if (!codeRow) return apiFail("INVALID_EVENT_PICKUP", "This event pickup code is invalid", 400);
      if (codeRow.vendor_id !== vendorId) return apiFail("FORBIDDEN", "This pickup belongs to another vendor", 403);
      if (codeRow.location_id !== parsed.data.eventLocationId || codeRow.pickup_date !== parsed.data.pickupDate) {
        return apiFail("EVENT_CONTEXT_MISMATCH", "This pickup code belongs to a different event location or date", 409);
      }

      eventPickup = {
        orderId: codeRow.order_id,
        eventToken: signEventPickupToken({
          orderId: codeRow.order_id,
          vendorId: codeRow.vendor_id,
          locationId: codeRow.location_id,
          pickupDate: codeRow.pickup_date,
          ...(codeRow.pickup_slot_id ? { pickupSlotId: codeRow.pickup_slot_id } : {}),
          issuedAt: Date.now(),
        }),
      };
    }
  }
  if (eventPickup) {
    const verification = verifyEventPickupToken(eventPickup.eventToken);
    if (!verification.valid && "expired" in verification) return apiFail("EVENT_PICKUP_EXPIRED", "This pickup code was only valid on its pickup date", 409);
    if (!verification.valid || verification.claims.orderId !== eventPickup.orderId) return apiFail("INVALID_EVENT_PICKUP", "This pickup code is invalid", 400);
    const claims = verification.claims;
    if (claims.vendorId !== vendorId) return apiFail("FORBIDDEN", "This pickup belongs to another vendor", 403);
    if (!parsed.data.eventLocationId || !parsed.data.pickupDate) {
      return apiFail("EVENT_CONTEXT_REQUIRED", "Open event scanning from a reservation at the selected location and date", 409);
    }
    if (claims.locationId !== parsed.data.eventLocationId || claims.pickupDate !== parsed.data.pickupDate) {
      return apiFail("EVENT_CONTEXT_MISMATCH", "This pickup code belongs to a different event location or date", 409);
    }
    const refusal = await refuseEventPickup(access.access, vendorId, claims.locationId);
    if (refusal) return refusal;
    if (claims.pickupDate > getMalaysiaDateInputValue()) return apiFail("EVENT_PICKUP_NOT_YET", `This pickup is for ${claims.pickupDate}`, 409);

    const { data: order, error: orderError } = await access.access.serviceDb.from("orders").select("status,display_id").eq("id", claims.orderId).maybeSingle();
    if (orderError) return apiFail("DB_ERROR", "Unable to resolve order code.", 500);
    if (!order || !["paid", "completed"].includes(String(order.status).toLowerCase())) return apiFail("ORDER_NOT_PAID", "This reservation has not been paid", 409);

    let pickupItemsQuery = access.access.serviceDb.from("order_items")
        .select("id,product_name,variant_name,quantity,fulfil_status,pickup_slot_id,slot_starts_at")
        .eq("order_id", claims.orderId)
        .eq("vendor_id", vendorId)
        .eq("event_location_id", claims.locationId)
        .eq("pickup_date", claims.pickupDate);
    if (claims.pickupSlotId) pickupItemsQuery = pickupItemsQuery.eq("pickup_slot_id", claims.pickupSlotId);
    const [{ data: rows, error: rowsError }, { data: vendor }] = await Promise.all([
      pickupItemsQuery.neq("fulfil_status", "cancelled"),
      access.access.serviceDb.from("vendors").select("name").eq("id", vendorId).maybeSingle(),
    ]);
    if (rowsError) return apiFail("DB_ERROR", "Unable to load order items.", 500);
    const items = ((rows ?? []) as Array<{ id: string; product_name: string; variant_name: string | null; quantity: number; fulfil_status: string; pickup_slot_id: string | null; slot_starts_at: string | null }>)
      .filter((item) => !claims.pickupSlotId || item.pickup_slot_id === claims.pickupSlotId);
    if (items.length === 0) return apiFail("EVENT_PICKUP_NOT_FOUND", "No reservation matches this pickup code", 404);
    if (items.every((item) => item.fulfil_status === "fulfilled")) return apiFail("EVENT_PICKUP_COLLECTED", "This reservation has already been collected", 409);
    const openItems = items.filter((item) => item.fulfil_status !== "fulfilled");
    if (openItems.some((item) => !item.slot_starts_at || !Number.isFinite(new Date(item.slot_starts_at).getTime()))) {
      return apiFail("EVENT_PICKUP_TIME_UNAVAILABLE", "The booked pickup time is unavailable", 409);
    }
    if (openItems.some((item) => new Date(item.slot_starts_at as string).getTime() > Date.now())) {
      return apiFail("EVENT_PICKUP_NOT_YET", "This reservation cannot be collected before its booked time", 409);
    }
    // Every successful lookup is recorded against whoever scanned it. Fail
    // closed: an unrecorded scan does not show the reservation.
    const { error: auditError } = await access.access.serviceDb.from("audit_logs").insert({
      actor_id: access.access.userId,
      action: "event_pickup.scanned",
      entity_type: "order",
      entity_id: claims.orderId,
      after_data: { vendor_id: vendorId, location_id: claims.locationId, pickup_date: claims.pickupDate, role: access.access.role },
    });
    if (auditError) return apiFail("SCAN_NOT_RECORDED", "This scan could not be recorded. Try again.", 500);
    return apiOk({
      kind: "event_pickup",
      orderId: claims.orderId,
      orderReference: order.display_id ?? null,
      eventToken: eventPickup.eventToken,
      vendorName: vendor?.name ?? "",
      pickupDate: claims.pickupDate,
      items: items.map((item) => ({ id: item.id, name: item.product_name, variant: item.variant_name, quantity: item.quantity })),
    });
  }
  if (parsed.data.eventLocationId || parsed.data.pickupDate) {
    return apiFail("EVENT_CODE_REQUIRED", "This reservation station only accepts event pickup codes", 400);
  }

  const outlet = selectedOutlet(parsed.data.outletId, access.access.outletIds);
  if (!outlet.ok) return outlet.response;

  let retailPickup = parseRetailPickupPayload(parsed.data.rawValue);
  if (!retailPickup) {
    const shortCode = normalizeRetailPickupCode(parsed.data.rawValue);
    if (shortCode) {
      const { data: codeRow, error: codeError } = await access.access.serviceDb.from("retail_pickup_codes")
        .select("order_item_id")
        .eq("code", shortCode)
        .maybeSingle();
      if (codeError) return apiFail("DB_ERROR", "Unable to verify this collection code", 500);
      if (!codeRow) return apiFail("INVALID_RETAIL_PICKUP", "This collection code is invalid", 400);

      const { data: item, error: itemError } = await access.access.serviceDb.from("order_items")
        .select("id,order_id,vendor_id,outlet_id")
        .eq("id", codeRow.order_item_id)
        .eq("vendor_id", vendorId)
        .eq("outlet_id", outlet.outletId)
        .maybeSingle();
      if (itemError) return apiFail("DB_ERROR", "Unable to verify this collection code", 500);
      if (!item) return apiFail("FORBIDDEN", "This code is not valid at the selected outlet", 403);

      retailPickup = {
        orderId: item.order_id,
        retailToken: signRetailPickupToken({
          orderId: item.order_id,
          orderItemId: item.id,
          vendorId: item.vendor_id,
          outletId: item.outlet_id,
          issuedAt: Math.floor(Date.now() / 1000),
        }),
      };
    }
  }
  if (retailPickup) {
    const verification = verifyRetailPickupToken(retailPickup.retailToken);
    if (!verification.valid || verification.claims.orderId !== retailPickup.orderId) return apiFail("INVALID_RETAIL_PICKUP", "This collection code is invalid", 400);
    const claims = verification.claims;
    if (claims.vendorId !== vendorId || claims.outletId !== outlet.outletId) return apiFail("FORBIDDEN", "This code is not valid at the selected outlet", 403);
    const [{ data: item, error: itemError }, { data: outletRow, error: outletError }] = await Promise.all([
      access.access.serviceDb.from("order_items")
        .select("id,order_id,vendor_id,outlet_id,product_name,variant_name,quantity,fulfil_status,retail_qr_scanned_at,event_location_id,event_listing_id,slot_starts_at,products(requires_booking,product_type,categories(slug)),orders!inner(status,display_id)")
        .eq("id", claims.orderItemId).eq("order_id", claims.orderId).eq("vendor_id", vendorId).eq("outlet_id", outlet.outletId).maybeSingle(),
      access.access.serviceDb.from("outlets").select("id,name,status,vendor_id").eq("id", outlet.outletId).eq("vendor_id", vendorId).maybeSingle(),
    ]);
    if (itemError || outletError) return apiFail("DB_ERROR", "Unable to verify this collection code", 500);
    if (!item || !outletRow || outletRow.status !== "active") return apiFail("FORBIDDEN", "This collection code is not available at this outlet", 403);
    const product = Array.isArray(item.products) ? item.products[0] : item.products;
    const category = Array.isArray(product?.categories) ? product.categories[0] : product?.categories;
    const order = Array.isArray(item.orders) ? item.orders[0] : item.orders;
    if (category?.slug !== "retail" || product?.requires_booking !== false || product.product_type !== "product"
      || item.event_location_id || item.event_listing_id || item.slot_starts_at) return apiFail("INVALID_RETAIL_PICKUP", "This item does not use retail collection", 400);
    if (!order || !["paid", "completed"].includes(String(order.status).toLowerCase())) return apiFail("ORDER_NOT_PAID", "This order is not available for collection", 409);
    if (item.retail_qr_scanned_at || item.fulfil_status === "fulfilled") return apiFail("RETAIL_PICKUP_COLLECTED", "This item has already been collected", 409);
    if (!["pending", "ready"].includes(item.fulfil_status)) return apiFail("RETAIL_PICKUP_UNAVAILABLE", "This item is not available for collection", 409);
    const { data: refunds, error: refundError } = await access.access.serviceDb.from("refunds")
      .select("status,provider_refund_id,provider_failure_code,provider_failure_message").eq("order_id", claims.orderId);
    if (refundError) return apiFail("DB_ERROR", "Unable to verify this order for collection", 500);
    const refundPaused = (refunds ?? []).some((refund: { status: string; provider_refund_id: string | null; provider_failure_code: string | null; provider_failure_message: string | null }) => {
      const status = refund.status.toLowerCase();
      return ["pending", "approved", "processed"].includes(status) || !["failed", "rejected"].includes(status)
        || Boolean(refund.provider_refund_id || refund.provider_failure_code || refund.provider_failure_message);
    });
    if (refundPaused) return apiFail("RETAIL_PICKUP_REFUND_PAUSED", "Collection is paused while this order is being reviewed", 409);
    const [{ data: vendorRow }, { data: relationOutlet }] = await Promise.all([
      access.access.serviceDb.from("vendors").select("id,name,status").eq("id", vendorId).maybeSingle(),
      access.access.serviceDb.from("outlets").select("id,name,vendor_id").eq("id", item.outlet_id).eq("vendor_id", vendorId).maybeSingle(),
    ]);
    if (!vendorRow?.name || !["approved", "suspended"].includes(vendorRow.status) || !relationOutlet?.name || relationOutlet.vendor_id !== vendorId) {
      return apiFail("MERCHANT_IDENTITY_UNAVAILABLE", "Collection merchant details are unavailable", 409);
    }
    return apiOk({
      kind: "retail_pickup", orderId: claims.orderId, orderReference: order.display_id ?? null, orderItemId: item.id, retailToken: retailPickup.retailToken,
      vendorId, outletId: outlet.outletId, vendorName: vendorRow.name, outletName: relationOutlet.name,
      status: item.fulfil_status, name: item.product_name, variant: item.variant_name, quantity: item.quantity,
    });
  }

  let ticket = parseBookingPayload(parsed.data.rawValue);
  if (!ticket) {
    const shortCode = normalizePickupCode(parsed.data.rawValue, "ticket");
    if (shortCode) {
      const { data: codeRow, error: codeError } = await access.access.serviceDb.from("ticket_pickup_codes")
        .select("ticket_pass_id")
        .eq("code", shortCode)
        .maybeSingle();
      if (codeError) return apiFail("DB_ERROR", "Unable to verify this ticket code", 500);
      if (!codeRow) return apiFail("INVALID_TICKET", "This ticket code is invalid", 400);

      const { data: pass, error: passError } = await access.access.serviceDb.from("ticket_passes")
        .select("id,booking_id,policy,entry_limit,valid_until")
        .eq("id", codeRow.ticket_pass_id)
        .maybeSingle();
      if (passError) return apiFail("DB_ERROR", "Unable to verify this ticket code", 500);
      if (!pass) return apiFail("INVALID_TICKET", "This ticket code is invalid", 400);

      ticket = {
        bookingId: pass.booking_id,
        passToken: signTicketPassToken({
          passId: pass.id,
          bookingId: pass.booking_id,
          outletId: outlet.outletId,
          policy: pass.policy,
          entryLimit: pass.entry_limit,
          issuedAt: Date.now(),
          ...(pass.valid_until ? { exp: Math.floor(new Date(pass.valid_until).getTime() / 1000) } : {}),
        }),
      };
    }
  }
  if (ticket) {
    if (!ticket.passToken) return apiFail("INVALID_TICKET", "This ticket code is invalid", 400);
    const verification = verifyTicketPassToken(ticket.passToken);
    if (!verification.valid || verification.claims?.bookingId !== ticket.bookingId) return apiFail("INVALID_TICKET", "This ticket code is invalid", 400);

    const { data: booking, error } = await access.access.serviceDb
      .from("bookings")
      .select("id,display_id,slot_id,status,users(full_name),order_items(order_id,vendor_id,outlet_id,quantity,product_name,products(requires_booking,product_places(relation_type)),outlets(id,name,vendor_id,vendors!outlets_vendor_id_fkey(id,name))),ticket_passes(id,policy,entry_limit,entries_used,status,valid_from,valid_until)")
      .eq("id", ticket.bookingId)
      .maybeSingle();
    if (error) return apiFail("DB_ERROR", "Failed to verify voucher code", 500);
    if (!booking) return apiFail("NOT_FOUND", "Ticket booking not found", 404);

    const orderItem = getBookingOrderItem(booking.order_items);
    const rawOrderItem = Array.isArray(booking.order_items) ? booking.order_items[0] : booking.order_items;
    const productName = rawOrderItem && typeof rawOrderItem === "object" && "product_name" in rawOrderItem && typeof rawOrderItem.product_name === "string" ? rawOrderItem.product_name : "Ticket";
    const quantity = rawOrderItem && typeof rawOrderItem === "object" && "quantity" in rawOrderItem && Number.isFinite(Number(rawOrderItem.quantity)) ? Number(rawOrderItem.quantity) : 1;
    if (orderItem.vendorId !== vendorId || orderItem.outletId !== outlet.outletId) return apiFail("FORBIDDEN", "This ticket is not valid at the selected outlet", 403);
    const ticketProduct = rawOrderItem && typeof rawOrderItem === "object" && "products" in rawOrderItem ? rawOrderItem.products : null;
    if (!isTicketEligibleProduct(ticketProduct)) return apiFail("INVALID_TICKET", "This product does not use ticket admission", 409);
    const pass = Array.isArray(booking.ticket_passes) ? booking.ticket_passes[0] : booking.ticket_passes;
    if (!rawOrderItem || typeof rawOrderItem !== "object" || !("order_id" in rawOrderItem) || typeof rawOrderItem.order_id !== "string") return apiFail("INVALID_TICKET", "This ticket has no associated order", 400);
    const { data: order, error: orderError } = await access.access.serviceDb.from("orders").select("status").eq("id", rawOrderItem.order_id).maybeSingle();
    if (orderError) return apiFail("DB_ERROR", "Unable to resolve order code.", 500);
    if (!order || !["paid", "completed"].includes(String(order.status).toLowerCase())) return apiFail("ORDER_NOT_PAID", "This ticket is not active because its order is unpaid", 409);
    const refunds = await findOrdersWithActiveRefund(access.access.serviceDb, [rawOrderItem.order_id]);
    if (refunds.error) return apiFail("DB_ERROR", "Unable to verify the refund status", 500);
    if (refunds.orderIds.has(rawOrderItem.order_id)) return apiFail("REFUND_ACTIVE", "This order has a refund request, so its ticket cannot be admitted", 409);
    const slotId = booking.slot_id;
    let startsAt: string | null = null;
    if (typeof slotId === "string" && slotId) {
      const { data: slot, error: slotError } = await access.access.serviceDb
        .from("booking_slots")
        .select("starts_at")
        .eq("id", slotId)
        .maybeSingle();
      if (slotError) return apiFail("DB_ERROR", "Unable to load pickup slot.", 500);
      if (!slot?.starts_at || !Number.isFinite(new Date(slot.starts_at).getTime())) {
        return apiFail("BOOKING_SLOT_UNAVAILABLE", "The booked time is no longer available", 409);
      }
      if (isBeforeCheckInWindow(slot.starts_at)) {
        return apiFail("TICKET_NOT_YET_VALID", "Check-in opens 1 hour before the booked time", 409, { startsAt: slot.starts_at });
      }
      startsAt = slot.starts_at;
    }
    if (!pass?.id || verification.claims?.passId !== pass.id || verification.claims?.outletId !== outlet.outletId) return apiFail("INVALID_TICKET", "This code does not match the ticket pass or outlet", 400);
    if (pass.status === "fully_redeemed" || pass.entries_used >= pass.entry_limit) return apiFail("TICKET_FULLY_REDEEMED", "This ticket has no entries remaining", 409);
    if (pass.status !== "active") return apiFail("TICKET_UNAVAILABLE", "This ticket pass is not active", 409);
    if (!["confirmed", "in_use"].includes(String(booking.status))) return apiFail("INVALID_STATE", `Booking is ${booking.status}, cannot check in`, 409);
    if (pass.valid_from && new Date(pass.valid_from).getTime() > Date.now()) return apiFail("TICKET_NOT_YET_VALID", "This ticket is not valid yet", 409);
    if (pass.valid_until && new Date(pass.valid_until).getTime() < Date.now()) return apiFail("TICKET_EXPIRED", "This ticket has expired", 409);
    const ticketOutlet = rawOrderItem && typeof rawOrderItem === "object" && "outlets" in rawOrderItem
      ? (Array.isArray(rawOrderItem.outlets) ? rawOrderItem.outlets[0] : rawOrderItem.outlets)
      : null;
    const ticketVendor = ticketOutlet && "vendors" in ticketOutlet
      ? (Array.isArray(ticketOutlet.vendors) ? ticketOutlet.vendors[0] : ticketOutlet.vendors)
      : null;
    if (!ticketOutlet?.name || !ticketVendor?.name || ticketOutlet.id !== outlet.outletId || ticketOutlet.vendor_id !== vendorId || ticketVendor.id !== vendorId) return apiFail("MERCHANT_IDENTITY_UNAVAILABLE", "Ticket merchant identity is unavailable", 409);
    const customer = Array.isArray(booking.users) ? booking.users[0] : booking.users;
    return apiOk({ kind: "ticket", bookingId: ticket.bookingId, bookingReference: booking.display_id ?? null, customerName: customer?.full_name ?? null, startsAt, passToken: ticket.passToken, outletId: outlet.outletId, outletName: ticketOutlet.name, vendorName: ticketVendor.name, status: booking.status, productName, quantity, pass: { ...pass, remaining: Math.max(0, pass.entry_limit - pass.entries_used) } });
  }

  let foodOrder = parseFoodOrderPayload(parsed.data.rawValue);
  if (!foodOrder) {
    const shortCode = normalizePickupCode(parsed.data.rawValue, "food");
    if (shortCode) {
      const { data: codeRow, error: codeError } = await access.access.serviceDb.from("food_pickup_codes")
        .select("order_id,outlet_id")
        .eq("code", shortCode)
        .maybeSingle();
      if (codeError) return apiFail("DB_ERROR", "Unable to verify this food pickup code", 500);
      if (!codeRow) return apiFail("INVALID_FOOD_ORDER", "This food pickup code is invalid", 400);

      foodOrder = {
        orderId: codeRow.order_id,
        foodToken: signFoodFulfilmentToken({ orderId: codeRow.order_id, outletId: codeRow.outlet_id, issuedAt: Date.now() }),
      };
    }
  }
  if (foodOrder) {
    const verification = verifyFoodFulfilmentToken(foodOrder.foodToken);
    if (!verification.valid || verification.claims?.orderId !== foodOrder.orderId || verification.claims.outletId !== outlet.outletId) {
      return apiFail("INVALID_FOOD_ORDER", "This food order code is invalid for the selected outlet", 400);
    }
    const { data: order, error: orderError } = await access.access.serviceDb.from("orders")
      .select("id,status,display_id")
      .eq("id", foodOrder.orderId)
      .maybeSingle();
    if (orderError) return apiFail("DB_ERROR", "Unable to resolve order code.", 500);
    if (!order || !["paid", "completed"].includes(String(order.status).toLowerCase())) return apiFail("ORDER_NOT_PAID", "This food order has not been paid", 409);

    const { data: rows, error: rowsError } = await access.access.serviceDb.from("order_items")
      .select("id,product_name,variant_name,quantity,food_fulfilment_mode,food_qr_scanned_at,fulfil_status,vendor_id,outlet_id,products(categories(slug)),outlets(id,name,vendor_id,vendors!outlets_vendor_id_fkey(id,name))")
      .eq("order_id", foodOrder.orderId)
      .eq("vendor_id", vendorId)
      .eq("outlet_id", outlet.outletId);
    if (rowsError) return apiFail("DB_ERROR", "Unable to load order items.", 500);
    const foodRows = (rows ?? []).filter((row: { fulfil_status: string; products: { categories: { slug: string } | { slug: string }[] | null } | { categories: { slug: string } | { slug: string }[] | null }[] | null }) => {
      const product = Array.isArray(row.products) ? row.products[0] : row.products;
      const category = Array.isArray(product?.categories) ? product.categories[0] : product?.categories;
      return category?.slug === "food" && row.fulfil_status !== "cancelled";
    });
    if (foodRows.length === 0) return apiFail("FOOD_ORDER_NOT_FOUND", "No food items belong to this order at the selected outlet", 404);
    if (foodRows.some((row: { food_fulfilment_mode: string | null }) => !["dine_in", "takeaway"].includes(row.food_fulfilment_mode ?? ""))) return apiFail("FOOD_ORDER_UNAVAILABLE", "This food order has no valid service mode", 409);
    if (foodRows.some((row: { food_qr_scanned_at: string | null }) => row.food_qr_scanned_at) || foodRows.every((row: { fulfil_status: string }) => row.fulfil_status === "fulfilled")) return apiFail("FOOD_ORDER_FULFILLED", "This food order has already been scanned", 409);
    const modes = [...new Set(foodRows.map((row: { food_fulfilment_mode: string }) => row.food_fulfilment_mode))];
    if (modes.length !== 1) return apiFail("FOOD_ORDER_INCONSISTENT", "Food items at this outlet have different service modes", 409);
    const firstFoodRow = foodRows[0] as { vendor_id: string; outlet_id: string; outlets?: { id: string; name: string; vendor_id: string; vendors?: { id: string; name: string } | { id: string; name: string }[] | null } | { id: string; name: string; vendor_id: string; vendors?: { id: string; name: string } | { id: string; name: string }[] | null }[] | null };
    const foodOutlet = Array.isArray(firstFoodRow.outlets) ? firstFoodRow.outlets[0] : firstFoodRow.outlets;
    const foodVendor = Array.isArray(foodOutlet?.vendors) ? foodOutlet.vendors[0] : foodOutlet?.vendors;
    if (!foodOutlet?.name || !foodVendor?.name || foodOutlet.id !== firstFoodRow.outlet_id || foodOutlet.vendor_id !== vendorId || foodVendor.id !== vendorId) return apiFail("MERCHANT_IDENTITY_UNAVAILABLE", "Food order merchant identity is unavailable", 409);
    return apiOk({
      kind: "food_order",
      orderId: foodOrder.orderId,
      orderReference: order.display_id ?? null,
      foodToken: foodOrder.foodToken,
      outletId: outlet.outletId,
      outletName: foodOutlet.name,
      vendorName: foodVendor.name,
      mode: modes[0],
      items: foodRows.map((row: { id: string; product_name: string; variant_name: string | null; quantity: number }) => ({ id: row.id, name: row.product_name, variant: row.variant_name, quantity: row.quantity })),
    });
  }

  const voucherToken = verifyVoucherStoreToken(parsed.data.rawValue);
  if (!voucherToken.valid || !voucherToken.payload) {
    // The short code is the same for every customer; only the QR says who is redeeming it.
    const { data: namedVoucher } = await access.access.serviceDb.from("vouchers").select("id").eq("vendor_id", vendorId).eq("code", parsed.data.rawValue.trim().toUpperCase()).limit(1).maybeSingle();
    if (namedVoucher) return apiFail("VOUCHER_QR_REQUIRED", "Ask the customer to open this voucher and show its QR code", 409);
  }
  if (!voucherToken.valid || !voucherToken.payload) return apiFail("INVALID_CODE", "This code is not a valid MYLawatan voucher or ticket", 400);
  if (authorizedVendor.status !== "approved") return apiFail("FORBIDDEN", "This merchant is not available for redemptions", 403);
  const claims = voucherToken.payload;
  if (claims.outletId && claims.outletId !== outlet.outletId) return apiFail("FORBIDDEN", "This voucher is not valid at the selected outlet", 403);

  const [{ data: claim, error: claimError }, { data: voucher, error: voucherError }] = await Promise.all([
    access.access.serviceDb.from("customer_voucher_claims").select("id,status,voucher_id,expires_at").eq("id", claims.claimId).eq("voucher_id", claims.voucherId).maybeSingle(),
    access.access.serviceDb.from("vouchers").select("id,vendor_id,outlet_id,code,name,voucher_type,discount_value,valid_from,valid_until,redemption_mode,is_active,review_status,outlets(id,name,vendor_id,status),vendors(id,name,status)").eq("id", claims.voucherId).eq("vendor_id", vendorId).maybeSingle(),
  ]);
  if (claimError || voucherError) {
    console.error("[scanner/resolve] voucher lookup failed:", (claimError ?? voucherError)?.message);
    return apiFail("DB_ERROR", "Unable to resolve code", 500);
  }
  if (!claim || claim.status !== "claimed") return apiFail("VOUCHER_UNAVAILABLE", "This voucher has already been used or is unavailable", 409);
  if (claim.expires_at && new Date(claim.expires_at).getTime() < Date.now()) {
    return apiFail("VOUCHER_EXPIRED", "This claimed voucher has expired", 409);
  }
  if (!voucher) return apiFail("NOT_FOUND", "Voucher not found", 404);
  if (voucher.outlet_id && voucher.outlet_id !== outlet.outletId) return apiFail("FORBIDDEN", "This voucher is not valid at the selected outlet", 403);
  if (!voucher.is_active || voucher.review_status !== "approved" || !["in_store", "both"].includes(voucher.redemption_mode)) return apiFail("VOUCHER_UNAVAILABLE", "This voucher cannot be redeemed in store", 409);
  if (voucher.valid_from && new Date(voucher.valid_from).getTime() > Date.now()) {
    return apiFail("VOUCHER_NOT_STARTED", "This voucher is not active yet", 409);
  }
  if (voucher.valid_until && new Date(voucher.valid_until).getTime() < Date.now()) {
    return apiFail("VOUCHER_EXPIRED", "This voucher has expired", 409);
  }

  const outletRelation = Array.isArray(voucher.outlets) ? voucher.outlets[0] : voucher.outlets;
  const vendorRelation = Array.isArray(voucher.vendors) ? voucher.vendors[0] : voucher.vendors;
  const { data: selectedOutletRow, error: selectedOutletError } = await access.access.serviceDb.from("outlets").select("id,name,vendor_id,status").eq("id", outlet.outletId).eq("vendor_id", vendorId).maybeSingle();
  if (selectedOutletError) {
    console.error("[scanner/resolve] selected outlet lookup failed:", selectedOutletError.message);
    return apiFail("DB_ERROR", "Unable to resolve outlet", 500);
  }
  if (selectedOutletRow && selectedOutletRow.status && selectedOutletRow.status !== "active") {
    return apiFail("FORBIDDEN", "This outlet is not active for voucher redemptions", 403);
  }
  if (!vendorRelation?.name || vendorRelation.id !== vendorId || (voucher.outlet_id && (!outletRelation?.name || outletRelation.id !== voucher.outlet_id || outletRelation.vendor_id !== vendorId)) || selectedOutletRow?.id !== outlet.outletId || selectedOutletRow.vendor_id !== vendorId || !selectedOutletRow.name) return apiFail("MERCHANT_IDENTITY_UNAVAILABLE", "Voucher merchant identity is unavailable", 409);
  return apiOk({ kind: "voucher", claimId: claim.id, voucherId: voucher.id, outletId: outlet.outletId, code: voucher.code, name: voucher.name, voucherType: voucher.voucher_type, discountValue: voucher.discount_value, validUntil: voucher.valid_until, redemptionMode: voucher.redemption_mode, vendorName: vendorRelation.name, outletName: outletRelation?.name ?? selectedOutletRow?.name });
}
