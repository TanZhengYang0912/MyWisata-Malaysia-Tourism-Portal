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
  vendorStatus: "approved",
  orderItems: [
    { id: "a1111111-1111-4111-8111-111111111111", order_id: ORDER_ID, vendor_id: VENDOR_ID, outlet_id: OUTLET_A, product_name: "Heong Pneah", variant_name: null, quantity: 1, fulfil_status: "pending", retail_qr_scanned_at: null, event_location_id: null, event_listing_id: null, slot_starts_at: null, products: retailProduct },
    { id: "b1111111-1111-4111-8111-111111111111", order_id: ORDER_ID, vendor_id: VENDOR_ID, outlet_id: OUTLET_B, product_name: "Sesame Oil", variant_name: null, quantity: 1, fulfil_status: "pending", retail_qr_scanned_at: null, event_location_id: null, event_listing_id: null, slot_starts_at: null, products: retailProduct },
    { id: "c1111111-1111-4111-8111-111111111111", order_id: ORDER_ID, vendor_id: OTHER_VENDOR_ID, outlet_id: OUTLET_A, product_name: "Postcard Set", variant_name: null, quantity: 1, fulfil_status: "pending", retail_qr_scanned_at: null, event_location_id: null, event_listing_id: null, slot_starts_at: null, products: retailProduct },
  ] as Array<Record<string, unknown>>,
};

function rows(table: string): Array<Record<string, unknown>> {
  if (table === "vendors") return [{ id: VENDOR_ID, name: "Ghee Hiang", status: database.vendorStatus, kind: "shop" }];
  if (table === "order_pickup_codes") return [{ order_id: ORDER_ID, code: "OABCDEFGHJK" }];
  if (table === "orders") return [{ id: ORDER_ID, display_id: "ORD-56855", status: database.orderStatus, user_id: CUSTOMER_ID }];
  if (table === "users") return [{ id: CUSTOMER_ID, full_name: "Customer Alice" }];
  if (table === "outlets") return [
    { id: OUTLET_A, name: "Jalan Burma", status: "active", vendor_id: VENDOR_ID },
    { id: OUTLET_B, name: "Jalan Macalister", status: "active", vendor_id: VENDOR_ID },
  ];
  if (table === "order_items") return database.orderItems.map((row) => ({ ...row, orders: { id: ORDER_ID, status: database.orderStatus, user_id: CUSTOMER_ID } }));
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

  it.each(["pending", "rejected"])("refuses a %s vendor", async (status) => {
    database.vendorStatus = status;
    const response = await scan({ rawValue: "O-ABCDE-FGHJK", outletId: OUTLET_A });
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("FORBIDDEN");
  });
});
