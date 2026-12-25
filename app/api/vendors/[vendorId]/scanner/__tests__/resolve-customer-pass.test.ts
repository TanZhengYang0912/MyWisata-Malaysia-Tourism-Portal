import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCustomerPassToken, issueCustomerPassToken } from "@/lib/customer/my-pass-token";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";
import { verifyEventPickupToken } from "@/lib/events/event-pickup-token";
import { verifyFoodFulfilmentToken } from "@/lib/food/food-fulfilment-token";
import { verifyRetailPickupToken } from "@/lib/orders/retail-pickup-token";
import { verifyTicketPassToken } from "@/lib/tickets/tokens";
import { verifyVoucherStoreToken } from "@/lib/vouchers/store-token";

const customerUserId = "11111111-1111-4111-8111-111111111111";
const staffUserId = "99999999-9999-4999-8999-999999999999";
const vendorId = "bbbbbbbb-2222-4ccc-8ddd-000000000003";
const outletId = "cccccccc-dddd-4eee-8fff-111111111111";
const otherOutletId = "cccccccc-dddd-4eee-8fff-222222222222";
const eventLocationId = "eeeeeeee-1111-4222-8333-444444444444";
const otherEventLocationId = "eeeeeeee-1111-4222-8333-555555555555";
const pickupSlotId = "55555555-5555-4555-8555-555555555555";
const orderIdA = "20000000-0000-4000-8000-000000000001";
const orderIdB = "20000000-0000-4000-8000-000000000002";
const orderIdC = "20000000-0000-4000-8000-000000000003";
const orderIdRefunded = "20000000-0000-4000-8000-000000000004";
const retailOrderItemId = "20000000-0000-4000-8000-000000000099";
const passSecret = "resolve-customer-pass-test-secret";
const ticketSecret = "ticket-signing-secret-at-least-32-chars";
const foodSecret = "food-signing-secret-at-least-32-chars";
const retailSecret = "retail-pickup-signing-secret-at-least-32-chars";
const eventSecret = "event-pickup-signing-secret-at-least-32-chars";
const voucherSecret = "voucher-store-signing-secret-at-least-32-chars";

const mocks = vi.hoisted(() => ({
  authorizeVendor: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/lib/vendor-authorization", () => ({
  authorizeVendor: mocks.authorizeVendor,
}));

import { POST } from "../resolve/route";

function query(data: unknown, error: { message: string } | null = null) {
  const result = Promise.resolve({ data, error });
  const builder: Record<string, unknown> = {};
  for (const key of ["select", "eq", "in", "neq"]) {
    builder[key] = vi.fn(() => builder);
  }
  builder.maybeSingle = vi.fn(() => result);
  builder.insert = vi.fn(() => result);
  builder.then = result.then.bind(result);
  return builder;
}

