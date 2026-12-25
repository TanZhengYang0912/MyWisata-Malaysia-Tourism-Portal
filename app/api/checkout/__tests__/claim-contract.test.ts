import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");

describe("claimed voucher checkout handoff", () => {
  it("lets the database match the customer's claim to each voucher", () => {
    const migration = read("supabase/migrations/20261225110000_checkout_multiple_vouchers.sql");
    expect(migration).toMatch(/SELECT id FROM public\.customer_voucher_claims\s+WHERE voucher_id = v\.voucher_id AND user_id = p_user AND status = 'claimed'/);
    expect(read("app/api/checkout/prepare/route.ts")).not.toContain("claimId");
    expect(read("lib/validation/schemas.ts")).not.toContain("claimId");
  });
});
