#!/usr/bin/env node
/**
 * Gives the demo customer customer@demo.local one record of every kind the customer pages can show: orders in each
 * status, tickets, hotel stays, food, event pickup, cart, saved items, voucher, trip, reminders, notifications, support.
 * Orders carry the note "[customer-showcase]". No reviews (they would change public ratings) and no receipt emails.
 *
 * Every id is fixed and existing rows are left alone, so a rerun only adds what is missing.
 *   CUSTOMER_SHOWCASE_SEED=1 node scripts/seed-customer-showcase.mjs                add everything
 *   CUSTOMER_SHOWCASE_SEED=1 node scripts/seed-customer-showcase.mjs --only=KEY     add one order
 *   CUSTOMER_SHOWCASE_SEED=1 node scripts/seed-customer-showcase.mjs --cleanup      remove these rows (with --only: one order)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

if (process.env.CUSTOMER_SHOWCASE_SEED !== "1") {
  console.error("Refusing to write to the remote database without CUSTOMER_SHOWCASE_SEED=1.");
  process.exit(1);
}
if (process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production") {
  console.error("Demo data cannot be written from a production runtime.");
  process.exit(1);
}

for (const line of fs.existsSync(".env.local") ? fs.readFileSync(".env.local", "utf8").split(/\r?\n/) : []) {
  const match = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, "");
}
const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: serviceKey } = process.env;
if (!url || !serviceKey) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

const db = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const USER_ID = "77a30583-f59c-4092-85ec-c75af42db428";
const USER_EMAIL = "customer@demo.local";
const NOTE = "[customer-showcase]";
const ONLY = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7);
const CLEANUP = process.argv.includes("--cleanup");

const id = (key) => {
  const hex = crypto.createHash("md5").update(`customer-showcase:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
};
const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const must = ({ data, error }, label) => {
  if (error) throw new Error(`${label}: ${error.message}`);
  return data;
};
const add = async (table, rows, onConflict = "id") => {
  if (rows.length) must(await db.from(table).upsert(rows, { onConflict, ignoreDuplicates: true }), table);
};

const FUNICULAR = { product_id: "56a96b31-b282-4529-a9b9-34f5a9a253ae", outlet_id: "e686fa64-59f8-a809-8e04-a67372b27261" };
const PURI = "809e61ce-d9d8-7fdd-6f3f-14a745fe65f6";
const DELUXE = { product_id: "5cfa3107-25b5-4a5c-a306-d3058de06ae9", outlet_id: PURI };
const FAMILY = { product_id: "9bceda2c-b2c8-4658-a59a-9fc7acc8cb34", outlet_id: PURI };
const SUITE = { product_id: "554a85a1-b933-7aa0-773c-1e58c0f2d4b2", outlet_id: PURI };
const SLIPPERS = { product_id: "a79e8798-b72b-8b92-4a24-334323018047", outlet_id: "132c8067-6ef2-d244-fd00-536904310c5f", variant_id: "309a21b0-8c2e-12b7-e9ec-c38f0287a402" };
const PASTRY = { product_id: "9363d1fc-5704-8a51-f7f4-dfc1f03bfc9e", outlet_id: "d79ff45b-4a02-a029-3dc9-8c5adfeed19f", variant_id: "3d56f1c2-b5b4-b243-cad5-7dd6e3030352" };
const CHENDUL_OUTLET = "5cef7583-2294-8350-934a-4f843bca5dfc";
const WANTAN = { product_id: "31f450a9-7c15-488f-a3c9-2cc2845aebe6", outlet_id: CHENDUL_OUTLET, variant_id: "d1b8c244-7f74-43a5-8559-e077eca7e569" };
const ICE_KACANG = { product_id: "32c169ec-84ad-5d19-33cb-d56ed1fe9af9", outlet_id: CHENDUL_OUTLET, variant_id: "8d94241b-5e5e-40ad-842d-e8dec33fd1d9" };
const AUDIO_GUIDE = { product_id: "424b8305-9829-481c-a5d1-1f34769dc2b0", outlet_id: "47b9a89c-6011-46fa-a89c-190aa8e9e7a5" };
// The same stall item, location and pickup time this customer has reserved before.
const EVENT_ITEM = {
  vendor_id: "1aa86fbf-d6af-9dfa-08f0-8ab112bcea3f", product_name: "Kari Kambing", unit_price: 14, image_url: "hameediyah-kari-kambing.jpg",
  variant_name: "Main location · 10:00–21:30", event_listing_id: "74f41880-4572-4e5a-8a3b-6cd09900f390",
  event_location_id: "3daf39c2-2133-46e7-b9f5-c5a658e0d1ae", pickup_slot_id: "b4e7bf0d-d079-46f3-a421-66f2403b7666",
  pickup_date: "2027-02-20", slot_starts_at: "2027-02-20T02:00:00Z",
};
const stay = (specialRequest = null) => ({ primaryGuestName: "Aina Rahman", additionalGuestNames: ["Daniel Lee"], adults: 2, estimatedArrival: "15:00-18:00", specialRequest });

/** line: product, quantity, optional slot time, booking status, nights, food mode. done = handed over or admitted. */
const ORDERS = [
  { key: "ticket-upcoming", status: "paid", age: 1, lines: [{ ...FUNICULAR, at: "2027-01-04T02:00:00Z", booking: "confirmed" }] },
  { key: "ticket-group", status: "paid", age: 2, lines: [{ ...FUNICULAR, quantity: 8, at: "2027-01-05T06:00:00Z", booking: "confirmed" }] },
  { key: "ticket-completed", status: "completed", age: 16, lines: [{ ...FUNICULAR, quantity: 2, at: "2026-12-12T02:00:00Z", booking: "checked_in", done: true }] },
  { key: "ticket-no-show", status: "paid", age: 17, lines: [{ ...FUNICULAR, at: "2026-12-13T06:00:00Z", booking: "no_show" }] },
  { key: "hotel-upcoming", status: "paid", age: 3, lines: [{ ...DELUXE, nights: 2, at: "2027-01-15T07:00:00Z", booking: "confirmed", stay_details: stay("High floor if possible") }] },
  { key: "hotel-completed", status: "completed", age: 45, lines: [{ ...FAMILY, nights: 3, at: "2026-11-20T07:00:00Z", booking: "checked_in", done: true, stay_details: stay() }] },
  { key: "hotel-cancelled", status: "cancelled", age: 9, lines: [{ ...SUITE, nights: 1, at: "2027-01-22T07:00:00Z", booking: "cancelled", stay_details: stay() }] },
  { key: "options-paid", status: "paid", age: 4, lines: [{ ...SLIPPERS }] },
  { key: "retail-completed", status: "completed", age: 20, lines: [{ ...PASTRY, quantity: 3, done: true }] },
  { key: "food-dine-in", status: "paid", age: 0, lines: [{ ...WANTAN, quantity: 2, food: "dine_in" }, { ...ICE_KACANG, food: "dine_in" }] },
  { key: "food-takeaway-completed", status: "completed", age: 12, lines: [{ ...ICE_KACANG, quantity: 2, food: "takeaway", done: true }] },
  { key: "digital", status: "paid", age: 6, lines: [{ ...AUDIO_GUIDE }] },
  { key: "event-pickup", status: "paid", age: 1, lines: [{ ...EVENT_ITEM, quantity: 2 }] },
  { key: "awaiting-payment", status: "pending_payment", age: 0, lines: [{ ...PASTRY, quantity: 2 }] },
  { key: "refunded", status: "refunded", age: 14, lines: [{ ...SLIPPERS }] },
  { key: "mixed", status: "paid", age: 1, lines: [{ ...FUNICULAR, quantity: 2, at: "2027-01-06T02:00:00Z", booking: "confirmed" }, { ...PASTRY }, { ...WANTAN, food: "takeaway" }] },
];
const PAYMENT_STATUS = { paid: "succeeded", completed: "succeeded", refunded: "refunded", cancelled: "cancelled", pending_payment: "pending" };

