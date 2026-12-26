import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("customer QR pass card contract", () => {
  it("uses one shared card for event pickups and admission tickets", () => {
    expect(read("components/customer/event-pickup-qr-codes.tsx")).toContain("<CustomerQrPassCard");
    expect(read("app/customer/orders/[id]/order-pickup-qr-codes.tsx")).toContain("<CustomerQrPassCard");
    expect(read("app/customer/bookings/[id]/page.tsx")).toContain("<CustomerQrPassCard");
  });

  it("keeps provider labels only where the pass title is not the merchant", () => {
    const ticketQr = read("components/customer/booking-qr-code.tsx");
    const orderPickupQr = read("app/customer/orders/[id]/order-pickup-qr-codes.tsx");
    const bookingDetails = read("app/customer/bookings/[id]/page.tsx");

    expect(ticketQr).not.toContain('t("ui.labels.vendor")');
    expect(orderPickupQr).toContain('t("ui.labels.providedBy", { vendor: ticket.vendorName })');
    expect(orderPickupQr).toContain('t("ui.labels.outlet")');
    expect(bookingDetails).toContain('tCustomer("ui.labels.providedBy",');
    expect(bookingDetails).toContain('tCustomer("ui.labels.outlet")');
  });

  it("puts the pass details before the code action", () => {
    const card = read("components/customer/customer-qr-pass-card.tsx");

    expect(card).toContain('data-qr-pass-card="true"');
    expect(card.indexOf('data-qr-pass-details="true"')).toBeLessThan(card.indexOf('data-qr-pass-code="true"'));
  });
});
