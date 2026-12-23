import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// A bare has_staff_permission() call in a policy runs once for every row that fails the owner check (about 1 ms each).
// Wrapped in a scalar subquery it runs once per query. The runtime proof is supabase/tests/rls_staff_check_once.sql.

const migrationsDir = resolve(process.cwd(), "supabase/migrations");
const firstGuardedVersion = "20261223040000";

const batches: Record<string, [table: string, policy: string][]> = {
  "20261223040000_rls_staff_check_once_orders.sql": [
    ["orders", "orders_own_or_admin"],
    ["order_items", "order_items_own_or_vendor"],
    ["bookings", "bookings_own_or_vendor"],
    ["ticket_passes", "ticket_passes_owner_select"],
  ],
  "20261223040500_rls_staff_check_once_payments.sql": [
    ["payments", "payments_own"],
    ["refunds", "refunds_own"],
    ["checkout_sessions", "checkout_sessions_own_select"],
    ["voucher_redemptions", "voucher_redemptions_own"],
    ["wallets", "wallets_read_own_or_admin"],
    ["wallet_transactions", "wallet_txn_read_own_or_admin"],
  ],
  "20261223041000_rls_staff_check_once_chat.sql": [
    ["chat_threads", "chat_threads_participant"],
    ["chat_messages", "chat_messages_participant"],
    ["chat_message_reads", "chat_reads_participant"],
    ["chat_message_deliveries", "chat_deliveries_participant"],
    ["chat_message_translations", "chat_message_translations_participant"],
  ],
  "20261223041500_rls_staff_check_once_catalogue.sql": [
    ["vendors", "vendors_authenticated_read"],
    ["outlets", "outlets_authenticated_read"],
    ["outlet_managers", "outlet_managers_scoped"],
    ["products", "products_authenticated_read"],
  ],
};

function batchSql(file: string) {
  const path = resolve(migrationsDir, file);
  expect(existsSync(path), `${file} must exist`).toBe(true);
  return readFileSync(path, "utf8");
}

const WRAPPED_CALL = /\(\s*SELECT\s+(?:(?:public|app_private)\.)?has_staff_permission\(\s*\(\s*SELECT\s+auth\.uid\(\)(?:\s+AS\s+uid)?\s*\)\s*,\s*'[a-z_.]+'(?:::text)?\s*\)\s*\)/gi;

/** Policy statements that still call the staff check once per row. */
function perRowStaffChecks(sql: string) {
  const statements = sql.replace(/--[^\n]*/g, "").match(/(?:CREATE|ALTER) POLICY[\s\S]*?;/gi) ?? [];
  return statements.filter((statement) => /has_staff_permission\s*\(/i.test(statement.replace(WRAPPED_CALL, "")));
}

describe("staff check runs once per query", () => {
  it("alters each hot policy once, in its own batch", () => {
    let total = 0;
    for (const [file, policies] of Object.entries(batches)) {
      const sql = batchSql(file);
      expect(sql.startsWith("SET lock_timeout = '2s';"), file).toBe(true);
      const altered = [...sql.matchAll(/^ALTER POLICY (\w+) ON public\.(\w+) USING/gm)].map((match) => [match[2], match[1]]);
      expect(altered.sort()).toEqual([...policies].sort());
      total += altered.length;
    }
    expect(total).toBe(19);
  });

  it("changes only the read condition", () => {
    for (const file of Object.keys(batches)) {
      expect(batchSql(file), file).not.toMatch(/\b(?:CREATE|DROP) POLICY\b|\bTO\s+(?:public|anon|authenticated)\b|WITH CHECK|\bGRANT\b/i);
    }
  });

  it("keeps the staff check once per query in every new policy", () => {
    const offenders = readdirSync(migrationsDir)
      .filter((file) => /^\d{14}_.+\.sql$/.test(file) && file.slice(0, 14) >= firstGuardedVersion)
      .flatMap((file) => perRowStaffChecks(readFileSync(resolve(migrationsDir, file), "utf8")).map((statement) => `${file}: ${statement}`));
    expect(offenders).toEqual([]);
  });

  it.each([
    ["CREATE POLICY x ON public.t FOR SELECT TO authenticated USING (public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read'));", 1],
    ["CREATE POLICY x ON public.t FOR SELECT TO authenticated USING ((SELECT public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')));", 0],
  ])("reads %s", (sql, count) => {
    expect(perRowStaffChecks(sql)).toHaveLength(count);
  });
});
