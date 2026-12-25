import { z } from 'zod';
import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';
import { outletShortName } from '@/lib/outlet-display';
import { authorizeVendor, type VendorAuthorizationOptions } from '@/lib/vendor-authorization';
import { maskChatBody } from '@/lib/chat/moderation';
import { buildOrderContextSnapshot } from '@/lib/chat/context';
import { notifyNewChatMessage } from '@/lib/chat/notify';
import { toChatThreadSummaries } from '@/lib/chat/thread-summaries';

interface Props { params: Promise<{ vendorId: string }> }

const MAX_MESSAGE_LENGTH = 4_000;

const inboxMessageSchema = z.object({
  threadId: databaseUuidSchema,
  body: z.string().optional(),
  replyToId: databaseUuidSchema.optional(),
  contextOrderId: databaseUuidSchema.optional(),
});

async function authorize(vendorId: string, options?: VendorAuthorizationOptions) {
  const access = await authorizeVendor(vendorId, undefined, options);
  if (!access.ok) return { error: access.response };
  return { user: { id: access.access.userId }, db: access.access.authDb, service: access.access.serviceDb, outletIds: access.access.outletIds };
}

// Thread summaries only (latest message, unread count for this staff member,
// muted). The open thread's messages load from ./[threadId]. authorizeVendor
// has already resolved the outlets this user may see; the RPC is
// service-role only and is scoped to exactly those outlets.
export async function GET(_request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorize(vendorId, { allowSuspended: true });
  if ('error' in access) return access.error;
  const outletIds = access.outletIds;
  if (!outletIds.length) return apiOk([]);
  const { data, error } = await access.service.rpc('get_chat_thread_summaries', { p_user_id: access.user.id, p_outlet_ids: outletIds });
  if (error) {
    console.error('[inbox] thread summaries failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to load inbox conversations', 500);
  }
  return apiOk(toChatThreadSummaries(data, true).map((thread) => ({
    ...thread,
    outlets: { ...thread.outlets, full_name: thread.outlets.name, name: outletShortName(thread.outlets.name ?? '') },
  })));
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorize(vendorId);
  if ('error' in access) return access.error;
  let rawPayload: unknown;
  try { rawPayload = await request.json(); } catch { return apiFail('INVALID_BODY', 'Message body is required', 400); }
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return apiFail('INVALID_BODY', 'Message body is required', 400);
  }
  const rawRecord = rawPayload as Record<string, unknown>;
  if (typeof rawRecord.threadId !== 'string' || !rawRecord.threadId.trim()) {
    return apiFail('INVALID_BODY', 'Message body is required', 400);
  }
  const parsed = inboxMessageSchema.safeParse({
    threadId: rawRecord.threadId.trim(),
    body: rawRecord.body === undefined || rawRecord.body === null ? undefined : rawRecord.body,
    replyToId: typeof rawRecord.replyToId === 'string' && rawRecord.replyToId.trim() ? rawRecord.replyToId.trim() : undefined,
    contextOrderId: typeof rawRecord.contextOrderId === 'string' && rawRecord.contextOrderId.trim() ? rawRecord.contextOrderId.trim() : undefined,
  });
  if (!parsed.success) {
    return apiFail('VALIDATION_FAILED', 'Invalid conversation message parameters', 422);
  }
  const body = parsed.data;
  const rawBody = typeof body.body === 'string' ? body.body.trim() : '';
  if (rawBody.length > MAX_MESSAGE_LENGTH) {
    return apiFail('VALIDATION_FAILED', `Message cannot exceed ${MAX_MESSAGE_LENGTH} characters`, 422);
  }
  // An order-context card is a valid message on its own; a plain message still needs text.
  if (!rawBody && !body.contextOrderId) return apiFail('INVALID_BODY', 'Message body is required', 400);

  const { data: thread } = await access.db.from('chat_threads').select('id,outlet_id,customer_id').eq('id', body.threadId).maybeSingle();
  if (!thread) return apiFail('NOT_FOUND', 'Conversation not found', 404);
  const { data: outlet } = await access.db.from('outlets').select('id').eq('id', thread.outlet_id).eq('vendor_id', vendorId).in('id', access.outletIds).maybeSingle();
  if (!outlet) return apiFail('FORBIDDEN', 'Conversation is outside this vendor', 403);

  // Prevent cross-thread message reference IDOR.
  let verifiedReplyToId: string | null = null;
  if (body.replyToId) {
    const { data: replyTarget, error: replyLookupError } = await access.db
      .from('chat_messages')
      .select('id')
      .eq('id', body.replyToId)
      .eq('thread_id', thread.id)
      .maybeSingle();
    if (replyLookupError) {
      console.error('[inbox] reply target lookup failed:', replyLookupError.message);
      return apiFail('DB_ERROR', 'Unable to verify replied message', 500);
    }
    if (!replyTarget) return apiFail('NOT_FOUND', 'Replied message was not found in this conversation', 404);
    verifiedReplyToId = replyTarget.id;
  }

  const context = body.contextOrderId
    ? await buildOrderContextSnapshot(access.service, body.contextOrderId, thread.customer_id, access.outletIds)
    : null;
  if (body.contextOrderId && !context) return apiFail('NOT_FOUND', "That order isn't this customer's", 404);

  const { clean } = await maskChatBody(rawBody, access.service);
  const { data: message, error } = await access.service.from('chat_messages').insert({
    thread_id: thread.id,
    sender_id: access.user.id,
    body: clean,
    reply_to_message_id: verifiedReplyToId,
    context_order_id: context ? body.contextOrderId : null,
    context_snapshot: context,
  }).select().single();
  if (error) {
    console.error('[inbox] message insert failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to send message', 500);
  }
  // Invariant: every message insert must touch its thread — the unread badges'
  // Realtime subscriptions listen to filtered chat_threads UPDATEs, not inserts.
  await access.service.from('chat_threads').update({ last_message_at: new Date().toISOString() }).eq('id', thread.id);
  // Reopen an archived thread on new activity; never override a manually 'closed' one.
  await access.service.from('chat_threads').update({ status: 'open' }).eq('id', thread.id).eq('status', 'archived');
  // Notify the customer. Vendor-team awareness is covered by the inbox's own
  // realtime unread badges, so this no longer fans out to the vendor team.
  await notifyNewChatMessage(access.service, {
    threadId: thread.id, senderId: access.user.id, senderRole: 'vendor',
    customerId: thread.customer_id, vendorId, outletId: thread.outlet_id,
    preview: clean || null,
  });
  return apiOk(message, { status: 201 });
}
