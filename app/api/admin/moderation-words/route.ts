// GET  /api/admin/moderation-words — every custom word (active + inactive)
// POST /api/admin/moderation-words — add a word to the list
// Gated on admin.moderation_words.manage, checked server-side. See lib/moderation/custom-words.ts.

import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { addCustomWordSchema } from '@/lib/validation/moderation-schemas';
import { addCustomWord, listCustomWords } from '@/lib/moderation/custom-words';

export async function GET() {
  const { response } = await requireStaffPermission('admin.moderation_words.manage');
  if (response) return response;

  const words = await listCustomWords(createServiceClient());
  return apiOk(words);
}

export async function POST(request: Request) {
  const { user, response } = await requireStaffPermission('admin.moderation_words.manage');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const parsed = await parseBody(request, addCustomWordSchema);
  if (!parsed.ok) return parsed.response;

  const result = await addCustomWord(createServiceClient(), { ...parsed.data, createdBy: user.id });
  if (!result.ok) return apiFail('VALIDATION_FAILED', result.error, 422);

  return apiOk(result.word);
}
