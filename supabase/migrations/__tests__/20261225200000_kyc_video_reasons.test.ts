import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KYC_REVIEW_REASON_CODES } from '@/lib/kyc/types';

const sql = readFileSync('supabase/migrations/20261225200000_kyc_video_reasons_can_be_saved.sql', 'utf8');

describe('kyc review reasons', () => {
  it('stores every reason the reviewer can choose', () => {
    const stored = [...sql.matchAll(/^\s+'([a-z_]+)',?$/gm)].map((match) => match[1]);
    expect(stored).toEqual([...KYC_REVIEW_REASON_CODES]);
  });
});
