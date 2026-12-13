import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = fs.readFileSync(
  path.join(process.cwd(), 'supabase/migrations/20261212183937_harden_admin_queries_rls_initplan_and_advisors.sql'),
  'utf8',
);

describe('20261212183937_harden_admin_queries_rls_initplan_and_advisors', () => {
  it('pins match_kb_documents search_path and removes only non-constraint duplicate indexes', () => {
    expect(sql).toContain('ALTER FUNCTION public.match_kb_documents(extensions.vector, integer)');
    expect(sql).toContain('SET search_path = public, extensions, pg_temp');
    expect(sql).toContain('DROP INDEX IF EXISTS public.idx_chatbot_feedback_session_id');
    expect(sql).toContain('DROP INDEX IF EXISTS public.idx_phone_verif_phone_time');
    expect(sql).toContain('DROP INDEX IF EXISTS public.promotion_campaign_locations_id_campaign;');
    expect(sql).not.toContain('DROP INDEX IF EXISTS public.promotion_campaign_locations_id_campaign_unique');
  });

  it('wraps auth.uid() and auth.jwt() with per-statement SELECT across all 10 initplan policies', () => {
    for (const policy of [
      'kyc_select_own',
      'profile_personal_details_select_owner',
      'profile_personal_details_insert_owner',
      'profile_personal_details_update_owner',
      'profile_personal_details_delete_owner',
      'saved_travellers_select_owner',
      'saved_travellers_insert_owner',
      'saved_travellers_update_owner',
      'saved_travellers_delete_owner',
      'staff_role_jit_permissions_super_admin_read',
    ]) {
      expect(sql).toContain(policy);
    }
    expect(sql).toContain('(SELECT auth.jwt())');
    expect(sql).toContain('(SELECT auth.uid())');
  });

  it('exposes list_admin_vendors, get_event_refund_evidence_batch, and set_vendor_fee_tier_pin to service_role only', () => {
    for (const sig of [
      'public.list_admin_vendors(integer, integer, text, text, text, text)',
      'public.get_event_refund_evidence_batch(uuid[])',
      'public.set_vendor_fee_tier_pin(uuid, uuid, integer, boolean, integer)',
    ]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC, anon, authenticated;`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${sig} TO service_role;`);
    }
  });
});
