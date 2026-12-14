import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/20261214160000_event_location_place.sql'), 'utf8');

describe('20261214160000_event_location_place', () => {
  it('adds a nullable place link that unlinks when the place is deleted', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS place_id UUID REFERENCES public\.places\(id\) ON DELETE SET NULL/);
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS \w+\s+ON public\.promotion_campaign_locations\s*\(place_id\)\s*WHERE place_id IS NOT NULL/);
  });

  it('reads placeId only when sent and checks a changed link is an active POI', () => {
    expect(sql).toContain("IF p_input ? 'placeId' THEN");
    expect(sql).toContain("next_location.place_id IS DISTINCT FROM p_current.place_id");
    expect(sql).toMatch(/level\s*=\s*'poi'\s+AND\s+\w*\.?status\s*=\s*'active'/);
  });

  it('writes place_id on insert and update and treats it as part of an unchanged row', () => {
    const save = sql.slice(sql.indexOf('FUNCTION app_private.save_promotion_campaign_location_protected'));
    expect(save).toMatch(/INSERT INTO public\.promotion_campaign_locations\([^)]*place_id/);
    expect(save).toMatch(/UPDATE public\.promotion_campaign_locations SET[\s\S]*place_id=n\.place_id/);
    expect(save).toMatch(/l\.setup_starts_at,l\.place_id\)/);
    expect(save).toMatch(/n\.setup_starts_at,n\.place_id\)/);
  });

  it('exposes placeId on each public location and reloads the API schema', () => {
    // Patched into the installed projection inside a DO block, so the quotes are doubled.
    expect(sql).toContain("''placeId'', l.place_id");
    expect(sql).toContain("EXECUTE updated;");
    expect(sql.trim().endsWith("NOTIFY pgrst,'reload schema';")).toBe(true);
  });
});