async function findSlot(line) {
  const slot = must(await db.from("booking_slots").select("id,capacity")
    .eq("product_id", line.product_id).eq("outlet_id", line.outlet_id).eq("starts_at", line.at).maybeSingle(), "booking_slots");
  if (!slot || slot.capacity <= 1) throw new Error(`No shared slot for ${line.product_id} at ${line.at}`);
  return slot.id;
}

async function readCatalogue(orders) {
  const productIds = [...new Set(orders.flatMap((order) => order.lines.flatMap((line) => line.product_id ?? [])))];
  const products = must(await db.from("products").select("id,name,vendor_id,base_price,product_variants(id,name),outlet_offers(outlet_id,price,status)").in("id", productIds), "products");
  return new Map(products.map((product) => [product.id, product]));
}

async function addOrder(order, catalogue) {
  const orderId = id(`order:${order.key}`);
  const isPaid = order.status === "paid" || order.status === "completed";
  const createdAt = daysAgo(order.age);
  const items = [], bookings = [], passes = [];

  for (const [index, line] of order.lines.entries()) {
    const { at, booking, food, done, quantity = 1, nights = 1, ...columns } = line;
    const itemId = id(`item:${order.key}:${index}`);
    const slotId = at ? await findSlot(line) : null;
    const product = catalogue.get(line.product_id);
    if (line.product_id && !product) throw new Error(`Product ${line.product_id} is missing`);
    const unitPrice = Number(line.unit_price ?? product.outlet_offers.find((offer) => offer.outlet_id === line.outlet_id && offer.status === "active")?.price ?? product.base_price);
    const isClosed = order.status === "cancelled" || order.status === "refunded";
    items.push({
      ...(product && {
        vendor_id: product.vendor_id, product_name: product.name,
        variant_name: product.product_variants.find((variant) => variant.id === line.variant_id)?.name ?? null,
      }),
      ...columns, id: itemId, order_id: orderId, slot_id: slotId, slot_starts_at: at ?? line.slot_starts_at ?? null, quantity, nights, unit_price: unitPrice,
      line_total: Math.round(unitPrice * quantity * nights * 100) / 100, food_fulfilment_mode: food ?? null,
      fulfil_status: isClosed ? "cancelled" : done ? "fulfilled" : "pending", fulfilled_at: done ? at ?? createdAt : null, created_at: createdAt,
    });
    if (!booking) continue;
    const bookingId = id(`booking:${order.key}:${index}`);
    bookings.push({
      id: bookingId, order_item_id: itemId, slot_id: slotId, customer_id: USER_ID, status: booking, created_at: createdAt,
      check_in_at: booking === "checked_in" ? at : null, cancelled_at: booking === "cancelled" ? createdAt : null,
    });
    if (isPaid) passes.push({
      id: id(`pass:${order.key}:${index}`), booking_id: bookingId, order_item_id: itemId, customer_id: USER_ID,
      policy: quantity > 1 ? "group_entry" : "single_entry", entry_limit: quantity, entries_used: done ? quantity : 0,
      status: done ? "fully_redeemed" : booking === "no_show" ? "expired" : "active", created_at: createdAt,
    });
  }

  const total = Math.round(items.reduce((sum, item) => sum + item.line_total, 0) * 100) / 100;
  // The receipt trigger skips an order whose outbox key exists, so this closed row must be in place first.
  await add("email_outbox", [{ event_key: `order-receipt:${orderId}`, user_id: USER_ID, to_email: USER_EMAIL, event_type: "checkout_succeeded", status: "cancelled", payload: { receiptOrderId: orderId, showcase: true } }], "event_key");
  // Final states go in directly: changing an order's status would run settlement, stock and refund triggers.
  await add("orders", [{
    id: orderId, user_id: USER_ID, status: order.status, subtotal: total, discount_amount: 0, total_amount: total, payment_method: "ewallet",
    contact_email: USER_EMAIL, contact_name: "Playwright Profile Complete", notes: NOTE, created_at: createdAt,
    paid_at: isPaid || order.status === "refunded" ? createdAt : null, completed_at: order.status === "completed" ? daysAgo(Math.max(order.age - 5, 0)) : null,
    cancelled_at: order.status === "cancelled" ? createdAt : null, paid_effects_processed_at: isPaid || order.status === "refunded" ? createdAt : null,
  }]);
  await add("order_items", items);
  await add("payments", [{
    id: id(`payment:${order.key}`), order_id: orderId, method: "ewallet", provider: "tng_ewallet_simulator", amount: total, gateway_ref: "DEMO-MOCK",
    status: PAYMENT_STATUS[order.status], is_live: false, created_at: createdAt, processed_at: isPaid ? createdAt : null,
  }]);
  await add("bookings", bookings);
  await add("ticket_passes", passes);
  if (order.status === "refunded") await add("refunds", [{
    id: id(`refund:${order.key}`), payment_id: id(`payment:${order.key}`), order_id: orderId, amount: total, status: "processed", refund_scope: "full_order",
    reason_code: "mistake", reason: "Ordered the wrong size", auto_process: false, created_at: createdAt, processed_at: daysAgo(order.age - 2),
  }]);
  console.log(`order ${order.key}: ${order.status}, RM${total.toFixed(2)}, ${orderId}`);
}

