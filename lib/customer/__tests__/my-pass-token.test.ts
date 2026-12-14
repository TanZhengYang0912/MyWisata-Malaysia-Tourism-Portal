import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CustomerPassSigningConfigError,
  issueCustomerPassToken,
  verifyCustomerPassToken,
} from "@/lib/customer/my-pass-token";

const VALID_PRIMARY_SECRET = "primary-customer-pass-secret-at-least-32-chars";
const VALID_FALLBACK_SECRET = "ticket-qr-fallback-secret-at-least-32-chars-ok";

describe("my-pass-token signing secret policy", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("signs and verifies a token when CUSTOMER_PASS_QR_SECRET meets minimum length", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", VALID_PRIMARY_SECRET);
    vi.stubEnv("TICKET_QR_SECRET", "");

    const issued = issueCustomerPassToken("user-123", { nowSeconds: 1_700_000_000, ttlSeconds: 120 });
    const verified = verifyCustomerPassToken(issued.token, undefined, 1_700_000_030);

    expect(verified).toEqual({
      valid: true,
      payload: {
        kind: "customer_pass",
        userId: "user-123",
        iat: 1_700_000_000,
        exp: 1_700_000_120,
      },
    });
  });

  it("falls back to TICKET_QR_SECRET when CUSTOMER_PASS_QR_SECRET is whitespace-only", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", "   ");
    vi.stubEnv("TICKET_QR_SECRET", VALID_FALLBACK_SECRET);

    const issued = issueCustomerPassToken("user-whitespace", { nowSeconds: 1_700_000_000 });
    const verified = verifyCustomerPassToken(issued.token, VALID_FALLBACK_SECRET, 1_700_000_010);

    expect(verified.valid).toBe(true);
  });

  it("fails closed when a configured secret is shorter than 32 characters, even in development or test", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", "short-secret-123");
    vi.stubEnv("TICKET_QR_SECRET", "");

    expect(() => issueCustomerPassToken("user-short")).toThrow(CustomerPassSigningConfigError);

    vi.stubEnv("NODE_ENV", "test");
    expect(() => issueCustomerPassToken("user-short")).toThrow(CustomerPassSigningConfigError);
  });

  it("fails closed when no secret is configured in production or non-dev/test environments", () => {
    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", "");
    vi.stubEnv("TICKET_QR_SECRET", "");

    vi.stubEnv("NODE_ENV", "production");
    expect(() => issueCustomerPassToken("user-prod")).toThrow(CustomerPassSigningConfigError);

    vi.stubEnv("NODE_ENV", "staging");
    expect(() => issueCustomerPassToken("user-staging")).toThrow(CustomerPassSigningConfigError);
  });

  it("uses the dev-only fallback secret only when unset in development or test", () => {
    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", "");
    vi.stubEnv("TICKET_QR_SECRET", "");
    vi.stubEnv("NODE_ENV", "test");

    const issued = issueCustomerPassToken("user-dev", { nowSeconds: 1_700_000_000 });
    const verified = verifyCustomerPassToken(issued.token, undefined, 1_700_000_010);

    expect(verified.valid).toBe(true);
  });

  it("rejects short fallback and explicit secrets even with a valid primary", () => {
    vi.stubEnv("CUSTOMER_PASS_QR_SECRET", VALID_PRIMARY_SECRET);
    vi.stubEnv("TICKET_QR_SECRET", " short ");
    expect(() => issueCustomerPassToken("user")).toThrow(CustomerPassSigningConfigError);
    vi.stubEnv("TICKET_QR_SECRET", "");
    expect(() => issueCustomerPassToken("user", { secret: "short" })).toThrow(CustomerPassSigningConfigError);
    expect(() => verifyCustomerPassToken("invalid", "short")).toThrow(CustomerPassSigningConfigError);
  });
});
