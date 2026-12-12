import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDirectory = resolve(process.cwd(), "supabase/migrations");
const baselinePath = resolve(process.cwd(), "supabase/canonical-migration-baseline.json");
// Keep post-baseline migrations explicit; this is separate from the canonical baseline.
const approvedForwardMigrations = [
  "20261105200653_admin_dashboard_withdrawal_summary.sql",
  "20261106113000_admin_support_queue_pagination.sql",
  "20261114030000_restore_definer_support_unread_count.sql",
  "20261116193729_preserve_account_ui_language.sql",
  "20261116193730_drop_account_language_preference.sql",
  "20261117070806_event_staff_member_approval.sql",
  "20261117073833_event_staff_location_scope.sql",
  "20261117112128_restore_account_ui_language.sql",
  "20261117134300_customer_trip_batch_add.sql",
  "20261117160000_support_chat_ticket_idempotency.sql",
  "20261117173500_update_customer_trip_dates.sql",
  "20261118013000_fix_wallet_topup_rpc_parameter_names.sql",
  "20261121175846_catalogue_translation_readiness.sql",
  "20261204214500_kyc_challenge_video_liveness.sql",
  "20261211235000_catalogue_published_voucher_review.sql",
  "20261212001000_vendor_business_types_array.sql",
  "20261212002000_auto_approve_default_outlet_on_vendor_approval.sql",
  "20261212003000_vendor_document_upload_idempotency.sql",
  "20261212004000_staff_password_code_step_up.sql",
  "20261212005000_staff_sign_in_audit.sql",
  "20261212006000_staff_password_key.sql",
  "20261212040000_promotion_campaign_reminders.sql",
  "20261212090000_concurrency_hardening.sql",
];

function migrationFiles() {
  return readdirSync(migrationsDirectory).filter((filename) => filename.endsWith(".sql")).sort();
}

describe("canonical production migration history", () => {
  it("contains one SQL file per migration version", () => {
    const versions = migrationFiles().map((filename) => filename.split("_", 1)[0]);
    expect(new Set(versions).size).toBe(versions.length);
  });

  it("records the exact linked-production baseline", () => {
    expect(existsSync(baselinePath)).toBe(true);
    if (!existsSync(baselinePath)) return;

    const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as { migrations: string[] };
    expect(baseline.migrations).toHaveLength(576);
    expect(migrationFiles()).toEqual([...baseline.migrations, ...approvedForwardMigrations].sort());
  });

  it("never deploys the Demo Purchase RPC through production migrations", () => {
    const productionSql = migrationFiles()
      .map((filename) => readFileSync(resolve(migrationsDirectory, filename), "utf8"))
      .join("\n");

    expect(productionSql).not.toMatch(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.create_demo_purchase/i);
  });
});