const TICKETS = [
  { key: "in-progress", subject: "Can I change my hotel arrival time?", body: "I will arrive after 9 pm instead of the afternoon.", category: "booking", status: "in_progress", age: 2, reply: "We have asked the hotel and will confirm with you soon." },
  { key: "resolved", subject: "Which gate do I use at Penang Hill?", body: "My ticket does not say where to enter.", category: "booking", status: "resolved", age: 15, reply: "Please use the express lane at the Lower Station and show your QR code." },
  { key: "closed", subject: "Receipt for my pastry order", body: "Where can I find the receipt?", category: "payment", status: "closed", age: 19, reply: "Open the order and choose Receipt." },
];
const TRIP_STOPS = [
  { date: "2027-01-04", time: "10:00", ...FUNICULAR, label: "Funicular Return Ticket (Adult, MyKad Express Lane)", sublabel: "Ayer Itam", lat: 5.408263, lng: 100.27734 },
  { date: "2027-01-04", time: "13:30", ...WANTAN, label: "Fried Wantan", sublabel: "George Town", lat: 5.41714, lng: 100.330674 },
  { date: "2027-01-05", time: "11:00", ...PASTRY, label: "Tau Sar Pneah (Box of 20)", sublabel: "George Town", lat: 5.42074, lng: 100.315412 },
];
const SAVED_PRODUCTS = [FUNICULAR, SLIPPERS, PASTRY, WANTAN, DELUXE].map((item) => item.product_id);
const SAVED_STATES = ["Penang", "Melaka", "Sabah"];
const REMINDER_CAMPAIGNS = ["d619a26c-f6f0-4c45-bac1-ebd3ec3f91d2", "ececcc6d-58e3-418f-b2b2-0e19ea28c84e"];
const VOUCHER_ID = "9d5771f9-c98c-45c0-90b7-d8da0c920994";
const NOTIFICATIONS = [
  { key: "support", type: "support_reply", category: "support", title: "Support replied to your ticket", body: TICKETS[0].reply, link: `/customer/support/${id("ticket:in-progress")}`, age: 1 },
  { key: "ticket", type: "booking_reminder", category: "bookings", title: "Your Penang Hill visit is coming up", body: "4 January 2027, 10:00 AM. Your QR code is in the order.", link: `/customer/orders/${id("order:ticket-upcoming")}`, age: 1 },
  { key: "refund", type: "order_refunded", category: "orders", title: "Your refund is complete", body: "Nyonya Beaded Slippers, RM180.00.", link: `/customer/orders/${id("order:refunded")}`, age: 12, read: true },
];

