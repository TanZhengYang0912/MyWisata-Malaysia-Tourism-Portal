import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const sql = readFileSync(resolve("supabase/migrations/20261217143500_home_event_cards.sql"), "utf8");

it("keeps the slot table closed to clients: RLS on, no policies, service-role reads only", () => {
  expect(sql).toContain("ALTER TABLE public.home_event_cards ENABLE ROW LEVEL SECURITY;");
  expect(sql).not.toMatch(/CREATE POLICY/i);
  expect(sql).toContain("REVOKE ALL ON TABLE public.home_event_cards FROM PUBLIC, anon, authenticated, service_role;");
  expect(sql).toContain("GRANT SELECT ON TABLE public.home_event_cards TO service_role;");
  expect(sql).toMatch(/slot\s+SMALLINT PRIMARY KEY CHECK \(slot BETWEEN 1 AND 4\)/);
  expect(sql).toMatch(/campaign_id UUID NOT NULL UNIQUE/);
  expect(sql).toMatch(/image_path ~ '\^home-cards\//);
});

it("saves through a private definer behind a public invoker wrapper, for event managers only", () => {
  expect(sql).toMatch(/FUNCTION app_private\.save_home_event_cards[\s\S]*?SECURITY DEFINER SET search_path = ''/);
  expect(sql).toMatch(/FUNCTION public\.save_home_event_cards[\s\S]*?SECURITY INVOKER SET search_path = ''/);
  expect(sql).toContain("public.has_staff_permission(auth.uid(), 'admin.promotion_campaign.manage')");
  expect(sql).toMatch(/REVOKE ALL ON FUNCTION app_private\.save_home_event_cards\(jsonb, timestamptz\), public\.save_home_event_cards\(jsonb, timestamptz\)\s+FROM PUBLIC, anon, service_role;/);
  expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION [^;]+\s+TO authenticated;/);
});

it("guards stale saves, foreign stops and duplicates, and skips identical sets", () => {
  expect(sql).toContain("LOCK TABLE public.home_event_cards IN SHARE ROW EXCLUSIVE MODE;");
  expect(sql).toMatch(/v_current_at IS DISTINCT FROM p_expected_updated_at THEN\s+RAISE EXCEPTION 'stale'/);
  expect(sql).toMatch(/l\.id = x\.location_id AND l\.campaign_id = x\.campaign_id/);
  expect(sql).toMatch(/count\(DISTINCT x\.slot\) <> count\(\*\) OR count\(DISTINCT x\.campaign_id\) <> count\(\*\)/);
  expect(sql).toMatch(/IF v_new = v_old THEN\s+RETURN jsonb_build_object\('changed', false/);
});
