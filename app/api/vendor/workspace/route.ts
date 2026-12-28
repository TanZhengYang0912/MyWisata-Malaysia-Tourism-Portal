import { cookies } from 'next/headers';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { listVendorWorkspaces } from '@/lib/vendor/workspace';
import { WORKSPACE_COOKIE } from '@/lib/vendor/workspace-key';

const chooseSchema = z.object({ key: z.string().max(80) }).strict();

/** Remembers which of their own shops or outlets the caller works in, until the browser closes. */
export async function POST(request: Request) {
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  const parsed = await parseBody(request, chooseSchema);
  if (!parsed.ok) return parsed.response;

  let list;
  try { list = await listVendorWorkspaces(user.id); }
  catch (error) {
    console.error('[vendor/workspace] list failed:', error instanceof Error ? error.message : error);
    return apiFail('DB_ERROR', 'Unable to load your shops', 503);
  }
  const workspace = list.find((entry) => entry.key === parsed.data.key);
  if (!workspace) return apiFail('NOT_FOUND', 'This shop is not yours to open', 404);
  if (!workspace.canEnter) return apiFail('VENDOR_SUSPENDED', 'This shop is suspended', 403);

  (await cookies()).set(WORKSPACE_COOKIE, workspace.key, {
    path: '/', sameSite: 'lax', secure: process.env.NODE_ENV === 'production', httpOnly: false,
  });
  return apiOk({ key: workspace.key });
}
