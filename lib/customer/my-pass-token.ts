import { createHmac, timingSafeEqual } from "crypto";

export const CUSTOMER_PASS_TTL_SECONDS = 90;

export interface CustomerPassTokenPayload {
  kind: "customer_pass";
  userId: string;
  iat: number;
  exp: number;
}

export interface IssuedCustomerPassToken {
  token: string;
  iat: number;
  exp: number;
  expiresAt: string;
  ttlSeconds: number;
}

export type CustomerPassVerificationResult =
  | { valid: true; payload: CustomerPassTokenPayload }
  | { valid: false; error: "token_expired"; expired: true; payload: CustomerPassTokenPayload }
  | { valid: false; error: string; expired?: false };

const MIN_SECRET_LENGTH = 32;

function getSigningSecret(): string {
  const configured = (
    process.env.CUSTOMER_PASS_QR_SECRET ||
    process.env.TICKET_QR_SECRET ||
    ""
  ).trim();
  if (configured.length >= MIN_SECRET_LENGTH) {
    return configured;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("CUSTOMER_PASS_QR_SECRET must be configured with at least 32 characters");
  }
  return configured || "mywisata-customer-pass-secret-dev-only-32chars";
}

function encode(value: string | Buffer): string {
  return (typeof value === "string" ? Buffer.from(value, "utf8") : value).toString("base64url");
}

function decode(value: string): string {
  return Buffer.from(value, "base64url").toString("utf8");
}

export function isCustomerPassToken(rawValue: string): boolean {
  return typeof rawValue === "string" && rawValue.trim().startsWith("v1.pass.");
}

export function signCustomerPassToken(
  payload: Omit<CustomerPassTokenPayload, "kind">,
  secret = getSigningSecret(),
): string {
  const fullPayload: CustomerPassTokenPayload = {
    kind: "customer_pass",
    userId: payload.userId,
    iat: payload.iat,
    exp: payload.exp,
  };
  const encodedPayload = encode(JSON.stringify(fullPayload));
  const signature = encode(
    createHmac("sha256", secret).update(`v1.pass.${encodedPayload}`).digest(),
  );
  return `v1.pass.${encodedPayload}.${signature}`;
}

export function issueCustomerPassToken(
  userId: string,
  options?: { nowSeconds?: number; ttlSeconds?: number; secret?: string },
): IssuedCustomerPassToken {
  const ttlSeconds = options?.ttlSeconds ?? CUSTOMER_PASS_TTL_SECONDS;
  const iat = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  const exp = iat + ttlSeconds;
  const token = signCustomerPassToken({ userId, iat, exp }, options?.secret);
  return {
    token,
    iat,
    exp,
    expiresAt: new Date(exp * 1000).toISOString(),
    ttlSeconds,
  };
}

export function verifyCustomerPassToken(
  rawValue: string,
  secret = getSigningSecret(),
  nowSeconds = Math.floor(Date.now() / 1000),
): CustomerPassVerificationResult {
  if (!rawValue || typeof rawValue !== "string") {
    return { valid: false, error: "missing_token" };
  }

  const parts = rawValue.trim().split(".");
  if (parts.length !== 4 || parts[0] !== "v1" || parts[1] !== "pass") {
    return { valid: false, error: "invalid_token_format" };
  }

  const [, , encodedPayload, encodedSignature] = parts;
  if (!encodedPayload || !encodedSignature) {
    return { valid: false, error: "invalid_token_format" };
  }

  const expected = createHmac("sha256", secret).update(`v1.pass.${encodedPayload}`).digest();
  const received = Buffer.from(encodedSignature, "base64url");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return { valid: false, error: "invalid_signature" };
  }

  let payload: CustomerPassTokenPayload;
  try {
    payload = JSON.parse(decode(encodedPayload)) as CustomerPassTokenPayload;
  } catch {
    return { valid: false, error: "invalid_payload_json" };
  }

  if (
    payload.kind !== "customer_pass" ||
    typeof payload.userId !== "string" ||
    payload.userId.trim().length === 0 ||
    !Number.isFinite(payload.iat) ||
    !Number.isFinite(payload.exp) ||
    payload.exp <= payload.iat
  ) {
    return { valid: false, error: "invalid_payload_fields" };
  }

  if (payload.exp < nowSeconds) {
    return { valid: false, error: "token_expired", expired: true, payload };
  }

  return { valid: true, payload };
}
