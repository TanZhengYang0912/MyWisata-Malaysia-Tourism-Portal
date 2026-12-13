import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync(new URL("../20261204235000_restore_localized_email_delivery.sql", import.meta.url), "utf8");

describe("restore localized email delivery migration", () => {
  it("restores order contact_locale snapshots, Auth locale projection, and outbox recipient locale resolution", () => {
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS contact_locale text NOT NULL DEFAULT 'en'");
    expect(sql).toContain("CREATE TRIGGER initialize_profile_email_locale");
    expect(sql).toContain("CREATE TRIGGER project_auth_email_locale");
    expect(sql).toContain("CREATE TRIGGER snapshot_order_email_locale");
    expect(sql).toContain("CREATE TRIGGER snapshot_recipient_email_locale");
    expect(sql).toContain("PERFORM 1 FROM auth.users WHERE id = caller FOR UPDATE;");
    expect(sql).toContain("caller IS NULL OR auth.jwt()->>'is_anonymous' = 'true'");
    expect(sql).toContain("'locale', v_order.contact_locale");
    expect(sql).toContain("'locale', locale");
    expect(sql).toContain("'locale', coalesce(recipient.preferred_locale, 'en')");
    expect(sql).toContain("SELECT users.id, users.email, users.full_name, users.preferred_locale");
    expect(sql).toContain("REVOKE ALL ON FUNCTION app_private.normalize_email_locale(text)");
  });
});
