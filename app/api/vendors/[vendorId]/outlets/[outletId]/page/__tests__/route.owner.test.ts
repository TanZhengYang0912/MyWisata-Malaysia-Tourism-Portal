import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultOutletPageDocument } from '@/lib/vendor/outlet-page-schema';

// authorizeOutlet is deliberately not mocked: these tests prove who may write, end to end.
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  authFrom: vi.fn(),
  serviceFrom: vi.fn(),
  storageFrom: vi.fn(),
  generateContentDraft: vi.fn(),
  reserveAiQuota: vi.fn(),
  upsertPendingHotelProfile: vi.fn(),
  reserveVendorMediaObject: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, from: mocks.authFrom })),
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({ from: mocks.serviceFrom, storage: { from: mocks.storageFrom } }),
}));
vi.mock('@/backend/domains/catalogue', () => ({ getOutletProductIds: vi.fn(async () => new Set()) }));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: vi.fn() }));
vi.mock('@/lib/ai/content-assistant', () => ({ generateContentDraft: mocks.generateContentDraft }));
vi.mock('@/lib/rate-limit/ai', () => ({ reserveAiQuota: mocks.reserveAiQuota }));
vi.mock('@/lib/customer/hotel-outlet', () => ({ isHotelOutlet: vi.fn(async () => true) }));
vi.mock('@/lib/vendor/hotel-profile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/vendor/hotel-profile')>()),
  loadLiveHotelProfile: vi.fn(async () => ({ about: '', amenityCodes: [], checkInTime: '15:00', checkOutTime: '12:00', policies: '', photos: [] })),
  upsertPendingHotelProfile: mocks.upsertPendingHotelProfile,
}));
vi.mock('@/lib/vendor/media-objects', () => ({
  reserveVendorMediaObject: mocks.reserveVendorMediaObject,
  markVendorMediaObjectStored: vi.fn(),
  MEDIA_RESERVE_FAILED: { code: 'UPLOAD_UNAVAILABLE', message: 'Unavailable', status: 503 },
}));

const pageRoute = await import('../route');
const publishRoute = await import('../publish/route');
const aiRoute = await import('@/app/api/vendors/[vendorId]/ai/content/route');
const hotelRoute = await import('../../hotel-profile/route');
const photoRoute = await import('../../hotel-profile/photos/route');

const VENDOR_ID = '5f2c1a7e-2026-4123-8123-0123456789ab';
const OTHER_VENDOR_ID = '6f2c1a7e-2026-4123-8123-0123456789ab';
const OUTLET_ID = '3197969f-d0ea-41c2-ac23-9bf666289453';
const SIBLING_OUTLET_ID = '4197969f-d0ea-41c2-ac23-9bf666289453';
const OTHER_OUTLET_ID = '5197969f-d0ea-41c2-ac23-9bf666289453';

type Row = Record<string, unknown>;

const state = {
  status: 'approved',
  kind: 'shop',
  managerOf: [] as Array<{ user: string; outlet: string; vendor: string }>,
  page: null as Row | null,
  writes: [] as Array<{ table: string; op: string; value: Row; outletId: unknown }>,
};

const OWNERS: Record<string, string> = { [VENDOR_ID]: 'owner-1', [OTHER_VENDOR_ID]: 'owner-2' };
const OUTLETS: Record<string, string[]> = { [VENDOR_ID]: [OUTLET_ID, SIBLING_OUTLET_ID], [OTHER_VENDOR_ID]: [OTHER_OUTLET_ID] };

/** Answers from the filters the route really applied, so a dropped scope filter changes the result. */
function authTable(table: string) {
  const filters: Row = {};
  const rows = (): Row[] => {
    if (table === 'vendors') {
      const id = String(filters.id);
      return OWNERS[id] ? [{ id, owner_id: OWNERS[id], status: state.status, kind: state.kind }] : [];
    }
    if (table === 'outlets') return (OUTLETS[String(filters.vendor_id)] ?? []).map((id) => ({ id }));
    if (table === 'outlet_managers') {
      return state.managerOf.filter((row) => row.user === filters.user_id).map((row) => ({ outlet_id: row.outlet, outlets: { vendor_id: row.vendor } }));
    }
    return [];
  };
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => { filters[column] = value; return builder; },
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve),
  };
  return builder;
}

