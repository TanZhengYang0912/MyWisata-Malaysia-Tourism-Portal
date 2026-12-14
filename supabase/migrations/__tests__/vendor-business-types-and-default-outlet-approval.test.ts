import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function readMigration(filename: string) {
  return readFileSync(resolve(process.cwd(), 'supabase/migrations', filename), 'utf8');
}

describe('Phase 3A forward migrations', () => {
  it('adds vendors.business_types and default_outlet_id with claim slug mapping, CHECK, GIN index, column grant, and legacy-compatible RPCs', () => {
    const sql = readMigration('20261212001000_vendor_business_types_array.sql');

    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS business_types text\[\] NOT NULL DEFAULT '\{\}'::text\[\]/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS default_outlet_id UUID REFERENCES public\.outlets\(id\) ON DELETE SET NULL/i);
    expect(sql).toMatch(/GRANT SELECT \(business_types\) ON public\.vendors TO anon, authenticated/i);
    expect(sql).toContain("WHEN 'food' THEN 'restaurant'");
    expect(sql).toContain("WHEN 'activity' THEN 'tour_operator'");
    expect(sql).toContain("WHEN 'shopping' THEN 'retail'");
    expect(sql).toContain('vendors_business_types_valid');
    expect(sql).toContain('cardinality(business_types) <= 3');
    expect(sql).toContain('idx_vendors_business_types');
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app_private\.register_vendor_with_outlet\(/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app_private\.claim_vendor_recommendation\(/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app_private\.register_event_vendor_application\(/i);
    expect(sql).toContain('SET default_outlet_id = v_outlet_id');
    expect(sql).toMatch(/p_business_types\s+TEXT\[\]\s+DEFAULT NULL/i);
    expect(sql).toMatch(/SECURITY DEFINER/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.register_vendor_with_outlet\(/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.register_event_vendor_application\(/i);
    expect(sql).toMatch(/SECURITY INVOKER/i);
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });

  it('enforces shop proof gate and override reason inside approval transaction and approves only persisted default_outlet_id', () => {
    const sql = readMigration('20261212002000_auto_approve_default_outlet_on_vendor_approval.sql');

    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_approve_claimed_vendor\(\s*p_vendor_id UUID,\s*p_override_missing_documents BOOLEAN DEFAULT FALSE,\s*p_override_reason TEXT DEFAULT NULL\s*\)/i);
    expect(sql).toContain("RAISE EXCEPTION 'business_document_required'");
    expect(sql).toContain("RAISE EXCEPTION 'override_reason_required'");
    expect(sql).toContain("IF v_vendor.kind <> 'event' AND v_vendor.default_outlet_id IS NOT NULL THEN");
    expect(sql).toContain('WHERE o.id = v_vendor.default_outlet_id');
    expect(sql).not.toContain("-main-[0-9]+$");
    expect(sql).toContain("AND o.review_status = 'pending_review'");
    expect(sql).toContain("AND o.status = 'inactive'");
    expect(sql).toContain('AND o.reviewed_at IS NULL');
    expect(sql).toContain("SET review_status = 'approved'");
    expect(sql).toContain("status = 'active'");
    expect(sql).toContain("'approved_outlet_id', v_default_outlet_id");
    expect(sql).toContain("'document_exception_recorded', v_document_exception_recorded");
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.admin_approve_claimed_vendor(UUID, BOOLEAN, TEXT) FROM PUBLIC, anon;');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.admin_approve_claimed_vendor(UUID, BOOLEAN, TEXT) FROM authenticated, service_role;');
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app_private\.staff_review_vendor\(/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.staff_review_vendor\(/i);
    expect(sql).toContain('p_override_missing_documents BOOLEAN DEFAULT FALSE');
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });

  it('adds client_upload_id unique index on vendor_documents for idempotent retry reconciliation', () => {
    const sql = readMigration('20261212003000_vendor_document_upload_idempotency.sql');

    expect(sql).toContain('ADD COLUMN IF NOT EXISTS client_upload_id TEXT');
    expect(sql).toContain('idx_vendor_documents_vendor_client_upload_id');
    expect(sql).toContain('ON public.vendor_documents (vendor_id, client_upload_id)');
  });
});
