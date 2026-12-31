import { isValidCronAuth } from '@/lib/auth/cron-auth';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk } from '@/lib/validation/schemas';

export async function POST(request: Request) {
  if (isValidCronAuth(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    const service = createServiceClient();
    const { data, error } = await service.rpc('expire_checkout_sessions');
    if (error) return apiFail('DB_ERROR', 'Unable to release expired checkout sessions', 500);
    return apiOk({ expired: data ?? 0 });
  }
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  const { data: isAdmin, error: roleError } = await db.rpc('is_super_admin', { uid: user.id });
  if (roleError || isAdmin !== true) return apiFail('FORBIDDEN', 'Admin role required', 403);
  const service = createServiceClient();
  const { data, error } = await service.rpc('expire_checkout_sessions');
  if (error) return apiFail('DB_ERROR', 'Unable to release expired checkout sessions', 500);
  return apiOk({ expired: data ?? 0 });
}
