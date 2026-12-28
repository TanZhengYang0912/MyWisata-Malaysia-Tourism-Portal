import { z } from 'zod';
import { apiFail, apiOk, databaseUuidSchema, parseBody } from '@/lib/validation/schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';

interface Props { params: Promise<{ vendorId: string; generationId: string }> }

const outcomeSchema = z.object({ outcome: z.enum(['applied', 'discarded']) }).strict();

/** Records what the user did with their own draft. The first decision stays. */
export async function PATCH(request: Request, { params }: Props) {
  const { vendorId, generationId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { includeOutlets: false });
  if (!access.ok) return access.response;
  if (!databaseUuidSchema.safeParse(generationId).success) return apiFail('VALIDATION_FAILED', 'generationId must be a valid UUID', 400);
  const parsed = await parseBody(request, outcomeSchema);
  if (!parsed.ok) return parsed.response;

  const { data, error } = await access.access.serviceDb
    .from('ai_generation_logs')
    .update({ outcome: parsed.data.outcome, decided_at: new Date().toISOString() })
    .eq('id', generationId)
    .eq('user_id', access.access.userId)
    .eq('vendor_id', vendorId)
    .eq('status', 'generated')
    .is('outcome', null)
    .select('id')
    .maybeSingle();
  if (error) {
    console.error('[ai/generations] outcome update failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to record the decision', 500);
  }
  if (!data) return apiFail('NOT_FOUND', 'No open draft found', 404);
  return apiOk({ recorded: true });
}