async function addAccountRecords() {
  await add("customer_wishlists", SAVED_PRODUCTS.map((product_id) => ({ id: id(`wish:${product_id}`), user_id: USER_ID, product_id })), "user_id,product_id");
  await add("customer_saved_outlets", [{ id: id("saved-outlet"), user_id: USER_ID, outlet_id: PURI }], "user_id,outlet_id");
  await add("customer_saved_destinations", SAVED_STATES.map((destination_state) => ({ id: id(`state:${destination_state}`), user_id: USER_ID, destination_state })), "user_id,destination_state");

  const voucher = must(await db.from("vouchers").select("valid_until").eq("id", VOUCHER_ID).maybeSingle(), "vouchers");
  if (voucher) await add("customer_voucher_claims", [{ id: id("voucher"), voucher_id: VOUCHER_ID, user_id: USER_ID, status: "claimed", expires_at: voucher.valid_until }], "voucher_id,user_id");

  await add("trips", [{ id: id("trip"), user_id: USER_ID, name: "Penang long weekend", start_date: "2027-01-04", end_date: "2027-01-06" }]);
  await add("trip_items", TRIP_STOPS.map((stop, sequence) => ({
    id: id(`stop:${sequence}`), trip_id: id("trip"), experience_id: stop.product_id, outlet_id: stop.outlet_id, sequence, source: "vendor",
    scheduled_date: stop.date, scheduled_time: stop.time, lat: stop.lat, lng: stop.lng, label: stop.label, sublabel: stop.sublabel,
  })));

  const reminded = new Set(must(await db.from("promotion_campaign_reminders").select("campaign_id").eq("user_id", USER_ID), "reminders").map((row) => row.campaign_id));
  await add("promotion_campaign_reminders", REMINDER_CAMPAIGNS.filter((campaign) => !reminded.has(campaign)).map((campaign_id) => ({ id: id(`reminder:${campaign_id}`), user_id: USER_ID, campaign_id })));

  const admin = must(await db.from("support_ticket_replies").select("sender_id").eq("sender_role", "admin").limit(1).maybeSingle(), "support staff");
  await add("support_tickets", TICKETS.map(({ key, subject, body, category, status, age }) => ({
    id: id(`ticket:${key}`), user_id: USER_ID, subject, body, category, status, created_at: daysAgo(age), last_reply_at: daysAgo(age - 1),
    resolved_at: status === "resolved" || status === "closed" ? daysAgo(age - 1) : null,
  })));
  if (admin) await add("support_ticket_replies", TICKETS.map(({ key, reply, age }) => ({ id: id(`reply:${key}`), ticket_id: id(`ticket:${key}`), sender_id: admin.sender_id, sender_role: "admin", body: reply, created_at: daysAgo(age - 1) })));

  await add("notifications", NOTIFICATIONS.map(({ key, age, read, ...row }) => ({ ...row, id: id(`notice:${key}`), user_id: USER_ID, created_at: daysAgo(age), read_at: read ? daysAgo(age - 1) : null })));

  const carts = must(await db.from("carts").select("id").eq("user_id", USER_ID).limit(1), "carts");
  if (!carts.length) throw new Error("The demo customer has no cart");
  const cartLines = [
    { key: "options", variant_id: SLIPPERS.variant_id, outlet_id: SLIPPERS.outlet_id, quantity: 1 },
    { key: "food", variant_id: WANTAN.variant_id, outlet_id: CHENDUL_OUTLET, quantity: 2 },
    { key: "ticket", slot_id: await findSlot({ ...FUNICULAR, at: "2027-01-05T02:00:00Z" }), outlet_id: FUNICULAR.outlet_id, quantity: 2 },
    { key: "hotel", slot_id: await findSlot({ ...SUITE, at: "2027-01-08T07:00:00Z" }), outlet_id: PURI, quantity: 1, nights: 2, stay_details: stay() },
  ];
  // One at a time: a batch would send null for the columns a line leaves out. A zero price means "use the current price".
  for (const { key, ...line } of cartLines) await add("cart_items", [{ ...line, id: id(`cart:${key}`), cart_id: carts[0].id, unit_price: 0 }]);
  console.log("cart, saved items, voucher, trip, reminders, tickets and notifications are in place");
}

