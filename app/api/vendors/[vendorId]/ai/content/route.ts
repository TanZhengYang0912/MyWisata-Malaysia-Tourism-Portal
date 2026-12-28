import { z } from 'zod';
import { apiFail, apiOk, databaseUuidSchema, parseBody } from '@/lib/validation/schemas';
import { authorizeOutlet, authorizeVendor } from '@/lib/vendor-authorization';
import { generateContentDraft } from '@/lib/ai/content-assistant';
import { startAiGenerationLog } from '@/lib/ai/generation-log';
import { reserveAiQuota } from '@/lib/rate-limit/ai';

interface Props { params: Promise<{ vendorId: string }> }

const contentSchema = z.discriminatedUnion('surface', [
  z.object({
    surface: z.literal('business_profile'),
    name: z.string().trim().min(2).max(255),
    businessType: z.string().trim().max(120).optional(),
    description: z.string().trim().max(2000).optional(),
  }).strict(),
  z.object({
    surface: z.literal('outlet_page'),
    outletId: databaseUuidSchema,
    // The unsaved hero and SEO text currently in the editor. Outlet facts and
    // products are read on the server from the authorized outlet instead.
    heroTitle: z.string().trim().max(255).optional(),
    heroBody: z.string().trim().max(2000).optional(),
    seoDescription: z.string().trim().max(500).optional(),
  }).strict(),
  z.object({
    surface: z.literal('inbox_reply'),
    threadId: databaseUuidSchema,
  }).strict(),
]);

type OutletFactsRow = { name: string | null; city: string | null; state: string | null; hotel_about: string | null; amenity_codes: string[] | null };
type OutletProductRow = { name: string | null; product_type: string | null; categories: { name: string | null } | { name: string | null }[] | null };

function categoryName(value: OutletProductRow['categories']): string | undefined {
  const row = Array.isArray(value) ? value[0] : value;
  return row?.name?.trim() || undefined;
}

function providerError(reason: 'not_configured' | 'authentication_failed' | 'rate_limited' | 'sensitive_input' | 'unavailable') {
  if (reason === 'sensitive_input') return apiFail('AI_PERSONAL_DATA_WITHHELD', 'Your content was not sent to AI because it may contain personal details. Remove phone, email, identity, bank, or private-address details and try again, or write the content manually.', 422);
  if (reason === 'not_configured' || reason === 'authentication_failed') return apiFail('AI_UNAVAILABLE', 'AI writing is temporarily unavailable. You can write this content manually or contact platform support if the problem continues.', 503);
  if (reason === 'rate_limited') return apiFail('AI_RATE_LIMITED', 'The AI provider is temporarily rate limited. Please try again later.', 429);
  return apiFail('AI_UNAVAILABLE', 'AI writing is temporarily unavailable. You can write this content manually or contact platform support if the problem continues.', 503);
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const parsed = await parseBody(request, contentSchema);
  if (!parsed.ok) return parsed.response;

  const access = parsed.data.surface === 'business_profile'
    ? await authorizeVendor(vendorId, ['vendor_owner'])
    : parsed.data.surface === 'outlet_page'
      ? await authorizeOutlet(vendorId, parsed.data.outletId, ['vendor_owner'], { requireApproved: true })
      : await authorizeVendor(vendorId);
  if (!access.ok) return access.response;

  const generation = startAiGenerationLog({ request, db: access.access.serviceDb, userId: access.access.userId, vendorId, surface: parsed.data.surface });
  const hasQuota = await reserveAiQuota(request, 'vendor-content', access.access.userId);
  if (!hasQuota) {
    generation.rateLimited();
    return providerError('rate_limited');
  }

  let context: Record<string, unknown>;
  if (parsed.data.surface === 'business_profile') {
    context = { name: parsed.data.name, businessType: parsed.data.businessType || undefined, description: parsed.data.description || undefined };
  } else if (parsed.data.surface === 'outlet_page') {
    const outletId = parsed.data.outletId;
    // authorizeOutlet above proved this outlet is in the caller's scope; the
    // vendor_id filter keeps the service-role read inside the same vendor.
    const [{ data: outlet, error: outletError }, { data: productRows, error: productError }] = await Promise.all([
      access.access.serviceDb
        .from('outlets')
        .select('name,city,state,hotel_about,amenity_codes')
        .eq('id', outletId)
        .eq('vendor_id', vendorId)
        .maybeSingle(),
      access.access.serviceDb
        .from('products')
        .select('name,product_type,categories(name)')
        .eq('outlet_id', outletId)
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(24),
    ]);
    if (outletError || productError) {
      console.error('[ai/content] outlet facts lookup failed:', (outletError || productError)?.message);
      return apiFail('DB_ERROR', 'Unable to load outlet details', 500);
    }
    if (!outlet) return apiFail('NOT_FOUND', 'Outlet not found in your assigned scope', 404);
    const facts = outlet as OutletFactsRow;
    const products = ((productRows ?? []) as OutletProductRow[])
      .filter((product) => product.name?.trim())
      .map((product) => ({ name: product.name!.trim(), type: product.product_type || undefined, category: categoryName(product.categories) }));
    context = {
      outletName: facts.name?.trim() || undefined,
      location: [facts.city, facts.state].filter(Boolean).join(', ') || undefined,
      about: facts.hotel_about?.trim() || undefined,
      amenities: facts.amenity_codes?.length ? facts.amenity_codes : undefined,
      products,
      currentHeroTitle: parsed.data.heroTitle || undefined,
      currentHeroBody: parsed.data.heroBody || undefined,
      currentSeoDescription: parsed.data.seoDescription || undefined,
    };
  } else {
    const { data: thread, error: threadError } = await access.access.authDb
      .from('chat_threads')
      .select('id,customer_id,outlet_id')
      .eq('id', parsed.data.threadId)
      .in('outlet_id', access.access.outletIds)
      .maybeSingle();
    if (threadError) {
      console.error('[ai/content] thread lookup failed:', threadError.message);
      return apiFail('DB_ERROR', 'Unable to load conversation', 500);
    }
    if (!thread) return apiFail('NOT_FOUND', 'Conversation not found in your assigned scope', 404);

    const { data: messages, error: messagesError } = await access.access.authDb
      .from('chat_messages')
      .select('sender_id,body,created_at')
      .eq('thread_id', thread.id)
      .order('created_at', { ascending: false })
      .limit(12);
    if (messagesError) {
      console.error('[ai/content] messages lookup failed:', messagesError.message);
      return apiFail('DB_ERROR', 'Unable to load conversation messages', 500);
    }
    if (!messages?.length) return apiFail('EMPTY_CONVERSATION', 'This conversation has no messages to reply to', 422);

    context = {
      messages: messages.reverse().map((message: { sender_id: string; body: string; created_at: string }) => ({
        speaker: message.sender_id === thread.customer_id ? 'traveller' : 'vendor',
        text: message.body,
      })),
    };
  }

  try {
    const result = await generateContentDraft(parsed.data.surface, context);
    await generation.finished(result);
    if (!result.available) return providerError(result.reason);
    return apiOk({ generationId: generation.id, draft: result.draft, provider: result.provider, model: result.model });
  } catch (error) {
    generation.failed();
    console.error('[ai] content draft failed', error instanceof Error ? error.message : error);
    return providerError('unavailable');
  }
}
