import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const VENDOR_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_VENDOR_ID = "77777777-7777-4777-8777-777777777777";
const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const OUTLET_A = "33333333-3333-4333-8333-333333333333";
const OUTLET_B = "44444444-4444-4444-8444-444444444444";
const CUSTOMER_ID = "55555555-5555-4555-8555-555555555555";

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn() }));
vi.mock("@/lib/vendor-authorization", () => ({ authorizeVendor: mocks.authorizeVendor }));

import { POST } from "../resolve/route";

const retailProduct = { requires_booking: false, product_type: "product", categories: { slug: "retail" } };
const database = {
  orderStatus: "paid",
  userId: CUSTOMER_ID as string | null,
  vendorStatus: "approved",
  orderItems: [
    { id: "a1111111-1111-4111-8111-111111111111", order_id: ORDER_ID, vendor_id: VENDOR_ID, outlet_id: OUTLET_A, product_name: "Heong Pneah", variant_name: null, quantity: 1, fulfil_status: "pending", retail_qr_scanned_at: null, event_location_id: null, event_listing_id: null, slot_starts_at: null, products: retailProduct },
    { id: "b1111111-1111-4111-8111-111111111111", order_id: ORDER_ID, vendor_id: VENDOR_ID, outlet_id: OUTLET_B, product_name: "Sesame Oil", variant_name: null, quantity: 1, fulfil_status: "pending", retail_qr_scanned_at: null, event_location_id: null, event_listing_id: null, slot_starts_at: null, products: retailProduct },
    { id: "c1111111-1111-4111-8111-111111111111", order_id: ORDER_ID, vendor_id: OTHER_VENDOR_ID, outlet_id: OUTLET_A, product_name: "Postcard Set", variant_name: null, quantity: 1, fulfil_status: "pending", retail_qr_scanned_at: null, event_location_id: null, event_listing_id: null, slot_starts_at: null, products: retailProduct },
  ] as Array<Record<string, unknown>>,
  bookings: [] as Array<Record<string, unknown>>,
  slots: [] as Array<Record<string, unknown>>,
  refunds: [] as Array<Record<string, unknown>>,
};
const seededItems = database.orderItems;

function rows(table: string): Array<Record<string, unknown>> {
  if (table === "vendors") return [{ id: VENDOR_ID, name: "Ghee Hiang", status: database.vendorStatus, kind: "shop" }];
  if (table === "order_pickup_codes") return [{ order_id: ORDER_ID, code: "OABCDEFGHJK" }];
  if (table === "orders") return [{ id: ORDER_ID, display_id: "ORD-56855", status: database.orderStatus, user_id: database.userId }];
  if (table === "users") return [{ id: CUSTOMER_ID, full_name: "Customer Alice" }];
  if (table === "outlets") return [
    { id: OUTLET_A, name: "Jalan Burma", status: "active", vendor_id: VENDOR_ID },
    { id: OUTLET_B, name: "Jalan Macalister", status: "active", vendor_id: VENDOR_ID },
  ];
  if (table === "order_items") return database.orderItems.map((row) => ({ ...row, orders: { id: ORDER_ID, status: database.orderStatus, user_id: CUSTOMER_ID } }));
  if (table === "bookings") return database.bookings;
  if (table === "booking_slots") return database.slots;
  if (table === "refunds") return database.refunds;
  return [];
}

function read(row: Record<string, unknown>, column: string): unknown {
  return column.split(".").reduce<unknown>((value, key) => (value as Record<string, unknown> | null)?.[key], row);
}

function from(table: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  const result = () => rows(table).filter((row) => filters.every((filter) => filter(row)));
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn((column: string, value: unknown) => { filters.push((row) => read(row, column) === value); return builder; });
  builder.neq = vi.fn((column: string, value: unknown) => { filters.push((row) => read(row, column) !== value); return builder; });
  builder.in = vi.fn((column: string, values: unknown[]) => { filters.push((row) => values.includes(read(row, column))); return builder; });
  builder.maybeSingle = vi.fn(async () => ({ data: result()[0] ?? null, error: null }));
  builder.then = (resolve: (value: { data: Record<string, unknown>[]; error: null }) => unknown) => Promise.resolve({ data: result(), error: null }).then(resolve);
  return builder;
}