async function cleanup(orders) {
  const remove = async (table, column, values) => { if (values.length) must(await db.from(table).delete().in(column, values), `delete ${table}`); };
  const orderIds = orders.map((order) => id(`order:${order.key}`));
  const lineIds = (kind) => orders.flatMap((order) => order.lines.map((_, index) => id(`${kind}:${order.key}:${index}`)));
  await remove("refunds", "id", orders.map((order) => id(`refund:${order.key}`)));
  await remove("ticket_passes", "id", lineIds("pass"));
  await remove("bookings", "id", lineIds("booking"));
  await remove("payments", "id", orders.map((order) => id(`payment:${order.key}`)));
  await remove("order_items", "id", lineIds("item"));
  await remove("orders", "id", orderIds);
  await remove("email_outbox", "event_key", orderIds.map((orderId) => `order-receipt:${orderId}`));
  if (!ONLY) {
    await remove("cart_items", "id", ["options", "food", "ticket", "hotel"].map((key) => id(`cart:${key}`)));
    await remove("notifications", "id", NOTIFICATIONS.map(({ key }) => id(`notice:${key}`)));
    await remove("support_tickets", "id", TICKETS.map(({ key }) => id(`ticket:${key}`)));
    await remove("promotion_campaign_reminders", "id", REMINDER_CAMPAIGNS.map((campaign) => id(`reminder:${campaign}`)));
    await remove("trips", "id", [id("trip")]);
    await remove("customer_voucher_claims", "id", [id("voucher")]);
    await remove("customer_saved_destinations", "id", SAVED_STATES.map((state) => id(`state:${state}`)));
    await remove("customer_saved_outlets", "id", [id("saved-outlet")]);
    await remove("customer_wishlists", "id", SAVED_PRODUCTS.map((product) => id(`wish:${product}`)));
  }
  console.log(`removed ${ONLY ?? "every showcase record"}`);
}

const user = must(await db.from("users").select("email").eq("id", USER_ID).maybeSingle(), "users");
if (user?.email !== USER_EMAIL) throw new Error("The demo customer was not found; nothing was written.");
const selected = ONLY ? ORDERS.filter((order) => order.key === ONLY) : ORDERS;
if (!selected.length) throw new Error(`Unknown order "${ONLY}". Known: ${ORDERS.map((order) => order.key).join(", ")}`);

if (CLEANUP) {
  await cleanup(selected);
} else {
  const catalogue = await readCatalogue(selected);
  for (const order of selected) await addOrder(order, catalogue);
  if (!ONLY) await addAccountRecords();
}
