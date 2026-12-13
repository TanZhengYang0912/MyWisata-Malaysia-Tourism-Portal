// PATCH  /api/admin/moderation-words/[id] — toggle active/inactive
// DELETE /api/admin/moderation-words/[id] — remove a custom word
// Gated on super_admin, checked server-side.

import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { parseBody, apiOk } from '@/lib/validation/schemas';
import { updateCustomWordSchema } from '@/lib/validation/moderation-schemas';
import { removeCustomWord, setCustomWordActive } from '@/lib/moderation/custom-words';

interface Props {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, { params }: Props): Promise<Response> {
  const { response } = await requireStaffPermission('admin.moderation_words.manage');
  if (response) return response;

  const { id } = await params;
  const parsed = await parseBody(request, updateCustomWordSchema);
  if (!parsed.ok) return parsed.response;

  await setCustomWordActive(createServiceClient(), id, parsed.data.isActive);
  return apiOk({ id });
}

export async function DELETE(_request: Request, { params }: Props): Promise<Response> {
  const { response } = await requireStaffPermission('admin.moderation_words.manage');
  if (response) return response;

  const { id } = await params;
  await removeCustomWord(createServiceClient(), id);
  return apiOk({ id });
}