function scan(body: Record<string, unknown>) {
  return POST(new Request(`http://localhost/api/vendors/${VENDOR_ID}/scanner/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ vendorId: VENDOR_ID }) });
}

describe("scanner resolve: order QR (O- code)", () => {
  beforeEach(() => {
    database.orderStatus = "paid";
    database.vendorStatus = "approved";
    database.userId = CUSTOMER_ID;
    database.orderItems = seededItems;
    database.bookings = [];
    database.slots = [];
    database.refunds = [];
    vi.stubEnv("TICKET_QR_SECRET", "ticket-secret-for-tests-0123456789abcdef");
    vi.stubEnv("RETAIL_PICKUP_QR_SECRET", "retail-secret-for-tests-0123456789abcdef");
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: "operator", role: "vendor_owner", outletIds: [OUTLET_A, OUTLET_B], serviceDb: { from } } });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("lists only this outlet's pickups from the order, never other outlets or vendors", async () => {
    const response = await scan({ rawValue: "O-ABCDE-FGHJK", outletId: OUTLET_A });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({ kind: "customer_pass", orderDisplayId: "ORD-56855", stationName: "Jalan Burma" });
    expect(body.data.items.map((item: { orderItemId: string }) => item.orderItemId)).toEqual(["a1111111-1111-4111-8111-111111111111"]);
  });

  it("rejects an unknown order code", async () => {
    const response = await scan({ rawValue: "OZZZZZZZZZZ", outletId: OUTLET_A });
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("INVALID_ORDER_CODE");
  });

  it("refuses order codes in event scanning", async () => {
    const response = await scan({ rawValue: "OABCDEFGHJK", eventLocationId: OUTLET_A, pickupDate: "2026-12-15" });
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("INVALID_SCAN_CONTEXT");
  });

  it("refuses an unpaid order", async () => {
    database.orderStatus = "pending_payment";
    const response = await scan({ rawValue: "OABCDEFGHJK", outletId: OUTLET_A });
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("ORDER_NOT_PAID");
  });

  it("still resolves a paid order of a suspended vendor", async () => {
    database.vendorStatus = "suspended";
    const response = await scan({ rawValue: "O-ABCDE-FGHJK", outletId: OUTLET_A });
    expect(response.status).toBe(200);
    expect((await response.json()).data.items.map((item: { orderItemId: string }) => item.orderItemId)).toEqual(["a1111111-1111-4111-8111-111111111111"]);
  });

  describe("tickets on the order QR", () => {
    const ticket = (id: string, options: { orderId?: string; outletId?: string; used?: number; slotId?: string; status?: string; validUntil?: string } = {}) => {
      const orderId = options.orderId ?? ORDER_ID;
      const used = options.used ?? 0;
      return {
        id, slot_id: options.slotId ?? null, status: options.status ?? (used ? "checked_in" : "confirmed"),
        order_items: {
          id: `item-${id}`, order_id: orderId, vendor_id: VENDOR_ID, outlet_id: options.outletId ?? OUTLET_A, quantity: 1, product_name: `Entry ${id}`,
          orders: { id: orderId, status: "paid", user_id: CUSTOMER_ID },
          products: { requires_booking: true }, outlets: { id: options.outletId ?? OUTLET_A },
        },
        ticket_passes: { id: `pass-${id}`, policy: "single_entry", entry_limit: 1, entries_used: used, status: used ? "fully_redeemed" : "active", valid_from: null, valid_until: options.validUntil ?? null },
      };
    };
    const items = async () => {
      const response = await scan({ rawValue: "O-ABCDE-FGHJK", outletId: OUTLET_A });
      const body = await response.json();
      return { status: response.status, error: body.error, keys: (body.data?.items ?? []).map((item: { key: string }) => item.key) };
    };
    beforeEach(() => { database.orderItems = []; });

    it("lists this order's tickets at this outlet, never another order's or outlet's", async () => {
      database.bookings = [ticket("mine"), ticket("elsewhere", { outletId: OUTLET_B }), ticket("old-order", { orderId: "99999999-9999-4999-8999-999999999999" })];
      expect((await items()).keys).toEqual(["ticket:mine"]);
    });

    it("leaves the ticket to its own code where the order also has goods to hand over", async () => {
      database.orderItems = seededItems;
      database.bookings = [ticket("mine")];
      expect((await items()).keys).toEqual(["retail_pickup:a1111111-1111-4111-8111-111111111111"]);
    });

    it.each([
      ["TICKET_FULLY_REDEEMED", { used: 1 }],
      ["TICKET_EXPIRED", { validUntil: "2020-01-01T00:00:00Z" }],
    ])("explains %s like a ticket scan does", async (code, options) => {
      database.bookings = [ticket("mine", options)];
      const result = await items();
      expect(result.status).toBe(409);
      expect(result.error.code).toBe(code);
    });

    it.each([
      ["TICKET_NOT_YET_VALID", { valid_from: "2099-01-01T00:00:00Z" }],
      ["TICKET_UNAVAILABLE", { status: "suspended" }],
    ])("answers %s, not an empty order, when the pass cannot be admitted yet", async (code, pass) => {
      const row = ticket("mine");
      database.bookings = [{ ...row, ticket_passes: { ...row.ticket_passes, ...pass } }];
      const result = await items();
      expect(result.status).toBe(409);
      expect(result.error.code).toBe(code);
    });

    it("answers BOOKING_SLOT_UNAVAILABLE when the booked time was removed", async () => {
      database.bookings = [ticket("mine", { slotId: "slot-removed" })];
      expect((await items()).error.code).toBe("BOOKING_SLOT_UNAVAILABLE");
    });

    it.each(["pending", "approved", "processed"])("refuses the ticket while a refund is %s", async (status) => {
      database.refunds = [{ order_id: ORDER_ID, status }];
      database.bookings = [ticket("mine")];
      const result = await items();
      expect(result.status).toBe(409);
      expect(result.error.code).toBe("REFUND_ACTIVE");
    });

    it("still lists the ticket after a refund was rejected, as its own code would admit it", async () => {
      database.refunds = [{ order_id: ORDER_ID, status: "rejected", provider_refund_id: "re_1", provider_failure_code: "declined" }];
      database.bookings = [ticket("mine")];
      expect((await items()).keys).toEqual(["ticket:mine"]);
    });

    it("says when check-in opens for a later session", async () => {
      database.bookings = [ticket("mine", { slotId: "slot-later" })];
      database.slots = [{ id: "slot-later", starts_at: "2099-01-01T02:00:00.000Z" }];
      const result = await items();
      expect(result.error).toMatchObject({ code: "TICKET_NOT_YET_VALID", details: { startsAt: "2099-01-01T02:00:00.000Z" } });
    });

    it("lists the ticket that is due and keeps the used one out", async () => {
      database.bookings = [ticket("spent", { used: 1 }), ticket("due")];
      expect((await items()).keys).toEqual(["ticket:due"]);
    });

    it("admits a guest order, which has no customer account", async () => {
      database.userId = null;
      database.bookings = [ticket("mine")];
      expect((await items()).keys).toEqual(["ticket:mine"]);
    });

    it("never lists a cancelled booking", async () => {
      database.bookings = [ticket("gone", { status: "cancelled" })];
      expect((await items()).status).toBe(404);
    });
  });

  it.each(["pending", "rejected"])("refuses a %s vendor", async (status) => {
    database.vendorStatus = status;
    const response = await scan({ rawValue: "O-ABCDE-FGHJK", outletId: OUTLET_A });
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("FORBIDDEN");
  });
});
