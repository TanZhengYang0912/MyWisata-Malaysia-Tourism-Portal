import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261204214500_kyc_challenge_video_liveness.sql'),
  'utf8',
);

describe('20261204214500_kyc_challenge_video_liveness.sql', () => {
  it('creates a private server-only kyc-liveness-videos bucket', () => {
    expect(sql).toContain("'kyc-liveness-videos'");
    expect(sql).toMatch(/AS RESTRICTIVE[\s\S]*?TO anon, authenticated[\s\S]*?USING \(bucket_id <> 'kyc-liveness-videos'\)/i);
    expect(sql).toContain("ARRAY['video/webm', 'video/mp4']");
  });

  it('locks app_private.kyc_liveness_challenges down from client roles', () => {
    expect(sql).toContain('CREATE TABLE app_private.kyc_liveness_challenges');
    expect(sql).toContain('ALTER TABLE app_private.kyc_liveness_challenges ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('REVOKE ALL ON app_private.kyc_liveness_challenges FROM PUBLIC, anon, authenticated, service_role');
  });

  it('requires liveness video viewing proof and verified liveness before approval', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_kyc_liveness_video_view_v1');
    expect(sql).toContain("'kyc.liveness_video_viewed'");
    expect(sql).toContain("RAISE EXCEPTION 'kyc_liveness_review_evidence_required'");
    expect(sql).toContain("RAISE EXCEPTION 'kyc_liveness_not_verified'");
    expect(sql).toContain('v_secondary.liveness_challenge_id IS DISTINCT FROM v_primary.liveness_challenge_id');
  });

  it('schedules immediate post-decision and bounded abandonment purges without purging pending reviews', () => {
    expect(sql).toContain('CREATE TRIGGER kyc_liveness_purge_on_terminal_status');
    expect(sql).toContain("s.status NOT IN ('draft', 'pending', 'info_requested')");
    expect(sql).toContain('FOR UPDATE OF c SKIP LOCKED');
    expect(sql).toContain("'kyc.liveness_video_purged'");
  });

  it('adds liveness structured review reasons while blocking face mismatch on request_info', () => {
    expect(sql).toContain("'liveness_challenge_failed'");
    expect(sql).toContain("'liveness_face_mismatch'");
    expect(sql).toContain("'liveness_video_unusable'");
    expect(sql).toContain("p_action = 'request_info' AND p_reason_code IN ('document_suspected_tampering', 'liveness_face_mismatch')");
  });
});
