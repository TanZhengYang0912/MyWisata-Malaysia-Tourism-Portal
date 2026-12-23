import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isClaimUsable } from "@/lib/customer/voucher-claims";

const ticketSource = readFileSync(resolve(process.cwd(), "components/vouchers/voucher-ticket.tsx"), "utf8");
const customerSource = readFileSync(resolve(process.cwd(), "app/customer/vouchers/voucher-hub-client.tsx"), "utf8");

describe("voucher barcode contract", () => {
  it("exposes a real Code 128 barcode slot in the shared voucher ticket", () => {
    expect(ticketSource).toContain("barcodeValue");
    expect(ticketSource).toContain("VoucherBarcode");
  });

  it("renders the barcode only from a claimed in-store-capable voucher", () => {
    expect(customerSource).toContain("barcodeValue");
    expect(customerSource).toContain('["in_store", "both"]');
    expect(customerSource).toContain("voucher.claim?.storeToken");
  });

  it("gates the voucher code behind usable claimed status so unclaimed, redeemed, or expired deals do not leak promo codes", () => {
    expect(customerSource).toContain("const usableClaim = Boolean(!voucher.unavailable && voucher.claim && isClaimUsable(voucher.claim));");
    expect(customerSource).toContain("code: usableClaim ? voucher.code : null");
    expect(customerSource).toContain('barcodeValue: usableClaim && ["in_store", "both"].includes(voucher.redemptionMode)');

    const now = new Date("2026-12-14T00:00:00Z");
    expect(isClaimUsable({ status: "claimed", expiresAt: null, now })).toBe(true);
    expect(isClaimUsable({ status: "claimed", expiresAt: "2027-01-01T00:00:00Z", now })).toBe(true);
    expect(isClaimUsable({ status: "claimed", expiresAt: "2026-12-13T23:59:59Z", now })).toBe(false);
    expect(isClaimUsable({ status: "redeemed", expiresAt: "2027-01-01T00:00:00Z", now })).toBe(false);
    expect(isClaimUsable({ status: "expired", expiresAt: "2027-01-01T00:00:00Z", now })).toBe(false);
    expect(isClaimUsable({ status: "revoked", expiresAt: "2027-01-01T00:00:00Z", now })).toBe(false);
  });
});