async function resolveScan(body: Record<string, unknown>) {
  return POST(
    new Request(`http://localhost/api/vendors/${vendorId}/scanner/resolve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ vendorId }) },
  );
}

describe("POST /api/vendors/[vendorId]/scanner/resolve — unified customer pass", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", passSecret);
    vi.stubEnv("TICKET_QR_SECRET", ticketSecret);
    vi.stubEnv("FOOD_ORDER_QR_SECRET", foodSecret);
    vi.stubEnv("RETAIL_PICKUP_QR_SECRET", retailSecret);
    vi.stubEnv("EVENT_PICKUP_QR_SECRET", eventSecret);
    vi.stubEnv("VOUCHER_STORE_TOKEN_SECRET", voucherSecret);

    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: {
        userId: staffUserId,
        role: "vendor_owner",
        outletIds: [outletId],
        eventLocationIds: [eventLocationId],
        serviceDb: { from: mocks.from },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 409 CUSTOMER_PASS_EXPIRED for an expired pass token", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Sunway Lagoon", status: "approved", kind: "standard" });
      return query(null);
    });

    const nowSeconds = Math.floor(Date.now() / 1000);
    const expiredToken = issueCustomerPassToken(customerUserId, { nowSeconds: nowSeconds - 120, secret: passSecret }).token;
    const response = await resolveScan({ rawValue: expiredToken, outletId });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "CUSTOMER_PASS_EXPIRED" } });
  });

  it("returns 400 INVALID_CUSTOMER_PASS for a tampered pass token", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Sunway Lagoon", status: "approved", kind: "standard" });
      return query(null);
    });

    const token = issueCustomerPassToken(customerUserId, { secret: passSecret }).token;
    const tampered = `${token.slice(0, -3)}xxx`;
    const response = await resolveScan({ rawValue: tampered, outletId });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "INVALID_CUSTOMER_PASS" } });
  });

  it("blocks resolving a customer pass at an outlet outside staff scope", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Sunway Lagoon", status: "approved", kind: "standard" });
      return query(null);
    });

    const token = issueCustomerPassToken(customerUserId, { secret: passSecret }).token;
    const response = await resolveScan({ rawValue: token, outletId: otherOutletId });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "FORBIDDEN" } });
  });

  it("rejects mixed outletId and event context with 400 INVALID_SCAN_CONTEXT", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Sunway Lagoon", status: "approved", kind: "standard" });
      return query(null);
    });

    const todayMalaysia = getMalaysiaDateInputValue();
    const token = issueCustomerPassToken(customerUserId, { secret: passSecret }).token;
    const response = await resolveScan({ rawValue: token, outletId, eventLocationId, pickupDate: todayMalaysia });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "INVALID_SCAN_CONTEXT" } });
  });

  it("blocks outlet_manager from event mode with 403 FORBIDDEN", async () => {
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: {
        userId: staffUserId,
        role: "outlet_manager",
        outletIds: [outletId],
        eventLocationIds: [],
        serviceDb: { from: mocks.from },
      },
    });
    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Sunway Lagoon", status: "approved", kind: "standard" });
      return query(null);
    });

    const todayMalaysia = getMalaysiaDateInputValue();
    const token = issueCustomerPassToken(customerUserId, { secret: passSecret }).token;
    const response = await resolveScan({ rawValue: token, eventLocationId, pickupDate: todayMalaysia });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "FORBIDDEN" } });
  });

  it("blocks event_staff from scanning an event location outside their scope", async () => {
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: {
        userId: staffUserId,
        role: "event_staff",
        outletIds: [],
        eventLocationIds: [eventLocationId],
        serviceDb: { from: mocks.from },
      },
    });
    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Pop-up Stall", status: "approved", kind: "event" });
      return query(null);
    });

    const todayMalaysia = getMalaysiaDateInputValue();
    const token = issueCustomerPassToken(customerUserId, { secret: passSecret }).token;
    const response = await resolveScan({ rawValue: token, eventLocationId: otherEventLocationId, pickupDate: todayMalaysia });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "FORBIDDEN" } });
  });

  it("requires complete event context for partial event payloads and event-only vendors", async () => {
    const token = issueCustomerPassToken(customerUserId, { secret: passSecret }).token;

    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Pop-up Stall", status: "approved", kind: "event" });
      return query(null);
    });

    const partialEventRes = await resolveScan({ rawValue: token, eventLocationId });
    expect(partialEventRes.status).toBe(409);
    await expect(partialEventRes.json()).resolves.toMatchObject({ error: { code: "EVENT_CONTEXT_REQUIRED" } });

    const eventVendorOutletRes = await resolveScan({ rawValue: token, outletId });
    expect(eventVendorOutletRes.status).toBe(409);
    await expect(eventVendorOutletRes.json()).resolves.toMatchObject({ error: { code: "EVENT_CONTEXT_REQUIRED" } });
  });

  it("aggregates multi-order Sunway Lagoon items, filters ineligible/refunded/sibling-outlet items, and mints cryptographically valid sub-tokens", async () => {
    const futureIso = new Date(Date.now() + 3_600_000).toISOString();

    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Sunway Lagoon", status: "approved", kind: "standard" });
      if (table === "users") return query({ id: customerUserId, full_name: "Aiman Hakim", display_name: "Aiman", email: "aiman@example.com" });
      if (table === "outlets") return query({ id: outletId, name: "Main Gate", status: "active", vendor_id: vendorId });
      if (table === "orders") {
        return query([
          { id: orderIdA, status: "paid" },
          { id: orderIdB, status: "paid" },
          { id: orderIdC, status: "paid" },
          { id: orderIdRefunded, status: "paid" },
        ]);
      }
      if (table === "refunds") {
        return query([
          {
            order_id: orderIdRefunded,
            status: "pending",
            provider_refund_id: null,
            provider_failure_code: null,
            provider_failure_message: null,
          },
        ]);
      }
      if (table === "bookings") {
        return query([
          {
            id: "booking-1",
            slot_id: null,
            status: "confirmed",
            order_items: {
              id: "oi-ticket",
              order_id: orderIdA,
              vendor_id: vendorId,
              outlet_id: outletId,
              quantity: 3,
              product_name: "Sunway Lagoon Day Pass",
              products: { requires_booking: true, product_places: null },
              outlets: { id: outletId, name: "Main Gate", status: "active", vendor_id: vendorId, vendors: { id: vendorId, name: "Sunway Lagoon" } },
            },
            ticket_passes: {
              id: "pass-1",
              policy: "group_entry",
              entry_limit: 3,
              entries_used: 1,
              status: "active",
              valid_from: null,
              valid_until: futureIso,
            },
          },
          {
            id: "booking-exhausted",
            slot_id: null,
            status: "confirmed",
            order_items: {
              id: "oi-ticket-exhausted",
              order_id: orderIdA,
              vendor_id: vendorId,
              outlet_id: outletId,
              quantity: 1,
              product_name: "Used Pass",
              products: { requires_booking: true, product_places: null },
              outlets: { id: outletId, name: "Main Gate", status: "active", vendor_id: vendorId, vendors: { id: vendorId, name: "Sunway Lagoon" } },
            },
            ticket_passes: {
              id: "pass-exhausted",
              policy: "single_entry",
              entry_limit: 1,
              entries_used: 1,
              status: "active",
              valid_from: null,
              valid_until: futureIso,
            },
          },
        ]);
      }
      if (table === "order_items") {
        return query([
          {
            id: "oi-food",
            order_id: orderIdB,
            vendor_id: vendorId,
            outlet_id: outletId,
            product_name: "Iced Milo",
            variant_name: null,
            quantity: 2,
            food_fulfilment_mode: "takeaway",
            food_qr_scanned_at: null,
            retail_qr_scanned_at: null,
            fulfil_status: "pending",
            event_location_id: null,
            event_listing_id: null,
            pickup_date: null,
            pickup_slot_id: null,
            slot_starts_at: null,
            products: { requires_booking: false, product_type: "product", categories: { slug: "food" }, product_places: null },
          },
          {
            id: "oi-food-scanned",
            order_id: orderIdA,
            vendor_id: vendorId,
            outlet_id: outletId,
            product_name: "Already Scanned Snack",
            variant_name: null,
            quantity: 1,
            food_fulfilment_mode: "takeaway",
            food_qr_scanned_at: new Date().toISOString(),
            retail_qr_scanned_at: null,
            fulfil_status: "pending",
            event_location_id: null,
            event_listing_id: null,
            pickup_date: null,
            pickup_slot_id: null,
            slot_starts_at: null,
            products: { requires_booking: false, product_type: "product", categories: { slug: "food" }, product_places: null },
          },
          {
            id: "oi-food-refunded",
            order_id: orderIdRefunded,
            vendor_id: vendorId,
            outlet_id: outletId,
            product_name: "Refunded Food Set",
            variant_name: null,
            quantity: 1,
            food_fulfilment_mode: "dine_in",
            food_qr_scanned_at: null,
            retail_qr_scanned_at: null,
            fulfil_status: "pending",
            event_location_id: null,
            event_listing_id: null,
            pickup_date: null,
            pickup_slot_id: null,
            slot_starts_at: null,
            products: { requires_booking: false, product_type: "product", categories: { slug: "food" }, product_places: null },
          },
          {
            id: retailOrderItemId,
            order_id: orderIdC,
            vendor_id: vendorId,
            outlet_id: outletId,
            product_name: "Souvenir Cap",
            variant_name: "Blue",
            quantity: 1,
            food_fulfilment_mode: null,
            food_qr_scanned_at: null,
            retail_qr_scanned_at: null,
            fulfil_status: "ready",
            event_location_id: null,
            event_listing_id: null,
            pickup_date: null,
            pickup_slot_id: null,
            slot_starts_at: null,
            products: { requires_booking: false, product_type: "product", categories: { slug: "retail" }, product_places: null },
          },
          {
            id: "20000000-0000-4000-8000-000000000098",
            order_id: orderIdRefunded,
            vendor_id: vendorId,
            outlet_id: outletId,
            product_name: "Refunded T-Shirt",
            variant_name: "M",
            quantity: 1,
            food_fulfilment_mode: null,
            food_qr_scanned_at: null,
            retail_qr_scanned_at: null,
            fulfil_status: "ready",
            event_location_id: null,
            event_listing_id: null,
            pickup_date: null,
            pickup_slot_id: null,
            slot_starts_at: null,
            products: { requires_booking: false, product_type: "product", categories: { slug: "retail" }, product_places: null },
          },
        ]);
      }
      if (table === "customer_voucher_claims") {
        return query([
          {
            id: "claim-vendor-wide",
            voucher_id: "voucher-wide",
            status: "claimed",
            expires_at: futureIso,
            vouchers: {
              id: "voucher-wide",
              vendor_id: vendorId,
              outlet_id: null,
              code: "LAGOON10",
              name: "RM10 Off Vendor-Wide",
              voucher_type: "fixed",
              discount_value: 10,
              valid_from: null,
              valid_until: futureIso,
              redemption_mode: "in_store",
              is_active: true,
              review_status: "approved",
              outlets: null,
              vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" },
            },
          },
          {
            id: "claim-other-outlet",
            voucher_id: "voucher-other",
            status: "claimed",
            expires_at: futureIso,
            vouchers: {
              id: "voucher-other",
              vendor_id: vendorId,
              outlet_id: otherOutletId,
              code: "OTHER5",
              name: "Other Outlet Only",
              voucher_type: "fixed",
              discount_value: 5,
              valid_from: null,
              valid_until: futureIso,
              redemption_mode: "in_store",
              is_active: true,
              review_status: "approved",
              outlets: { id: otherOutletId, name: "Water Park Cafe", vendor_id: vendorId, status: "active" },
              vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" },
            },
          },
        ]);
      }
      return query([]);
    });

    const token = issueCustomerPassToken(customerUserId, { secret: passSecret }).token;
    const response = await resolveScan({ rawValue: token, outletId });

    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      data: {
        kind: string;
        customerName: string;
        stationName: string;
        outletId: string;
        items: Array<{ kind: string; passToken?: string; foodToken?: string; retailToken?: string; voucherToken?: string }>;
      };
    };

    expect(payload.data.kind).toBe("customer_pass");
    expect(payload.data.customerName).toBe("Aiman");
    expect(payload.data.stationName).toBe("Main Gate");
    expect(payload.data.outletId).toBe(outletId);
    expect(payload.data.items.map((item) => item.kind)).toEqual(["ticket", "food_order", "retail_pickup", "voucher"]);

    const [ticketItem, foodItem, retailItem, voucherItem] = payload.data.items;

    // Verify all 4 outlet sub-tokens with their real cryptographic verifiers + prefix separation
    expect(isCustomerPassToken(ticketItem.passToken ?? "")).toBe(false);
    const verifiedTicket = verifyTicketPassToken(ticketItem.passToken ?? "", ticketSecret);
    expect(verifiedTicket.valid).toBe(true);
    expect(verifiedTicket.claims).toMatchObject({ passId: "pass-1", bookingId: "booking-1", outletId, policy: "group_entry", entryLimit: 3 });

    expect(isCustomerPassToken(foodItem.foodToken ?? "")).toBe(false);
    const verifiedFood = verifyFoodFulfilmentToken(foodItem.foodToken ?? "", foodSecret);
    expect(verifiedFood.valid).toBe(true);
    if (verifiedFood.valid) {
      expect(verifiedFood.claims).toMatchObject({ kind: "food_order", orderId: orderIdB, outletId });
    }

    expect(isCustomerPassToken(retailItem.retailToken ?? "")).toBe(false);
    const verifiedRetail = verifyRetailPickupToken(retailItem.retailToken ?? "", retailSecret);
    expect(verifiedRetail.valid).toBe(true);
    if (verifiedRetail.valid) {
      expect(verifiedRetail.claims).toMatchObject({ kind: "retail_pickup", orderId: orderIdC, orderItemId: retailOrderItemId, vendorId, outletId });
    }

    expect(isCustomerPassToken(voucherItem.voucherToken ?? "")).toBe(false);
    const verifiedVoucher = verifyVoucherStoreToken(voucherItem.voucherToken ?? "", voucherSecret);
    expect(verifiedVoucher.valid).toBe(true);
    expect(verifiedVoucher.payload).toMatchObject({ kind: "voucher_claim", claimId: "claim-vendor-wide", voucherId: "voucher-wide", outletId });
  });

  it("returns 404 CUSTOMER_PASS_EMPTY when no items exist for the selected outlet", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Sunway Lagoon", status: "approved", kind: "standard" });
      if (table === "users") return query({ id: customerUserId, full_name: "Aiman", display_name: null, email: null });
      if (table === "outlets") return query({ id: outletId, name: "Main Gate", status: "active", vendor_id: vendorId });
      return query([]);
    });

    const token = issueCustomerPassToken(customerUserId, { secret: passSecret }).token;
    const response = await resolveScan({ rawValue: token, outletId });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "CUSTOMER_PASS_EMPTY" } });
  });

  it("enforces Malaysia pickup date bounds (future 409 NOT_YET, past 409 EXPIRED) and excludes refund-paused event orders", async () => {
    const now = Date.now();
    const todayMalaysia = getMalaysiaDateInputValue(new Date(now));
    const yesterdayMalaysia = getMalaysiaDateInputValue(new Date(now - 86_400_000));
    const tomorrowMalaysia = getMalaysiaDateInputValue(new Date(now + 86_400_000));
    const pastSlot = new Date(now - 60_000).toISOString();

    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: {
        userId: staffUserId,
        role: "event_staff",
        outletIds: [],
        eventLocationIds: [eventLocationId],
        serviceDb: { from: mocks.from },
      },
    });

    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Pop-up Stall", status: "approved", kind: "event" });
      if (table === "users") return query({ id: customerUserId, full_name: "Aiman", display_name: null, email: null });
      if (table === "orders") return query([{ id: orderIdRefunded, status: "paid" }]);
      if (table === "refunds") {
        return query([
          {
            order_id: orderIdRefunded,
            status: "approved",
            provider_refund_id: "re_123",
            provider_failure_code: null,
            provider_failure_message: null,
          },
        ]);
      }
      if (table === "order_items") {
        return query([
          {
            id: "oi-ev-refunded",
            order_id: orderIdRefunded,
            vendor_id: vendorId,
            product_name: "Refunded Kuih Box",
            variant_name: null,
            quantity: 1,
            fulfil_status: "pending",
            event_location_id: eventLocationId,
            pickup_date: todayMalaysia,
            pickup_slot_id: pickupSlotId,
            slot_starts_at: pastSlot,
          },
        ]);
      }
      return query([]);
    });

    const token = issueCustomerPassToken(customerUserId, { secret: passSecret }).token;

    const futureRes = await resolveScan({ rawValue: token, eventLocationId, pickupDate: tomorrowMalaysia });
    expect(futureRes.status).toBe(409);
    await expect(futureRes.json()).resolves.toMatchObject({ error: { code: "EVENT_PICKUP_NOT_YET" } });

    const pastRes = await resolveScan({ rawValue: token, eventLocationId, pickupDate: yesterdayMalaysia });
    expect(pastRes.status).toBe(409);
    await expect(pastRes.json()).resolves.toMatchObject({ error: { code: "EVENT_PICKUP_EXPIRED" } });

    const refundedRes = await resolveScan({ rawValue: token, eventLocationId, pickupDate: todayMalaysia });
    expect(refundedRes.status).toBe(404);
    await expect(refundedRes.json()).resolves.toMatchObject({ error: { code: "CUSTOMER_PASS_EMPTY" } });
  });

  it("resolves event pickups with a real verifiable eventToken and fails closed if audit logging fails", async () => {
    const todayMalaysia = getMalaysiaDateInputValue();
    const pastSlot = new Date(Date.now() - 60_000).toISOString();

    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: {
        userId: staffUserId,
        role: "event_staff",
        outletIds: [],
        eventLocationIds: [eventLocationId],
        serviceDb: { from: mocks.from },
      },
    });

    const auditInsert = vi.fn().mockResolvedValue({ data: null, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Pop-up Stall", status: "approved", kind: "event" });
      if (table === "users") return query({ id: customerUserId, full_name: "Aiman", display_name: null, email: null });
      if (table === "orders") return query([{ id: orderIdA, status: "paid" }]);
      if (table === "refunds") return query([]);
      if (table === "order_items") {
        return query([
          {
            id: "oi-ev-1",
            order_id: orderIdA,
            vendor_id: vendorId,
            product_name: "Artisan Kuih Box",
            variant_name: "Assorted",
            quantity: 2,
            fulfil_status: "pending",
            event_location_id: eventLocationId,
            pickup_date: todayMalaysia,
            pickup_slot_id: pickupSlotId,
            slot_starts_at: pastSlot,
          },
        ]);
      }
      if (table === "audit_logs") {
        return { insert: auditInsert };
      }
      return query([]);
    });

    const token = issueCustomerPassToken(customerUserId, { secret: passSecret }).token;
    const okResponse = await resolveScan({ rawValue: token, eventLocationId, pickupDate: todayMalaysia });
    expect(okResponse.status).toBe(200);

    const payload = (await okResponse.json()) as {
      data: { items: Array<{ kind: string; eventToken?: string }> };
    };
    const eventToken = payload.data.items[0]?.eventToken ?? "";
    expect(isCustomerPassToken(eventToken)).toBe(false);
    const verifiedEvent = verifyEventPickupToken(eventToken, eventSecret);
    expect(verifiedEvent.valid).toBe(true);
    if (verifiedEvent.valid) {
      expect(verifiedEvent.claims).toMatchObject({
        kind: "event_pickup",
        orderId: orderIdA,
        vendorId,
        locationId: eventLocationId,
        pickupDate: todayMalaysia,
        pickupSlotId,
      });
    }

    expect(auditInsert).toHaveBeenCalledTimes(1);
    expect(auditInsert).toHaveBeenCalledWith(expect.objectContaining({
      actor_id: staffUserId,
      action: "event_pickup.scanned",
      entity_type: "order",
      entity_id: orderIdA,
      after_data: expect.objectContaining({ source: "customer_pass" }),
    }));

    // Fail closed when audit insert returns an error
    auditInsert.mockResolvedValueOnce({ data: null, error: { message: "db write failed" } });
    const failResponse = await resolveScan({ rawValue: token, eventLocationId, pickupDate: todayMalaysia });
    expect(failResponse.status).toBe(500);
    await expect(failResponse.json()).resolves.toMatchObject({ error: { code: "SCAN_NOT_RECORDED" } });
  });

  it("returns 503 PASS_CONFIG_UNAVAILABLE instead of throwing when signing secret is missing in production", async () => {
    const token = issueCustomerPassToken(customerUserId, { secret: passSecret }).token;
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", "");
    vi.stubEnv("TICKET_QR_SECRET", "");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const response = await resolveScan({ rawValue: token, outletId });
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "PASS_CONFIG_UNAVAILABLE" },
      });
      const loggedLines = errorSpy.mock.calls.map((args) => String(args[0]));
      expect(loggedLines.some((line) => line.includes("scanner_customer_pass_signing_config_missing"))).toBe(true);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it.each([["approved", ["retail_pickup", "voucher"]], ["suspended", ["retail_pickup"]]])("for a %s vendor resolves %j", async (status, kinds) => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "vendors") return query({ id: vendorId, name: "Grocery Vendor", status, kind: "standard" });
      if (table === "outlets") return query({ id: outletId, name: "Main Gate", status: "active", vendor_id: vendorId });
      if (table === "order_items") return query([{ id: retailOrderItemId, order_id: orderIdA, vendor_id: vendorId, outlet_id: outletId, product_name: "Tea", variant_name: null, quantity: 1, fulfil_status: "pending", retail_qr_scanned_at: null, products: { requires_booking: false, product_type: "product", categories: { slug: "retail" } } }]);
      if (table === "customer_voucher_claims") return query([{ id: "claim-1", status: "claimed", expires_at: null, vouchers: { id: "voucher-1", vendor_id: vendorId, outlet_id: null, code: "RM5", name: "RM5 off", voucher_type: "fixed", discount_value: 5, valid_from: null, valid_until: null, redemption_mode: "in_store", is_active: true, review_status: "approved" } }]);
      return query([]);
    });

    const response = await resolveScan({ rawValue: issueCustomerPassToken(customerUserId, { secret: passSecret }).token, outletId });

    expect(response.status).toBe(200);
    expect((await response.json()).data.items.map((item: { kind: string }) => item.kind)).toEqual(kinds);
  });
});
