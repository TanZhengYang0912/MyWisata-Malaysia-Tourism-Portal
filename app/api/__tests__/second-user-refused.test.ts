import { beforeEach, describe, expect, it, vi } from 'vitest';

// Two customers and two vendors share one small in-memory database without row
// security. A row comes back unless the route filters it out, so dropping an
// ownership filter or check from a route makes its test fail.

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const A = id(1);
const B = id(2);
const VENDOR_A = id(3);
const VENDOR_B = id(4);
const OUTLET_A = id(5);
const ORDER_UNPAID = id(6);
const ORDER_PAID = id(7);
const ITEM = id(8);
const THREAD = id(9);
const TICKET = 'aaaaaaaa-1111-4111-8111-111111111111';
const WITHDRAWAL = 'bbbbbbbb-1111-4111-8111-111111111111';
const DRAFT = 'cccccccc-1111-4111-8111-111111111111';
const FILE = 'dddddddd-1111-4111-8111-111111111111.pdf';
const SECRET = 'belongs-to-user-a';

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ userId: '', rpcs: [] as string[], signed: [] as string[] }));

const order = (orderId: string, status: string) => ({
  id: orderId, display_id: SECRET, user_id: A, guest_subject_id: null, status, total_amount: 10,
  contact_email: SECRET, contact_name: SECRET, contact_phone: null,
});
const TABLES: Record<string, Row[]> = {
  orders: [order(ORDER_UNPAID, 'pending_payment'), order(ORDER_PAID, 'paid')],
  order_items: [{ id: ITEM, order_id: ORDER_PAID, product_id: 'product', vendor_id: VENDOR_A, outlet_id: OUTLET_A }],
  products: [{ id: 'product', product_type: 'digital', digital_asset_url: SECRET, digital_asset_name: SECRET, vendor_id: VENDOR_A }],
  withdrawal_requests: [{ id: WITHDRAWAL, user_id: A, amount: 10, payout_fee: 0, status: 'pending', destination_label: SECRET }],
  support_tickets: [{ id: TICKET, user_id: A }],
  support_ticket_replies: [{ id: 'reply', ticket_id: TICKET, attachment_url: `${TICKET}/${FILE}` }],
  chat_threads: [{ id: THREAD, customer_id: A, outlet_id: OUTLET_A, vendor_id: VENDOR_A, outlets: { name: SECRET } }],
  chat_messages: [{ id: 'message', thread_id: THREAD, sender_id: A, body: SECRET, attachment_url: `${THREAD}/${FILE}` }],
  vendors: [
    { id: VENDOR_A, owner_id: A, status: 'approved', kind: 'standard' },
    { id: VENDOR_B, owner_id: B, status: 'approved', kind: 'standard' },
  ],
  outlets: [
    { id: OUTLET_A, vendor_id: VENDOR_A, vendors: { owner_id: A } },
    { id: 'outlet-b', vendor_id: VENDOR_B, vendors: { owner_id: B } },
  ],
};

const read = (row: Row, column: string) => column.split('.').reduce<unknown>((value, key) => (value as Row | null)?.[key], row);

function table(name: string) {
  let rows = TABLES[name] ?? [];
  const one = async () => ({ data: rows[0] ?? null, error: rows[0] ? null : { code: 'PGRST116', message: 'no rows' } });
  const query: Record<string, unknown> = {
    eq: (column: string, value: unknown) => { rows = rows.filter((row) => read(row, column) === value); return query; },
    in: (column: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(read(row, column))); return query; },
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    single: one,
    then: (done: (value: unknown) => unknown) => done({ data: rows, count: rows.length, error: null }),
  };
  for (const other of ['select', 'neq', 'is', 'not', 'or', 'gt', 'gte', 'lt', 'lte', 'order', 'limit', 'range']) query[other] = () => query;
  return query;
}

