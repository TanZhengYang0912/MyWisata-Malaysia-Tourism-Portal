/**
 * Temporary. Checkout pages opened before several vouchers per order were allowed always send
 * `voucherCode` and `claimId`, even without a voucher, and the strict schema refuses both, so
 * nobody with such a page open could pay. The database finds the customer's claim itself.
 *
 * Remove it from 7 days after the first production deploy that contains it, at the latest 2027-01-31:
 * 1. delete this file and lib/checkout/__tests__/previous-request.test.ts;
 * 2. in lib/validation/schemas.ts, unwrap checkoutPrepareSchema and drop the import.
 */
export function acceptPreviousCheckoutBody(body: unknown): unknown {
  if (typeof body !== "object" || body === null || "voucherCodes" in body || !("voucherCode" in body || "claimId" in body)) return body;
  const { voucherCode, claimId: _claimId, ...rest } = body as Record<string, unknown>;
  // A value of the wrong type is passed on, so the schema refuses it instead of the discount going missing.
  return (voucherCode ?? "") !== "" ? { ...rest, voucherCodes: [voucherCode] } : rest;
}
