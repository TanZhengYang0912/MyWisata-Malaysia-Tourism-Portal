import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { getVendorNavigationSections } from "@/lib/vendor/navigation";

function read(path: string) {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

describe("Vendor camera scanner contract", () => {
  it("has one role-aware scanner route and camera decoder", () => {
    const page = read("app/vendor/scanner/page.tsx");
    const scanner = read("components/vendor/redemption-scanner.tsx");
    expect(page).toContain("RedemptionScanner");
    expect(scanner).toContain("BrowserMultiFormatReader");
    expect(scanner).toContain("getUserMedia");
    expect(scanner).toContain("BarcodeFormat.CODE_128");
  });

  it("shows auth and outlet loading failures instead of a blank scanner page", () => {
    const page = read("app/vendor/scanner/page.tsx");
    expect(page).toContain("authLoading");
    expect(page).toContain('role="status"');
    expect(page).toContain('role="alert"');
    expect(page).not.toContain("if (!vendorId) return null;");
  });

  it("requires resolve before redeem and keeps the scanner only in outlet manager navigation", () => {
    const scanner = read("components/vendor/redemption-scanner.tsx");
    expect(scanner).toContain("/scanner/resolve");
    expect(scanner).toContain("/scanner/redeem-voucher");
    expect(scanner).toContain('ui.scanner.confirm');
    expect(getVendorNavigationSections(true).flatMap((section) => section.items.map((item) => item.href))).toContain("/vendor/scanner");
    expect(getVendorNavigationSections(false).flatMap((section) => section.items.map((item) => item.href))).not.toContain("/vendor/scanner");
    expect(scanner).toContain("outlets.length > 1");
    expect(scanner).toContain("result.pass?.policy === 'group_entry'");
    expect(scanner).toContain("oneEntryPerScan");
  });

  it("clears stale ticket results and caps group admissions at the current remaining guest count", () => {
    const scanner = read("components/vendor/redemption-scanner.tsx");
    expect(scanner).toContain("setResult(null);\n    setScanError(\"\");");
    expect(scanner).toContain("const ticketRemaining = result?.kind === \"ticket\"");
    expect(scanner).toContain("Math.min(ticketRemaining ?? 1");
  });

  it("places recent activity beside the live scanner and keeps manual entry in the toolbar modes", () => {
    const scanner = read("components/vendor/redemption-scanner.tsx");
    expect(scanner).toContain('lg:grid-cols-[minmax(0,1.2fr)_minmax(340px,0.8fr)]');
    expect(scanner).toContain('value={activeTab}');
    expect(scanner).toContain('mode === "scanner"');
    expect(scanner).toContain('recentLogs.slice(0, 4)');
    expect(scanner).toContain('sm:grid-cols-2');
    expect(scanner).toContain('Recent activity panel');
    expect(scanner).toContain('t("ui.scanner.manualTab"');
  });

  it("shows the admitted ticket count for every scan in recent activity and history", () => {
    const scanner = read("components/vendor/redemption-scanner.tsx");
    expect(scanner.match(/item\.item\.details/g)).toHaveLength(3);
  });

  it("does not silently choose the first of multiple outlets and carries event reservation context", () => {
    const scanner = read("components/vendor/redemption-scanner.tsx");
    const reservations = read("app/vendor/event-orders/page.tsx");
    expect(scanner).toContain("outlets.length === 1 ? outlets[0]?.id ?? \"\" : \"\"");
    expect(scanner).toContain('payload.error?.code === "FOOD_ORDER_FULFILLED"');
    expect(scanner).toContain('item.kind === "food_order" ? t("ui.scanner.foodOrderKind")');
    expect(reservations).toContain("locationId=");
    expect(reservations).toContain("date=");
  });
});
