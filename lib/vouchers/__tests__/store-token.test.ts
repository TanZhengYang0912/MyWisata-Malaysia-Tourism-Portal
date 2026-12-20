import { describe, expect, it } from "vitest";
import { signVoucherStoreToken, verifyVoucherStoreToken, voucherTokenFingerprint } from "@/lib/vouchers/store-token";

describe("voucher store token", () => {
  it("round-trips a signed claim token and rejects tampering", () => {
    const token = signVoucherStoreToken(
      { claimId: "claim-1", voucherId: "voucher-1", outletId: "outlet-1", exp: 2_000_000_000 },
      "test-secret",
    );

    expect(verifyVoucherStoreToken(token, "test-secret", 1_000_000_000)).toMatchObject({
      valid: true,
      payload: { kind: "voucher_claim", claimId: "claim-1", voucherId: "voucher-1", outletId: "outlet-1" },
    });
    expect(verifyVoucherStoreToken(`${token}x`, "test-secret", 1_000_000_000).valid).toBe(false);
    expect(voucherTokenFingerprint(token)).toHaveLength(64);
  });

  it("fails closed in production when dedicated signing secrets are missing", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevVoucherSecret = process.env.VOUCHER_STORE_TOKEN_SECRET;
    const prevTicketSecret = process.env.TICKET_QR_SECRET;
    const prevServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      delete process.env.VOUCHER_STORE_TOKEN_SECRET;
      delete process.env.TICKET_QR_SECRET;
      process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key-must-not-be-used";

      expect(() => signVoucherStoreToken({ claimId: "claim-1", voucherId: "voucher-1", exp: 2_000_000_000 }))
        .toThrow(/Missing VOUCHER_STORE_TOKEN_SECRET/);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
      if (prevVoucherSecret !== undefined) process.env.VOUCHER_STORE_TOKEN_SECRET = prevVoucherSecret;
      else delete process.env.VOUCHER_STORE_TOKEN_SECRET;
      if (prevTicketSecret !== undefined) process.env.TICKET_QR_SECRET = prevTicketSecret;
      else delete process.env.TICKET_QR_SECRET;
      if (prevServiceKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevServiceKey;
      else delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    }
  });
});
