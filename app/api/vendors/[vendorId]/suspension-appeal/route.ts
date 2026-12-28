import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { cleanUserContent } from '@/lib/moderation/clean';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';

interface Props { params: Promise<{ vendorId: string }> }

const appealSchema = z.object({ body: z.string().trim().min(10).max(2000) }).strict();
const notSuspended = () => apiFail('VENDOR_NOT_SUSPENDED', 'This shop is not suspended.', 409);

/** Why the shop is suspended, when its stalls go, and the appeal that is already open. */
export async function GET(_request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { allowEventVendor: true, allowSuspended: true, includeOutlets: false });
  if (!access.ok) return access.response;
  const { data, error } = await access.access.serviceDb.rpc('get_vendor_suspension', { p_vendor_id: vendorId });
  if (error) {
    console.error('[suspension-appeal] read failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to load the suspension', 500);
  }
  return data ? apiOk(data) : notSuspended();
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { allowEventVendor: true, allowSuspended: true, includeOutlets: false });
  if (!access.ok) return access.response;
  const parsed = await parseBody(request, appealSchema, { maxBytes: 16_384 });
  if (!parsed.ok) return parsed.response;

  const { serviceDb, userId } = access.access;
  // Appeals can contain identity or bank details, so they are cleaned here and never sent out.
  let body: string;
  try { body = (await cleanUserContent(parsed.data.body, serviceDb)).display.trim(); }
  catch { return apiFail('CONTENT_PROCESSING_UNAVAILABLE', 'Unable to prepare your appeal; please try again', 503); }
  if (body.length < 10) return apiFail('APPEAL_TOO_SHORT', 'Please add more details after sensitive numbers are hidden.', 422);
  if (body.length > 2000) return apiFail('APPEAL_TOO_LONG', 'Please shorten your appeal after sensitive information is hidden.', 422);

  // The database returns the open appeal instead of making a second one, so a retry is safe.
  const { data, error } = await serviceDb.rpc('create_vendor_suspension_appeal', {
    p_user_id: userId,
    p_vendor_id: vendorId,
    p_operation_id: randomUUID(),
    p_payload_hash: createHash('sha256').update(JSON.stringify({ userId, vendorId, body }), 'utf8').digest('hex'),
    p_body: body,
  });
  if (error) {
    if (error.message.includes('vendor_not_suspended')) return notSuspended();
    if (error.message.includes('vendor_not_found')) return apiFail('NOT_FOUND', 'Vendor not found', 404);
    console.error('[suspension-appeal] write failed:', error.message);
    return apiFail('WRITE_UNAVAILABLE', 'We could not confirm the appeal submission. Check its status before trying again.', 503);
  }
  const ticket = data as { id: string; created: boolean };
  return apiOk(ticket, { status: ticket.created ? 201 : 200 });
}
