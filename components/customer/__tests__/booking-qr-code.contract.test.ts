import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentSource = readFileSync(
  resolve(process.cwd(), "components/customer/booking-qr-code.tsx"),
  "utf8",
);

const locales = ["en", "zh-CN", "ms"] as const;

describe("customer booking QR enlarge interaction", () => {
  it("shows a pending state while the initial order pass is being issued", () => {
    expect(componentSource).toContain("useState(Boolean(orderId && !refreshManagedByParent && !qrPayload))");
    expect(componentSource).toContain('refreshing ? t("ui.booking.qrPreparing") : t("ui.booking.qrUnavailable")');

    for (const locale of locales) {
      const copy = JSON.parse(readFileSync(
        resolve(process.cwd(), `app/i18n/locales/${locale}/customer.json`),
        "utf8",
      )) as { ui: { booking: Record<string, string> } };

      expect(copy.ui.booking.qrPreparing).toBeTruthy();
    }
  });

  it("offers an accessible button and shared dialog with a crisp enlarged QR", () => {
    expect(componentSource).toContain("DialogContent");
    expect(componentSource).toContain("aria-label={`${showQrLabel}: ${buttonTargetLabel}`}");
    expect(componentSource).toContain('className="hidden print:block max-w-full rounded-xl bg-white shadow-sm"');
    expect(componentSource).toContain("QRCode.toDataURL");
    expect(componentSource).toContain("getCustomerPassQrOptions(320)");
    expect(componentSource).toContain("buildTicketPassQrPayload({");
    expect(componentSource).toContain("ticketCode: ticket.ticketCode");
    expect(componentSource).toContain("currentQrPayload && enlargedQr?.payload === currentQrPayload ? enlargedQr.dataUrl : undefined");
    expect(componentSource).toContain("if (!ticket) return;");
    expect(componentSource).not.toContain("setLiveToken(ticket?.passToken)");
  });

  it("provides translated enlarge instructions and accessible dialog copy", () => {
    for (const locale of locales) {
      const copy = JSON.parse(readFileSync(
        resolve(process.cwd(), `app/i18n/locales/${locale}/customer.json`),
        "utf8",
      )) as { ui: { booking: Record<string, string> } };

      expect(copy.ui.booking.qrEnlargeAction).toBeTruthy();
      expect(copy.ui.booking.qrEnlargeDescription).toBeTruthy();
    }
  });

  it("provides translated merchant and outlet copy for the live ticket identity", () => {
    for (const locale of locales) {
      const copy = JSON.parse(readFileSync(
        resolve(process.cwd(), `app/i18n/locales/${locale}/customer.json`),
        "utf8",
      )) as { ui: { labels: Record<string, string> } };

      expect(copy.ui.labels.providedBy).toBeTruthy();
      expect(copy.ui.labels.outlet).toBeTruthy();
    }
  });
});