const client = () => ({
  auth: {
    getUser: async () => ({ data: { user: { id: state.userId } }, error: null }),
    getClaims: async () => ({ data: { claims: { sub: state.userId, aal: 'aal1' } }, error: null }),
  },
  from: table,
  rpc: async (name: string, args: Row = {}) => {
    state.rpcs.push(name);
    if (name === 'get_kyc_draft_document') return { data: args.p_owner_user_id === A ? `${A}/drafts/${DRAFT}/front.jpg` : null, error: null };
    return { data: name.includes('refund') ? { id: 'refund' } : null, error: null };
  },
  storage: {
    from: () => ({
      createSignedUrl: async (path: string) => { state.signed.push(path); return { data: { signedUrl: SECRET }, error: null }; },
      download: async (path: string) => { state.signed.push(path); return { data: new Blob([SECRET]), error: null }; },
    }),
  },
});

vi.mock('next/headers', async (original) => ({ ...(await original<typeof import('next/headers')>()), headers: async () => new Headers() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => client() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => client() }));
vi.mock('@/lib/affiliate/admin-guard', async (original) => ({
  ...(await original<typeof import('@/lib/affiliate/admin-guard')>()), isSuperAdmin: async () => false,
}));
vi.mock('@/lib/staff-permissions/server', async (original) => ({
  ...(await original<typeof import('@/lib/staff-permissions/server')>()), hasStaffPermission: async () => false,
}));
vi.mock('@/lib/stripe', () => ({ stripe: {} }));
vi.mock('@/lib/vendor-notifications/emit', () => ({ emitVendorNotification: async () => undefined }));

type Handler = (request: Request, context: { params: Promise<never> }) => Promise<Response | undefined>;
const CASES: [string, () => Promise<unknown>, 'GET' | 'POST', Record<string, string>, { query?: string; body?: unknown }][] = [
  ['order payment session', () => import('../customer/orders/[orderId]/payment-session/route'), 'GET', { orderId: ORDER_UNPAID }, {}],
  ['order refund', () => import('../orders/[orderId]/refund/route'), 'POST', { orderId: ORDER_PAID }, { body: { reason: 'Changed my plans' } }],
  ['digital download', () => import('../orders/[orderId]/digital/[orderItemId]/route'), 'GET', { orderId: ORDER_PAID, orderItemId: ITEM }, {}],
  ['withdrawal receipt', () => import('../wallet/withdrawals/[id]/receipt/route'), 'GET', { id: WITHDRAWAL }, {}],
  ['KYC draft document', () => import('../kyc/draft/documents/[draftId]/[side]/route'), 'GET', { draftId: DRAFT, side: 'front' }, {}],
  ['support ticket attachment', () => import('../support/tickets/[id]/attachments/route'), 'GET', { id: TICKET }, { query: `?path=${TICKET}/${FILE}` }],
  ['chat attachment', () => import('../chat/[threadId]/attachments/route'), 'GET', { threadId: THREAD }, { query: `?path=${THREAD}/${FILE}` }],
  ['chat messages', () => import('../customer/chat/[threadId]/route'), 'GET', { threadId: THREAD }, {}],
  ['vendor inbox thread', () => import('../vendors/[vendorId]/inbox/[threadId]/route'), 'GET', { vendorId: VENDOR_A, threadId: THREAD }, {}],
  ['inbox thread through one\'s own vendor', () => import('../vendors/[vendorId]/inbox/[threadId]/route'), 'GET', { vendorId: VENDOR_B, threadId: THREAD }, {}],
];

async function call(userId: string, [, load, method, params, { query = '', body }]: (typeof CASES)[number]) {
  state.userId = userId;
  const handler = (await load() as Record<string, Handler>)[method];
  const request = new Request(`http://localhost/api${query}`, {
    method,
    headers: method === 'POST' ? { 'content-type': 'application/json', origin: 'http://localhost' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const response = (await handler(request, { params: Promise.resolve(params as never) }))!;
  return { status: response.status, text: await response.text() };
}

describe('another user\'s private record', () => {
  beforeEach(() => { state.rpcs = []; state.signed = []; });

  it.each(CASES)('%s is refused', async (...route) => {
    const { status, text } = await call(B, route);
    expect([403, 404]).toContain(status);
    expect(text).not.toContain(SECRET);
    expect(state.signed).toEqual([]);
    expect(state.rpcs.filter((name) => name.includes('refund'))).toEqual([]);
  });

  // Without this, a wrong fixture could refuse everyone and hide a missing check.
  it.each(CASES.slice(0, -1))('%s reaches its owner', async (...route) => {
    expect([401, 403, 404]).not.toContain((await call(A, route)).status);
  });
});
