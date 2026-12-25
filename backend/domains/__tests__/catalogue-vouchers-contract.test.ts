import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("catalogue voucher checkout scope", () => {
  it("only exposes approved active online-capable vendor vouchers to cart and checkout", () => {
    const source = readFileSync(resolve(process.cwd(), "backend/domains/catalogue.ts"), "utf8");
    const getVouchers = source.slice(source.indexOf("export async function getVouchers"), source.indexOf("// Customer selectors"));
    expect(getVouchers).toContain('.eq("is_active", true)');
    expect(getVouchers).toContain('.eq("review_status", "approved")');
    expect(getVouchers).toContain('.in("redemption_mode", ["online", "both"])');
    expect(getVouchers).toContain('.eq("vendor_review_status", "approved")');
  });

  it("holds codes from the address to the same rules as the voucher list", () => {
    const source = readFileSync(resolve(process.cwd(), "backend/domains/catalogue.ts"), "utf8");
    const byCodes = source.slice(source.indexOf("export async function getVouchersByCodes"), source.indexOf("// Customer selectors"));
    expect(byCodes).toContain('.eq("is_active", true)');
    expect(byCodes).toContain('.eq("review_status", "approved")');
    expect(byCodes).toContain('.in("redemption_mode", ["online", "both"])');
    expect(byCodes).toContain('.eq("vendor_review_status", "approved")');
    expect(byCodes).toContain('.in("code", codes.map(normalizeVoucherCode))');
  });

  it("maps vendor and outlet IDs so the cart can filter unrelated vouchers", () => {
    const source = readFileSync(resolve(process.cwd(), "backend/domains/catalogue.ts"), "utf8");
    const mapper = source.slice(source.indexOf("function mapVoucher"), source.indexOf("export async function getVouchers"));
    expect(mapper).toContain("vendorId: row.vendor_id");
    expect(mapper).toContain("outletId: row.outlet_id ?? undefined");
  });
});
