import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync('supabase/migrations/20261211235000_catalogue_published_voucher_review.sql', 'utf8');

describe('published voucher staff review', () => {
  it('reuses the authorized and versioned review transaction for voucher takedowns', () => {
    expect(sql).toContain("public.has_staff_permission(v_actor_id, 'admin.catalogue.review')");
    expect(sql).toContain('FOR UPDATE');
    expect(sql).toContain("IS DISTINCT FROM p_expected_updated_at");
    expect(sql).toContain("p_entity_type = 'voucher' AND v_before->>'review_status' = 'approved' AND p_action IN ('reject', 'change_requested')");
    expect(sql).toContain("is_active = (p_action = 'approve')");
    expect(sql).toContain('INSERT INTO public.audit_logs');
  });

  it('keeps the owner approval requirement for legacy pending vouchers', () => {
    expect(sql).toMatch(/p_entity_type = 'voucher' AND v_before->>'review_status' = 'pending_review'\s+AND v_before->>'vendor_review_status' <> 'approved'/);
  });
});
