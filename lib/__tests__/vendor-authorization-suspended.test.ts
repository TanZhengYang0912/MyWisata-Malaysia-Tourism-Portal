import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn(), serviceFrom: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, from: mocks.from })) }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: mocks.serviceFrom }) }));
vi.mock('@/lib/events/event-staff', () => ({ activeEventStaffLocationIds: vi.fn(async () => ({ locationIds: ['stall-1'], error: null })) }));

import { authorizeOutlet, authorizeVendor, authorizeVendorProductWrite } from '../vendor-authorization';

const VENDOR_ID = '5f2c1a7e-2026-4123-8123-0123456789ab';

function chain(data: unknown) {
  const result = { data, error: null };
  const value: Record<string, unknown> = {};
  value.select = vi.fn(() => value);
  value.eq = vi.fn(() => value);
  value.maybeSingle = vi.fn(async () => result);
  value.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return value;
}

/** `rlsHidesVendor`: the caller cannot read the vendor row, as for anyone but the owner of a suspended vendor. */
function vendorWith(status: string, { ownerId = 'user-1', assignments = [] as unknown[], rlsHidesVendor = false } = {}) {
  const vendor = { id: VENDOR_ID, owner_id: ownerId, status, kind: 'shop' };
  mocks.from.mockImplementation((table: string) => chain(
    table === 'vendors' ? (rlsHidesVendor ? null : vendor) : table === 'outlets' ? [{ id: 'outlet-1' }] : assignments,
  ));
  mocks.serviceFrom.mockImplementation(() => chain(vendor));
}

async function answer(result: Awaited<ReturnType<typeof authorizeVendor>>) {
  return result.ok ? 'ok' : `${result.response.status} ${(await result.response.json()).error.code}`;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
});

describe('owner access by vendor status and route option', () => {
  const none = {};
  const requireApproved = { requireApproved: true };
  const allowSuspended = { allowSuspended: true };
  const both = { requireApproved: true, allowSuspended: true };

  it.each([
    ['approved', none, 'ok'],
    ['approved', requireApproved, 'ok'],
    ['approved', allowSuspended, 'ok'],
    ['approved', both, 'ok'],
    ['pending', none, 'ok'],
    ['pending', requireApproved, '403 VENDOR_NOT_APPROVED'],
    ['pending', allowSuspended, 'ok'],
    ['pending', both, '403 VENDOR_NOT_APPROVED'],
    ['rejected', none, 'ok'],
    ['rejected', requireApproved, '403 VENDOR_NOT_APPROVED'],
    ['rejected', allowSuspended, 'ok'],
    ['rejected', both, '403 VENDOR_NOT_APPROVED'],
    ['suspended', none, '403 VENDOR_SUSPENDED'],
    ['suspended', requireApproved, '403 VENDOR_SUSPENDED'],
    ['suspended', allowSuspended, 'ok'],
    ['suspended', both, 'ok'],
  ])('%s with %o answers %s', async (status, options, expected) => {
    vendorWith(status);
    expect(await answer(await authorizeVendor(VENDOR_ID, undefined, options))).toBe(expected);
  });

  it('tells the suspended owner what is still possible', async () => {
    vendorWith('suspended');
    const result = await authorizeVendor(VENDOR_ID);
    if (result.ok) throw new Error('expected a refusal');
    expect((await result.response.json()).error.message)
      .toBe('This vendor account is suspended. You can still view it and complete orders customers have already paid for.');
  });

  it('passes the option on through authorizeOutlet', async () => {
    vendorWith('suspended');
    expect(await answer(await authorizeOutlet(VENDOR_ID, 'outlet-1'))).toBe('403 VENDOR_SUSPENDED');
    expect(await answer(await authorizeOutlet(VENDOR_ID, 'outlet-1', undefined, allowSuspended))).toBe('ok');
    expect(await answer(await authorizeOutlet(VENDOR_ID, 'outlet-2', undefined, allowSuspended))).toBe('403 FORBIDDEN');
  });

  it('never lets a suspended owner write products', async () => {
    vendorWith('suspended');
    expect(await answer(await authorizeVendorProductWrite(VENDOR_ID, { allowOwnerContent: true }))).toBe('403 VENDOR_SUSPENDED');
  });
});

describe('everyone else at a suspended vendor stays blocked', () => {
  const options = { allowSuspended: true, allowEventStaff: true };

  it.each([true, false])('refuses an assigned outlet manager (vendor row hidden: %s)', async (rlsHidesVendor) => {
    vendorWith('suspended', { ownerId: 'someone-else', assignments: [{ outlet_id: 'outlet-1', outlets: { vendor_id: VENDOR_ID } }], rlsHidesVendor });
    const result = await authorizeVendor(VENDOR_ID, undefined, options);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
  });

  it('refuses event staff', async () => {
    vendorWith('suspended', { ownerId: 'someone-else', rlsHidesVendor: true });
    expect(await answer(await authorizeVendor(VENDOR_ID, undefined, options))).toBe('403 FORBIDDEN');
  });
});
