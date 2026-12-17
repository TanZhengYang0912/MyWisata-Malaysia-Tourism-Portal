import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261216001500_harden_cart_checkout_and_toyyibpay_recovery.sql",
);
const sql = readFileSync(migrationPath, "utf8");

describe("20261216001500_harden_cart_checkout_and_toyyibpay_recovery.sql contracts", () => {
  it("restricts ToyyibPay indeterminate-create reconciliation and writes immutable audit logs", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.reconcile_indeterminate_toyyibpay_payment");
    expect(sql).toContain("app_private.has_staff_permission(p_actor_id, 'admin.reconciliation.manage')");
    expect(sql).toContain("INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data, note)");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.reconcile_indeterminate_toyyibpay_payment(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.reconcile_indeterminate_toyyibpay_payment(uuid, uuid, text, text, text) TO service_role;");
  });

  it("protects reserved cart_items from mutation while allowing finalize_checkout cleanup", () => {
    expect(sql).toContain("CREATE TRIGGER trg_guard_reserved_cart_item_mutation");
    expect(sql).toContain("RAISE EXCEPTION 'cart_item_locked_by_active_checkout';");
    expect(sql).toContain("pg_get_functiondef('public.finalize_checkout(uuid,text,text,text)'::regprocedure)");
    expect(sql).toContain("PERFORM set_config('mylawatan.allow_reserved_cart_cleanup', 'on', true);");
    expect(sql).toContain("REVOKE ALL ON FUNCTION app_private.guard_reserved_cart_item_mutation() FROM PUBLIC, anon, authenticated;");
  });

  it("aligns checkout_transaction_core cross-outlet offers, shared outlet requirement, and non-booking slot rejection", () => {
    expect(sql).toContain("pg_get_functiondef('public.checkout_transaction_core(uuid,uuid[],text,text,text,numeric,numeric,numeric,text,jsonb,uuid,uuid,jsonb)'::regprocedure)");
    expect(sql).toContain("OR v_line.outlet_id IS NULL");
    expect(sql).toContain("OR (NOT COALESCE(v_product.requires_booking, false) AND (v_cart_item.slot_id IS NOT NULL OR v_line.slot_id IS NOT NULL))");
    expect(sql).toContain("IF (v_product.outlet_id IS NULL OR v_product.outlet_id IS DISTINCT FROM v_line.outlet_id) AND v_line.outlet_id IS NOT NULL THEN");
  });

  it("grants atomic cart upsert RPCs with strict role separation and enforces canonical Cart RLS", () => {
    expect(sql).toContain("REVOKE ALL ON FUNCTION app_private.upsert_cart_item_core(uuid, uuid, uuid, uuid, uuid, integer, integer, numeric, jsonb) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.upsert_authenticated_cart_item(uuid, uuid, uuid, integer, integer, numeric, jsonb) FROM PUBLIC, anon;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.upsert_authenticated_cart_item(uuid, uuid, uuid, integer, integer, numeric, jsonb) TO authenticated, service_role;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.upsert_guest_cart_item(uuid, uuid, uuid, uuid, integer, integer, numeric, jsonb) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.upsert_guest_cart_item(uuid, uuid, uuid, uuid, integer, integer, numeric, jsonb) TO service_role;");
    expect(sql).toContain("ALTER TABLE public.carts ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("CREATE POLICY carts_own ON public.carts");
    expect(sql).toContain("CREATE POLICY cart_items_own ON public.cart_items");
    expect(sql).toContain("ADD CONSTRAINT cart_items_quantity_max_check CHECK (quantity BETWEEN 1 AND 99);");
  });

  it("restricts bounded expired guest cart cleanup to service_role", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.purge_expired_guest_carts(p_retention_days integer DEFAULT 30)");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.purge_expired_guest_carts(integer) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.purge_expired_guest_carts(integer) TO service_role;");
  });
});
