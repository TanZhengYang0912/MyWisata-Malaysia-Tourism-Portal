import type { SupabaseClient } from '@supabase/supabase-js';

/** True while a shop this person owns is suspended. The database refuses the withdrawal too; this says it early. */
export async function ownsSuspendedVendor(service: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await service.from('vendors').select('id').eq('owner_id', userId).eq('status', 'suspended').limit(1);
  if (error) throw new Error(`suspended vendor lookup failed: ${error.message}`);
  return (data?.length ?? 0) > 0;
}
