import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CUSTOMER_PASS_TTL_SECONDS,
  CustomerPassSigningConfigError,
  isCustomerPassToken,
  issueCustomerPassToken,
  verifyCustomerPassToken,
} from "@/lib/customer/my-pass-token";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";

const userId = "11111111-1111-4111-8111-111111111111";
const vendorId = "bbbbbbbb-2222-4ccc-8ddd-000000000003";
const outletId = "cccccccc-dddd-4eee-8fff-111111111111";
const orderId = "20000000-0000-4000-8000-000000000001";
const refundedOrderId = "20000000-0000-4000-8000-000000000002";
const secret = "customer-my-pass-route-test-secret";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
  })),
}));

vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: vi.fn(() => ({
    from: mocks.from,
  })),
}));

import { GET } from "../route";

function query(data: unknown) {
  const result = Promise.resolve({ data, error: null });
  const builder: Record<string, unknown> = {};
  for (const key of ["select", "eq", "in", "neq"]) {
    builder[key] = vi.fn(() => builder);
  }
  builder.maybeSingle = vi.fn(() => result);
  builder.then = result.then.bind(result);
  return builder;
}

describe("GET /api/customer/my-pass", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", secret);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 401 when the user is not signed in", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });

    const response = await GET();
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("UNAUTHORIZED");
  });

  it("returns a dynamic pass token and aggregated active items while excluding refund-paused orders and single-item secrets", async () => {
    const futureIso = new Date(Date.now() + 3_600_000).toISOString();
    const todayDate = getMalaysiaDateInputValue();

    mocks.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") {
        return query({ id: userId, full_name: "Aiman Hakim", display_name: "Aiman", email: "aiman@example.com" });
      }
      if (table === "orders") {
        return query([
          { id: orderId, status: "paid" },
          { id: refundedOrderId, status: "paid" },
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
              order_id: orderId,
              vendor_id: vendorId,
              outlet_id: outletId,
              quantity: 2,
              product_name: "Sunway Lagoon Day Pass",
              products: { requires_booking: true, product_places: null },
              outlets: { id: outletId, name: "Main Gate", status: "active", vendor_id: vendorId, vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" } },
            },
            ticket_passes: {
              id: "pass-1",
              policy: "group_entry",
              entry_limit: 2,
              entries_used: 0,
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
            order_id: orderId,
            vendor_id: vendorId,
            outlet_id: outletId,
            product_name: "Nasi Lemak Combo",
            variant_name: "Large",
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
            outlets: { id: outletId, name: "Lagoon Cafe", status: "active", vendor_id: vendorId, vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" } },
            vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" },
          },
          {
            id: "oi-food-refunded",
            order_id: refundedOrderId,
            vendor_id: vendorId,
            outlet_id: outletId,
            product_name: "Refunded Burger Set",
            variant_name: null,
            quantity: 1,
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
            outlets: { id: outletId, name: "Lagoon Cafe", status: "active", vendor_id: vendorId, vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" } },
            vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" },
          },
          {
            id: "oi-retail",
            order_id: orderId,
            vendor_id: vendorId,
            outlet_id: outletId,
            product_name: "Waterproof Phone Pouch",
            variant_name: "Navy",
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
            outlets: { id: outletId, name: "Surf Shop", status: "active", vendor_id: vendorId, vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" } },
            vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" },
          },
          {
            id: "oi-event",
            order_id: orderId,
            vendor_id: vendorId,
            outlet_id: null,
            product_name: "Festival Souvenir Tee",
            variant_name: "M",
            quantity: 1,
            food_fulfilment_mode: null,
            food_qr_scanned_at: null,
            retail_qr_scanned_at: null,
            fulfil_status: "pending",
            event_location_id: "loc-1",
            event_listing_id: "listing-1",
            pickup_date: todayDate,
            pickup_slot_id: "55555555-5555-4555-8555-555555555555",
            slot_starts_at: new Date(Date.now() - 60_000).toISOString(),
            products: { requires_booking: false, product_type: "product", categories: { slug: "retail" }, product_places: null },
            outlets: null,
            vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" },
          },
          {
            id: "oi-event-refunded",
            order_id: refundedOrderId,
            vendor_id: vendorId,
            outlet_id: null,
            product_name: "Refunded Festival Hoodie",
            variant_name: "L",
            quantity: 1,
            food_fulfilment_mode: null,
            food_qr_scanned_at: null,
            retail_qr_scanned_at: null,
            fulfil_status: "pending",
            event_location_id: "loc-1",
            event_listing_id: "listing-1",
            pickup_date: todayDate,
            pickup_slot_id: "55555555-5555-4555-8555-555555555555",
            slot_starts_at: new Date(Date.now() - 60_000).toISOString(),
            products: { requires_booking: false, product_type: "product", categories: { slug: "retail" }, product_places: null },
            outlets: null,
            vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" },
          },
        ]);
      }
      if (table === "refunds") {
        return query([
          {
            order_id: refundedOrderId,
            status: "pending",
            provider_refund_id: null,
            provider_failure_code: null,
            provider_failure_message: null,
          },
        ]);
      }
      if (table === "customer_voucher_claims") {
        return query([
          {
            id: "claim-1",
            voucher_id: "voucher-1",
            status: "claimed",
            expires_at: futureIso,
            vouchers: {
              id: "voucher-1",
              vendor_id: vendorId,
              outlet_id: outletId,
              code: "LAGOON10",
              name: "RM10 Off Snacks",
              voucher_type: "fixed",
              discount_value: 10,
              valid_from: null,
              valid_until: futureIso,
              redemption_mode: "in_store",
              is_active: true,
              review_status: "approved",
              outlets: { id: outletId, name: "Lagoon Cafe", vendor_id: vendorId, status: "active" },
              vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" },
            },
          },
        ]);
      }
      return query([]);
    });

    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");

    const body = (await response.json()) as {
      data: {
        passToken: string;
        expiresAt: string;
        ttlSeconds: number;
        customerName: string;
        summary: { total: number; tickets: number; foodOrders: number; retailPickups: number; eventPickups: number; vouchers: number };
        items: Array<Record<string, unknown>>;
      };
    };

    const verified = verifyCustomerPassToken(body.data.passToken, secret);
    expect(verified.valid).toBe(true);
    if (verified.valid) {
      expect(verified.payload.userId).toBe(userId);
    }

    expect(body.data.customerName).toBe("Aiman");
    expect(body.data.ttlSeconds).toBe(CUSTOMER_PASS_TTL_SECONDS);
    expect(body.data.summary).toEqual({
      total: 5,
      tickets: 1,
      foodOrders: 1,
      retailPickups: 1,
      eventPickups: 1,
      vouchers: 1,
    });

    // Security check: customer overview never includes vendor single-item redemption tokens
    for (const item of body.data.items) {
      expect(item).not.toHaveProperty("passToken");
      expect(item).not.toHaveProperty("foodToken");
      expect(item).not.toHaveProperty("retailToken");
      expect(item).not.toHaveProperty("eventToken");
      expect(item).not.toHaveProperty("voucherToken");
    }
  });

  it("filters via orders!inner without querying orders directly and chunks refunds/booking_slots lookups", async () => {
    const queriedTables: string[] = [];
    const inCalls: Array<{ table: string; column: string; count: number }> = [];

    const makeManyItems = Array.from({ length: 150 }, (_, index) => ({
      id: `oi-retail-${index}`,
      order_id: `20000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      vendor_id: vendorId,
      outlet_id: outletId,
      product_name: `Souvenir #${index + 1}`,
      variant_name: null,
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
      outlets: { id: outletId, name: "Surf Shop", status: "active", vendor_id: vendorId, vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" } },
      vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" },
    }));

    const futureIso = new Date(Date.now() + 3_600_000).toISOString();
    const makeManyBookings = Array.from({ length: 120 }, (_, index) => ({
      id: `booking-${index}`,
      slot_id: `30000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      status: "confirmed",
      order_items: {
        id: `oi-ticket-${index}`,
        order_id: `20000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        vendor_id: vendorId,
        outlet_id: outletId,
        quantity: 1,
        product_name: `Ticket #${index + 1}`,
        products: { requires_booking: true, product_places: null },
        outlets: { id: outletId, name: "Main Gate", status: "active", vendor_id: vendorId, vendors: { id: vendorId, name: "Sunway Lagoon", status: "approved" } },
      },
      ticket_passes: {
        id: `pass-${index}`,
        policy: "single_entry",
        entry_limit: 1,
        entries_used: 0,
        status: "active",
        valid_from: null,
        valid_until: futureIso,
      },
    }));

    function trackedQuery(table: string, data: unknown) {
      queriedTables.push(table);
      const result = Promise.resolve({ data, error: null });
      const builder: Record<string, unknown> = {};
      for (const key of ["select", "eq", "neq"]) {
        builder[key] = vi.fn(() => builder);
      }
      builder.in = vi.fn((column: string, values: unknown[]) => {
        inCalls.push({ table, column, count: values.length });
        return builder;
      });
      builder.maybeSingle = vi.fn(() => result);
      builder.then = result.then.bind(result);
      return builder;
    }

    mocks.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") return trackedQuery(table, { id: userId, full_name: "Aiman", display_name: "Aiman", email: "aiman@example.com" });
      if (table === "order_items") return trackedQuery(table, makeManyItems);
      if (table === "bookings") return trackedQuery(table, makeManyBookings);
      if (table === "booking_slots") return trackedQuery(table, []);
      if (table === "refunds") return trackedQuery(table, []);
      if (table === "customer_voucher_claims") return trackedQuery(table, []);
      return trackedQuery(table, []);
    });

    const response = await GET();
    expect(response.status).toBe(200);
    expect(queriedTables).not.toContain("orders");
    expect(inCalls.filter((c) => c.table === "order_items" && c.column === "order_id")).toHaveLength(0);

    const refundChunks = inCalls.filter((c) => c.table === "refunds" && c.column === "order_id");
    expect(refundChunks.map((c) => c.count)).toEqual([100, 50]);

    const slotChunks = inCalls.filter((c) => c.table === "booking_slots" && c.column === "id");
    expect(slotChunks.map((c) => c.count)).toEqual([100, 20]);
  });

  it("returns 503 PASS_CONFIG_UNAVAILABLE and logs structured error when signing secret is missing in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", "");
    vi.stubEnv("TICKET_QR_SECRET", "");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    mocks.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") {
        return query({ id: userId, full_name: "Aiman", display_name: "Aiman", email: "aiman@example.com" });
      }
      return query([]);
    });

    try {
      const response = await GET();
      expect(response.status).toBe(503);
      const body = (await response.json()) as { error?: { code?: string; message?: string; requestId?: string } };
      expect(body.error?.code).toBe("PASS_CONFIG_UNAVAILABLE");
      expect(body.error?.message).toBe("Unable to load your pass right now");
      expect(body.error?.requestId).toBeTruthy();

      const loggedLines = errorSpy.mock.calls.map((args) => String(args[0]));
      expect(loggedLines.some((line) => line.includes("customer_my_pass_signing_config_missing"))).toBe(true);
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("my-pass-token helper", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("issues, verifies, expires, and rejects altered tokens cleanly", () => {
    const nowSeconds = 1_800_000_000;
    const issued = issueCustomerPassToken(userId, { nowSeconds, secret });

    expect(isCustomerPassToken(issued.token)).toBe(true);
    expect(issued.ttlSeconds).toBe(90);
    expect(issued.expiresAt).toBe(new Date((nowSeconds + 90) * 1000).toISOString());

    const ok = verifyCustomerPassToken(issued.token, secret, nowSeconds + 30);
    expect(ok).toEqual({
      valid: true,
      payload: {
        kind: "customer_pass",
        userId,
        iat: nowSeconds,
        exp: nowSeconds + 90,
      },
    });

    const expired = verifyCustomerPassToken(issued.token, secret, nowSeconds + 91);
    expect(expired).toMatchObject({ valid: false, error: "token_expired", expired: true });

    const wrongKey = verifyCustomerPassToken(issued.token, "different-key-with-at-least-32-characters", nowSeconds);
    expect(wrongKey).toEqual({ valid: false, error: "invalid_signature" });

    const altered = `${issued.token.slice(0, -1)}${issued.token.endsWith("a") ? "b" : "a"}`;
    expect(verifyCustomerPassToken(altered, secret, nowSeconds)).toEqual({
      valid: false,
      error: "invalid_signature",
    });

    expect(isCustomerPassToken("T-JJCXP-YAAGK")).toBe(false);
    expect(verifyCustomerPassToken("T-JJCXP-YAAGK", secret, nowSeconds)).toEqual({
      valid: false,
      error: "invalid_token_format",
    });
  });

  it("fails closed in production when signing secret is missing or short and never falls back to SUPABASE_SERVICE_ROLE_KEY", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", "");
    vi.stubEnv("TICKET_QR_SECRET", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key-that-must-not-be-used-for-signing");

    expect(() => issueCustomerPassToken(userId)).toThrow(CustomerPassSigningConfigError);
    expect(() => issueCustomerPassToken(userId)).toThrow(/CUSTOMER_PASS_QR_SECRET/);

    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", "short-secret");
    expect(() => issueCustomerPassToken(userId)).toThrow(CustomerPassSigningConfigError);
    expect(() => issueCustomerPassToken(userId)).toThrow(/CUSTOMER_PASS_QR_SECRET/);
  });
});
