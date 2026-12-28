import { beforeEach, describe, expect, it, vi } from 'vitest';

const ID = 'c64a457a-d4a7-4432-91b8-c9786683283e';
const badge = { id: ID, slug: 'late_night', label_en: 'Late Night', label_ms: 'Lewat Malam', label_zh: '深夜营业', sort_order: 40, is_active: true };
const state = vi.hoisted(() => ({
  denied: false,
  insertErrors: [] as Array<{ code: string; message: string } | null>,
  writes: [] as Array<{ op: string; payload: Record<string, unknown> }>,
  audits: [] as Array<Record<string, unknown>>,
  revalidate: vi.fn(),
}));

vi.mock('@/lib/staff-permissions/server', () => ({
  requireStaffPermission: vi.fn(async () => (state.denied ? { response: new Response('{}', { status: 403 }) } : { user: { id: 'admin-1' } })),
}));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: state.revalidate }));
vi.mock('@/lib/audit', () => ({ AuditPersistenceError: class extends Error {}, requireRecordAudit: vi.fn(async (audit: Record<string, unknown>) => { state.audits.push(audit); }) }));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: () => {
      let result: { data: unknown; error: unknown } = { data: badge, error: null };
      const chain: Record<string, unknown> = { single: async () => result, maybeSingle: async () => result, then: (resolve: (value: unknown) => void) => resolve({ data: [badge], error: null }) };
      for (const method of ['select', 'order', 'limit', 'eq']) chain[method] = () => chain;
      chain.insert = (payload: Record<string, unknown>) => { state.writes.push({ op: 'insert', payload }); result = { data: { ...badge, ...payload }, error: state.insertErrors.shift() ?? null }; return chain; };
      chain.update = (payload: Record<string, unknown>) => { state.writes.push({ op: 'update', payload }); result = { data: { ...badge, ...payload }, error: null }; return chain; };
      return chain;
    },
  }),
}));

const route = await import('../route');
const json = (method: string, body: unknown) => new Request('http://localhost/api/admin/outlet-badges', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const names = { labelEn: 'Halal Friendly', labelMs: 'Mesra Halal', labelZh: '清真友好' };

describe('admin badge list API', () => {
  beforeEach(() => { Object.assign(state, { denied: false, insertErrors: [], writes: [], audits: [] }); state.revalidate.mockClear(); });

  it('is for catalogue reviewers only', async () => {
    state.denied = true;
    expect((await route.GET()).status).toBe(403);
    expect((await route.POST(json('POST', names))).status).toBe(403);
    expect((await route.PATCH(json('PATCH', { id: ID, isActive: false }))).status).toBe(403);
    expect(state.writes).toHaveLength(0);
  });

  it('adds a badge at the end of the list and records it', async () => {
    expect((await route.POST(json('POST', names))).status).toBe(201);
    expect(state.writes[0].payload).toEqual({ slug: 'halal_friendly', label_en: 'Halal Friendly', label_ms: 'Mesra Halal', label_zh: '清真友好', sort_order: 50 });
    expect(state.audits[0]).toMatchObject({ action: 'badge.created', entityType: 'badge', entityId: ID });
  });

  it('refuses a repeated name, but not a slug kept by a renamed badge', async () => {
    state.insertErrors = [{ code: '23505', message: 'duplicate key value violates unique constraint "badges_label_en_key"' }];
    const response = await route.POST(json('POST', names));
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('DUPLICATE_BADGE');

    state.writes = [];
    state.insertErrors = [{ code: '23505', message: 'duplicate key value violates unique constraint "badges_slug_key"' }];
    expect((await route.POST(json('POST', names))).status).toBe(201);
    expect(state.writes[1].payload.slug).toMatch(/^halal_friendly_[0-9a-f]{6}$/);
  });

  it('needs all three names, each up to 40 characters', async () => {
    expect((await route.POST(json('POST', { ...names, labelMs: ' ' }))).status).toBe(422);
    expect((await route.POST(json('POST', { ...names, labelZh: 'x'.repeat(41) }))).status).toBe(422);
    expect((await route.POST(json('POST', { ...names, labelEn: '夜宵' }))).status).toBe(201);
    expect(state.writes[0].payload.slug).toMatch(/^badge$/);
  });

  it('writes only what changed and refreshes customer pages when a badge is turned off', async () => {
    expect((await route.PATCH(json('PATCH', { id: ID, isActive: true }))).status).toBe(200);
    expect(state.writes).toHaveLength(0);
    expect((await route.PATCH(json('PATCH', { id: ID, isActive: false }))).status).toBe(200);
    expect(state.writes[0].payload).toMatchObject({ is_active: false });
    expect(state.audits[0]).toMatchObject({ action: 'badge.deactivated', beforeData: { is_active: true }, afterData: { is_active: false } });
    expect(state.revalidate).toHaveBeenCalledOnce();
    expect((await route.PATCH(json('PATCH', { id: ID, labelEn: 'Open Late', labelMs: 'Lewat Malam', labelZh: '深夜营业' }))).status).toBe(200);
    expect(state.audits[1]).toMatchObject({ action: 'badge.renamed', beforeData: { label_en: 'Late Night' }, afterData: { label_en: 'Open Late' } });
  });
});
