import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261219042000_scope_public_policies_to_roles.sql",
);

const guestAndMember = [
  "booking_slots.slots_public_read",
  "categories.categories_public_read",
  "chatbot_kb_documents.chatbot_kb_public_read",
  "inventory.inventory_public_read",
  "media_assets.media_public_read",
  "price_rules.price_rules_public_read",
  "product_variants.variants_public_read",
  "reviews.reviews_public_read",
  "roles.roles_read_all",
];

const memberOnly = [
  "cart_items.cart_items_own",
  "carts.carts_own",
  "user_interactions.interactions_own",
  "chat_thread_mutes.chat_thread_mutes_own_delete",
  "ticket_mutes.ticket_mutes_own_delete",
  "user_roles.user_roles_super_admin_delete",
  "bookings.bookings_insert_own",
  "chat_reports.chat_reports_insert",
  "chat_thread_mutes.chat_thread_mutes_own_insert",
  "chat_threads.chat_threads_customer_insert",
  "idempotency_keys.idempotency_insert_own",
  "order_items.order_items_insert_own",
  "orders.orders_insert_own",
  "share_events.share_events_insert_own",
  "ticket_mutes.ticket_mutes_own_insert",
  "user_roles.user_roles_super_admin_insert",
  "chat_thread_mutes.chat_thread_mutes_own_select",
  "email_verifications.email_verif_own",
  "idempotency_keys.idempotency_own",
  "monthly_payout_reports.monthly_payout_reports_super_admin_read",
  "notifications.notif_read_own",
  "phone_verifications.phone_verif_own",
  "recommendation_commissions.rec_commissions_read_own",
  "recommendation_conversions.rec_conv_read",
  "recommendation_images.recommendation_images_owner_read",
  "ticket_mutes.ticket_mutes_own_select",
  "wallet_adjustments.wallet_adjustments_admin_read",
  "withdrawal_approvals.withdrawal_approvals_admin",
  "withdrawal_requests.withdrawal_read_own_or_admin",
  "withdrawal_risk_assessments.withdrawal_risk_assessments_approver_read",
  "notifications.notif_update_own_read",
  "user_roles.user_roles_super_admin_update",
  "users.users_update_own",
];

function migrationSql() {
  expect(existsSync(migrationPath), "policy role scoping migration must exist").toBe(true);
  return readFileSync(migrationPath, "utf8");
}

function alterStatement(sql: string, qualified: string) {
  const [table, policy] = qualified.split(".");
  const match = sql.match(new RegExp(`ALTER POLICY ${policy} ON public\\.${table}\\s+TO ([^;]+);`, "i"));
  expect(match, `${qualified} must be altered`).not.toBeNull();
  return match![1].trim();
}

describe("policy role scoping migration", () => {
  it("alters exactly the 42 policies that used TO public", () => {
    const sql = migrationSql();

    expect(guestAndMember).toHaveLength(9);
    expect(memberOnly).toHaveLength(33);
    expect(sql.match(/ALTER POLICY/gi)).toHaveLength(42);
  });

  it("opens catalogue policies to guests and members only", () => {
    const sql = migrationSql();

    for (const policy of guestAndMember) expect(alterStatement(sql, policy)).toBe("anon, authenticated");
  });

  it("limits every other policy to signed-in users", () => {
    const sql = migrationSql();

    for (const policy of memberOnly) expect(alterStatement(sql, policy)).toBe("authenticated");
  });

  it("changes roles only, never conditions", () => {
    const sql = migrationSql();

    expect(sql).not.toMatch(/\bUSING\b|WITH CHECK|CREATE POLICY|DROP POLICY/i);
  });
});
