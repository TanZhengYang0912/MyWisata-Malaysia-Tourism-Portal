import { AuditPersistenceError, requireRecordAudit } from '@/lib/audit';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { createBadgeSchema, updateBadgeSchema } from '@/lib/validation/outlet-badge-schemas';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';

const BADGE_FIELDS = 'id,slug,label_en,label_ms,label_zh,sort_order,is_active';
type Badge = { id: string; slug: string; label_en: string; label_ms: string; label_zh: string; sort_order: number; is_active: boolean };

async function requireBadgeAdmin(): Promise<{ error: Response } | { db: ReturnType<typeof createServiceClient> }> {
  const auth = await requireStaffPermission('admin.catalogue.review');
  if (auth.response) return { error: auth.response };
  if (!auth.user) return { error: apiFail('UNAUTHORIZED', 'Sign in required', 401) };
  return { db: createServiceClient() };
}

function dbFail(context: string, error: { message?: string }) {
  console.error(`[outlet-badges] ${context}`, error.message);
  return apiFail('DB_ERROR', 'Unable to save the badge', 500);
}

async function audited(action: string, badge: Badge, beforeData: Record<string, unknown> | undefined, afterData: Record<string, unknown>, status = 200) {
  try {
    await requireRecordAudit({ action, entityType: 'badge', entityId: badge.id, beforeData, afterData });
  } catch (error) {
    if (error instanceof AuditPersistenceError) return apiFail('AUDIT_UNAVAILABLE', 'Saved, but the change could not be recorded', 503);
    throw error;
  }
  return apiOk({ badge }, { status });
}

export async function GET() {
  const auth = await requireBadgeAdmin();
  if ('error' in auth) return auth.error;
  const { data, error } = await auth.db.from('badges').select(BADGE_FIELDS).order('sort_order').order('slug');
  if (error) {
    console.error('[outlet-badges] list failed', error.message);
    return apiFail('DB_ERROR', 'Unable to load the badges', 500);
  }
  return apiOk({ badges: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await requireBadgeAdmin();
  if ('error' in auth) return auth.error;
  const parsed = await parseBody(request, createBadgeSchema);
  if (!parsed.ok) return parsed.response;
  const names = { label_en: parsed.data.labelEn, label_ms: parsed.data.labelMs, label_zh: parsed.data.labelZh };

  const { data: last, error: lastError } = await auth.db.from('badges').select('sort_order').order('sort_order', { ascending: false }).limit(1).maybeSingle();
  if (lastError) return dbFail('order lookup failed', lastError);
  const suffix = crypto.randomUUID().slice(0, 6);
  const base = names.label_en.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 33) || 'badge';
  const insert = (slug: string) => auth.db.from('badges')
    .insert({ slug, ...names, sort_order: (last?.sort_order ?? 0) + 10 }).select(BADGE_FIELDS).single();
  let result = await insert(base.length < 2 ? `${base}_${suffix}` : base);
  // A renamed badge keeps its slug, so a new badge can want one that is taken.
  if (result.error?.code === '23505' && result.error.message.includes('badges_slug_key')) result = await insert(`${base}_${suffix}`);
  if (result.error?.code === '23505') return apiFail('DUPLICATE_BADGE', 'A badge with this English name already exists', 409);
  if (result.error) return dbFail('create failed', result.error);
  return audited('badge.created', result.data as Badge, undefined, names, 201);
}

export async function PATCH(request: Request) {
  const auth = await requireBadgeAdmin();
  if ('error' in auth) return auth.error;
  const parsed = await parseBody(request, updateBadgeSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const { data: current, error: currentError } = await auth.db.from('badges').select(BADGE_FIELDS).eq('id', body.id).maybeSingle();
  if (currentError) return dbFail('lookup failed', currentError);
  if (!current) return apiFail('NOT_FOUND', 'Badge not found', 404);
  const before = current as Badge;

  const wanted: Partial<Badge> = 'isActive' in body
    ? { is_active: body.isActive }
    : { label_en: body.labelEn, label_ms: body.labelMs, label_zh: body.labelZh };
  const changes = Object.fromEntries(Object.entries(wanted).filter(([key, value]) => before[key as keyof Badge] !== value));
  if (Object.keys(changes).length === 0) return apiOk({ badge: before });

  const { data, error } = await auth.db.from('badges')
    .update(changes).eq('id', body.id).select(BADGE_FIELDS).single();
  if (error?.code === '23505') return apiFail('DUPLICATE_BADGE', 'A badge with this English name already exists', 409);
  if (error) return dbFail('update failed', error);
  if ('isActive' in body) revalidatePublicCatalogue({ activities: true, outlets: true, vendors: true });
  return audited(
    'isActive' in body ? (body.isActive ? 'badge.activated' : 'badge.deactivated') : 'badge.renamed',
    data as Badge,
    Object.fromEntries(Object.keys(changes).map((key) => [key, before[key as keyof Badge]])),
    changes,
  );
}