function serviceTable(table: string) {
  let write: (typeof state.writes)[number] | null = null;
  const result = () => ({
    data: table === 'outlet_pages' ? (write ? { ...state.page, ...write.value } : state.page) : table === 'outlets' ? { name: 'Jalan Burma' } : null,
    error: null,
  });
  const record = (op: string) => (value: Row) => {
    write = { table, op, value, outletId: value.outlet_id };
    state.writes.push(write);
    return builder;
  };
  const builder = {
    select: () => builder,
    order: () => builder,
    limit: () => builder,
    eq: (column: string, value: unknown) => { if (write && column === 'outlet_id') write.outletId = value; return builder; },
    upsert: record('upsert'),
    update: record('update'),
    insert: record('insert'),
    maybeSingle: async () => result(),
    single: async () => result(),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
  };
  return builder;
}

const document = createDefaultOutletPageDocument('Jalan Burma');
const context = (vendorId: string, outletId: string) => ({ params: Promise.resolve({ vendorId, outletId }) });
const json = (body: unknown, method = 'POST') => new Request('http://localhost/x', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const save = (vendorId = VENDOR_ID, outletId = OUTLET_ID, expectedDraftVersion = 4) =>
  pageRoute.PATCH(json({ document, expectedDraftVersion }, 'PATCH'), context(vendorId, outletId));
const reset = (vendorId = VENDOR_ID, outletId = OUTLET_ID) =>
  pageRoute.DELETE(new Request('http://localhost/x', { method: 'DELETE' }), context(vendorId, outletId));
const publish = (vendorId = VENDOR_ID, outletId = OUTLET_ID, expectedDraftVersion = 4) =>
  publishRoute.POST(json({ expectedDraftVersion }), context(vendorId, outletId));
const aiDraft = (vendorId = VENDOR_ID, outletId = OUTLET_ID) =>
  aiRoute.POST(json({ surface: 'outlet_page', outletId }), { params: Promise.resolve({ vendorId }) });
const hotelProfile = (vendorId = VENDOR_ID, outletId = OUTLET_ID) =>
  hotelRoute.POST(json({ about: 'A resort.', amenityCodes: [], checkInTime: '15:00', checkOutTime: '12:00', policies: '', photos: [] }), context(vendorId, outletId));
const hotelPhoto = (vendorId = VENDOR_ID, outletId = OUTLET_ID) => {
  const form = new FormData();
  form.append('file', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], 'room.png', { type: 'image/png' }));
  return photoRoute.POST(new Request('http://localhost/x', { method: 'POST', body: form }), context(vendorId, outletId));
};

const pageCalls = [['save', save], ['reset', reset], ['publish', publish], ['AI draft', aiDraft]] as const;
const allCalls = [...pageCalls, ['hotel profile', hotelProfile], ['hotel photo', hotelPhoto]] as const;

const signIn = (id: string | null) => mocks.getUser.mockResolvedValue({ data: { user: id ? { id } : null }, error: null });

/** The refusal happened before the service client, AI, storage or a review submission was touched. */
function expectNothingHappened() {
  expect(state.writes).toEqual([]);
  expect(mocks.serviceFrom).not.toHaveBeenCalled();
  expect(mocks.storageFrom).not.toHaveBeenCalled();
  expect(mocks.reserveAiQuota).not.toHaveBeenCalled();
  expect(mocks.generateContentDraft).not.toHaveBeenCalled();
  expect(mocks.upsertPendingHotelProfile).not.toHaveBeenCalled();
  expect(mocks.reserveVendorMediaObject).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, {
    status: 'approved',
    kind: 'shop',
    managerOf: [],
    page: { outlet_id: OUTLET_ID, draft_document: document, draft_version: 4, published_document: document, published_version: 2 },
    writes: [],
  });
  mocks.authFrom.mockImplementation(authTable);
  mocks.serviceFrom.mockImplementation(serviceTable);
  mocks.storageFrom.mockReturnValue({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: 'https://x.test/room.png' } }) });
  mocks.reserveAiQuota.mockResolvedValue(true);
  mocks.generateContentDraft.mockResolvedValue({ available: true, provider: 'test', model: 'test', draft: { title: 'T', body: 'B' } });
  mocks.upsertPendingHotelProfile.mockResolvedValue({ id: 's1' });
  mocks.reserveVendorMediaObject.mockResolvedValue({ ok: true, objectId: 'm1' });
  signIn('owner-1');
});

