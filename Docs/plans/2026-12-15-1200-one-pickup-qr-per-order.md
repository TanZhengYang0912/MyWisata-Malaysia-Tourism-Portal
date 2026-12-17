# One pickup QR per order

Status: approved 2026-12-15 (user chose: pickups only, tick boxes pre-ticked, replace per-item QRs)

## Context

A regular cart order can hold retail and food items from several vendors and
outlets. Today the customer gets one `P-` QR per retail item and one `F-` QR per
food outlet, so a 4-item order shows up to 4 QRs. The client wants one QR per
order: the customer shows it at each shop, and each shop sees only its own items
from that order. My Pass (one QR across all orders) is under maintenance because
the vendor had to choose across orders; an order QR keeps the choice with the
customer (which order they show).

## Decisions

- New `O-` short code, one per order, stored in `order_pickup_codes`.
- Covers retail pickups and food orders only. Tickets/bookings keep their own QR;
  event pickups keep their `E-` QR (event checkout is one item per order).
- Scanning at an outlet lists only that outlet's open pickups from that order,
  pre-ticked, on the existing customer-pass scanner screen (vendor may untick).
- Order page shows the one order QR; retail/food cards stay as item + status
  lists without their own QR. Old `P-`/`F-` codes remain valid in the scanner.
- Out of scope: tickets, vouchers, event pickups, My Pass, admin screens.

## Phases

1. Migration `order_pickup_codes` (service_role only, RLS on, code format check).
   Must be applied before the app change is deployed.
2. `lib/pickup-code.ts`: `order` kind (`O` prefix).
   `lib/checkout/order-pickup-passes.ts`: `loadOrCreateOrderPickupCode`.
3. `qr-passes` route: return `orderCode` when any retail/food pickup is pending;
   stop issuing new `P-`/`F-` codes.
4. `customer-pass-aggregator.ts`: optional `orderId` on outlet scope (filter by
   order, skip bookings and vouchers). Scanner `resolve`: accept `O-` codes at an
   outlet only.
5. Customer order page: order QR section; retail/food cards point to it.
   Vendor scanner shows the order number for an order scan.

## Verification

- Unit tests: order code format, qr-passes `orderCode`, scanner resolves an `O-`
  code to this outlet's items only, rejects other vendor / event context / unpaid.
- lint, tsc, verify:i18n, affected tests.

## Resource and lifecycle

- One code row per order, created lazily on first view, idempotent upsert
  (unique `order_id`); deleted with the order (cascade). No new files stored.
- Scan lookup is a key lookup by `code` (unique index) plus the existing bounded
  outlet query, now narrowed by `order_id`.
