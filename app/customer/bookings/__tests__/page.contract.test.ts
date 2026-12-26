import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { getCustomerBreadcrumbModel } from "@/lib/customer/breadcrumbs";

const pageSource = readFileSync(
  resolve(process.cwd(), "app/customer/bookings/[id]/page.tsx"),
  "utf8",
);

describe("customer booking details", () => {
  it("uses the shared customer page frame and title alignment", () => {
    expect(pageSource).toContain('from "@/components/customer/customer-page-shell"');
    expect(pageSource).toContain("CustomerPageShell");
    expect(pageSource).toContain("CustomerPageTitle");
    expect(pageSource).toContain('<CustomerPageShell wide className="pt-0 sm:pt-0">');
  });

  it("shows the full receipt only when the order contains another booking at a different time", () => {
    expect(pageSource).toContain("getBookingForUser");
    expect(pageSource).toContain("getBookingsForOrder");
    expect(pageSource).toContain("booking.activityName");
    expect(pageSource).toContain("booking.slotStartsAt");
    expect(pageSource).toContain("BookingQrCode");
    expect(pageSource).toContain('tCustomer("ui.actions.requestRefund")');
    expect(pageSource).toContain('tCustomer("ui.actions.printReceipt")');
    expect(pageSource).toContain("/api/orders/${booking.orderId}/refund");
    expect(pageSource).toContain("window.print()");
    expect(pageSource).toContain("showFullReceipt");
    expect(pageSource).toContain('tCustomer("strictMigration.bookingReceipt.viewFullReceipt")');
    expect(pageSource).toContain("/customer/orders/${booking.orderId}");
    expect(pageSource).not.toContain("<BackLink");
    expect(getCustomerBreadcrumbModel("/customer/bookings/b1")).toMatchObject({ mode: "back", fallbackHref: "/customer/activity?tab=itinerary" });
    expect(pageSource).not.toContain("booking.qrCode");
    expect(pageSource).not.toContain("DEMO-QR");
  });

  it("uses semantic theme tokens instead of light-only receipt colors", () => {
    expect(pageSource).toContain("bg-card");
    expect(pageSource).toContain("bg-secondary/50");
    expect(pageSource).toContain("text-muted-foreground");
    expect(pageSource).toContain("border-border");
    for (const lightOnlyClass of [
      "bg-white",
      "bg-slate-50/70",
      "text-slate-500",
      "text-slate-400",
      "border-slate-100",
    ]) {
      expect(pageSource).not.toContain(lightOnlyClass);
    }
  });

  it("keeps booking facts compact and easy to scan on mobile", () => {
    expect(pageSource).toContain('className="grid gap-x-4 gap-y-4 p-4 min-[380px]:grid-cols-2 sm:gap-x-6 sm:gap-y-5 sm:p-6"');
    expect(pageSource).toContain("break-words text-sm font-bold text-foreground");
    expect(pageSource).not.toContain('tCustomer("ui.booking.confirmedInfo")');
  });

  it("uses the shared pass card and keeps the QR behind a button", () => {
    const ticketQr = readFileSync(
      resolve(process.cwd(), "components/customer/booking-qr-code.tsx"),
      "utf8",
    );
    expect(pageSource).toContain("CustomerQrPassCard");
    expect(pageSource).toContain("passLabel={booking.activityName}");
    expect(ticketQr).toContain('aria-haspopup="dialog"');
    expect(ticketQr).toContain('t("ui.pickupPasses.showQr")');
  });

  it("guards refund requests for zero-total bookings", () => {
    expect(pageSource).toContain("useState<number | null>(null)");
    expect(pageSource).toContain("(orderTotal === null || orderTotal > 0)");
  });
});