describe('owner of an approved vendor', () => {
  it('saves the draft of an outlet they do not manage', async () => {
    const response = await save();
    expect(response.status).toBe(200);
    expect(state.writes).toEqual([{ table: 'outlet_pages', op: 'upsert', outletId: OUTLET_ID, value: expect.objectContaining({ draft_version: 5 }) }]);
    expect(state.writes[0].value).not.toHaveProperty('published_document');
  });

  it('resets the draft', async () => {
    expect((await reset()).status).toBe(200);
    expect(state.writes).toEqual([{ table: 'outlet_pages', op: 'update', outletId: OUTLET_ID, value: expect.objectContaining({ draft_version: 5 }) }]);
  });

  it('publishes and is recorded as the publisher', async () => {
    expect((await publish()).status).toBe(200);
    expect(state.writes).toEqual([{ table: 'outlet_pages', op: 'update', outletId: OUTLET_ID, value: expect.objectContaining({ published_version: 3, last_published_by: 'owner-1' }) }]);
  });

  it.each([['AI draft', aiDraft, 200], ['hotel profile', hotelProfile, 200], ['hotel photo', hotelPhoto, 201]] as const)('may use the editor API: %s', async (_name, call, status) => {
    expect((await call()).status).toBe(status);
  });

  it.each([['save', save], ['publish', publish]] as const)('gets 409 on %s when the draft changed elsewhere, and nothing is written', async (_name, call) => {
    const response = await call(VENDOR_ID, OUTLET_ID, 3);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('STALE_DRAFT');
    expect(state.writes).toEqual([]);
  });

  it('keeps the owner scope when they also manage one outlet', async () => {
    state.managerOf = [{ user: 'owner-1', outlet: SIBLING_OUTLET_ID, vendor: VENDOR_ID }];
    expect((await save()).status).toBe(200);
  });
});

describe('refused callers', () => {
  it.each(allCalls)('%s: an outlet of another vendor under the own vendor id', async (_name, call) => {
    expect((await call(VENDOR_ID, OTHER_OUTLET_ID)).status).toBe(403);
    expectNothingHappened();
  });

  it.each(allCalls)('%s: the owner of another vendor', async (_name, call) => {
    expect((await call(OTHER_VENDOR_ID, OTHER_OUTLET_ID)).status).toBe(403);
    expectNothingHappened();
  });

  it.each(allCalls)('%s: a signed-in user with no role in the vendor', async (_name, call) => {
    signIn('customer-1');
    expect((await call()).status).toBe(403);
    expectNothingHappened();
  });

  it.each(allCalls)('%s: a visitor who is not signed in', async (_name, call) => {
    signIn(null);
    expect((await call()).status).toBe(401);
    expectNothingHappened();
  });

  it.each(allCalls)('%s: the owner of an event vendor', async (_name, call) => {
    state.kind = 'event';
    const response = await call();
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('EVENT_VENDOR_FORBIDDEN');
    expectNothingHappened();
  });

  it.each(pageCalls.flatMap(([name, call]) => ['pending', 'rejected', 'suspended'].map((status) => [name, status, call] as const)))(
    '%s: the owner of a %s vendor',
    async (_name, status, call) => {
      state.status = status;
      expect((await call()).status).toBe(403);
      expectNothingHappened();
    },
  );
});

describe('outlet manager', () => {
  beforeEach(() => {
    signIn('manager-1');
    state.managerOf = [{ user: 'manager-1', outlet: OUTLET_ID, vendor: VENDOR_ID }];
  });

  it.each(pageCalls.filter(([name]) => name !== 'AI draft'))('%s works for the assigned outlet', async (_name, call) => {
    expect((await call()).status).toBe(200);
  });

  it('gets no AI draft of the assigned outlet page', async () => {
    expect((await aiDraft()).status).toBe(403);
    expectNothingHappened();
  });

  it.each(pageCalls)('%s is still refused for a sibling outlet', async (_name, call) => {
    expect((await call(VENDOR_ID, SIBLING_OUTLET_ID)).status).toBe(403);
    expectNothingHappened();
  });

  it.each(pageCalls)('%s is still refused while the vendor is suspended', async (_name, call) => {
    state.status = 'suspended';
    expect((await call()).status).toBe(403);
    expectNothingHappened();
  });
});
