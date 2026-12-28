import { badgeLabel, type BadgeName } from '@/lib/outlet-badges';
import { createServiceClient } from '@/lib/supabase/service';

/** Names of the given badges by slug. A failed read leaves them out, so the page still loads. */
export async function loadBadgeLabels(slugs: string[], locale: string): Promise<Record<string, string>> {
  const wanted = [...new Set(slugs)];
  if (!wanted.length) return {};
  try {
    const { data, error } = await createServiceClient().from('badges').select('slug,label_en,label_ms,label_zh').in('slug', wanted);
    if (error) throw error;
    return Object.fromEntries(((data ?? []) as BadgeName[]).map((badge) => [badge.slug, badgeLabel(badge, locale)]));
  } catch (error) {
    console.error('[outlet-badges] names unavailable', error);
    return {};
  }
}
