import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({
  isOutletManager: true,
  inserted: [] as Record<string, unknown>[],
  existingCodes: [] as { code: string }[],
  outletIds: [] as string[],
  assignedOutletIds: [] as string[],
  outletId: '11111111-1111-4111-8111-111111111111',
}));

vi.mock('@/lib/vendor-authorization', () => ({
  authorizeVendor: vi.fn(async () => ({
    ok: true,
    access: {
      userId: fixtures.isOutletManager ? 'manager-user' : 'owner-user',
      vendorId: 'vendor-1',
      role: fixtures.isOutletManager ? 'outlet_manager' : 'vendor_owner',
      outletIds: fixtures.assignedOutletIds,
      isOwner: !fixtures.isOutletManager,
      isOutletManager: fixtures.isOutletManager,
      authDb: {},
      serviceDb: {
        from(table: string) {
          if (table === 'vouchers') {
            return {
              select() {
                return {
                  in: async (_column: string, codes: string[]) => ({
                    data: fixtures.existingCodes.filter((item) => codes.includes(item.code.toUpperCase())),
                    error: null,
                  }),
                  ilike: async (_column: string, pattern: string) => {
                    const prefix = pattern.replace(/%$/, '').toUpperCase();
                    return {
                      data: fixtures.existingCodes.filter((item) => item.code.toUpperCase().startsWith(prefix)),
                      error: null,
                    };
                  },
                };
              },
              insert(records: Record<string, unknown>[]) {
                fixtures.inserted = records;
                return {
                  select: async () => ({
                    data: records.map((record, index) => ({ id: `voucher-${index + 1}`, code: record.code })),
                    error: null,
                  }),
                };
              },
            };
          }
          if (table === 'outlets') {
            return {
              select() {
                return { eq: () => ({ in: async (_column: string, ids: string[]) => ({ data: ids.filter((id) => fixtures.outletIds.includes(id)).map((id) => ({ id })) }) }) };
              },
            };
          }
          throw new Error(`Unexpected table ${table}`);
        },
      },
    },
  })),
}));

const notices = vi.hoisted(() => ({ submitted: vi.fn(async () => undefined) }));
vi.mock('@/lib/vendor-notifications/voucher-review', () => ({ notifyOwnerOfPendingVouchers: notices.submitted }));

const OUTLET_ID = '11111111-1111-4111-8111-111111111111';

import { POST } from '@/app/api/vendors/[vendorId]/vouchers/bulk/route';

function upload(csv: string) {
  return POST(
    new Request('http://localhost/api/vendors/vendor-1/vouchers/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ csv }),
    }),
    { params: Promise.resolve({ vendorId: 'vendor-1' }) },
  );
}

describe('POST /api/vendors/[vendorId]/vouchers/bulk', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-20T00:00:00Z'), toFake: ['Date'] });
    fixtures.isOutletManager = true;
    fixtures.inserted = [];
    fixtures.existingCodes = [];
    fixtures.outletIds = [OUTLET_ID];
    fixtures.assignedOutletIds = [OUTLET_ID];
    notices.submitted.mockClear();
  });

  afterEach(() => vi.useRealTimers());

  it('refuses a day that does not exist and a voucher that already ended, and says which column', async () => {
    const head = 'code,name,voucherType,discountValue,validFrom,validUntil\n';
    const failed = async (row: string) => (await (await upload(head + row)).json()).error.details.failed;
    expect(await failed('DAY20,Day offer,percent,10,2027-02-30,2027-03-31')).toEqual([{ row: 2, issues: [{ field: 'validFrom', key: 'voucher.csv.issues.dateFormat' }] }]);
    expect(await failed('DAY21,Day offer,percent,10,2026-01-01,2026-01-31')).toEqual([{ row: 2, issues: [{ field: 'validUntil', key: 'voucher.csv.issues.datePast' }] }]);
    expect(await failed('DAY22,Day offer,percent,abc,,')).toEqual([{ row: 2, issues: [{ field: 'discountValue', key: 'formErrors.number' }] }]);
    expect(fixtures.inserted).toEqual([]);
  });

  it('reads dates without a time zone as Malaysia time and refuses ambiguous ones', async () => {
    const head = 'code,name,voucherType,discountValue,validFrom,validUntil\n';
    expect((await upload(`${head}DAY10,Day offer,percent,10,2026-12-25,2026-12-31`)).status).toBe(201);
    expect(fixtures.inserted[0]).toMatchObject({ valid_from: '2026-12-24T16:00:00.000Z', valid_until: '2026-12-31T15:59:00.000Z' });
    expect((await upload(`${head}DAY11,Day offer,percent,10,2026-12-25 10:00,2026-12-31T10:00:00.000Z`)).status).toBe(201);
    expect(fixtures.inserted[0]).toMatchObject({ valid_from: '2026-12-25T02:00:00.000Z', valid_until: '2026-12-31T10:00:00.000Z' });
    fixtures.inserted = [];
    expect((await upload(`${head}DAY12,Day offer,percent,10,05/12/2026,2026-12-31`)).status).toBe(400);
    expect(fixtures.inserted).toEqual([]);
  });

  it('tells the owner once about an import by a manager, never about their own', async () => {
    await upload('code,name,voucherType,discountValue\nA100,First,fixed,5\nA200,Second,fixed,5');
    expect(notices.submitted).toHaveBeenCalledOnce();
    fixtures.isOutletManager = false;
    await upload('code,name,voucherType,discountValue\nA300,Third,fixed,5');
    expect(notices.submitted).toHaveBeenCalledOnce();
  });

  it.each(['fixed,-1,1,0', 'percent,101,1,0', 'fixed,0,1,0', 'fixed,5,-1,0', 'fixed,5,1,-1'])(
    'rejects invalid CSV terms %s without inserting a voucher', async (terms) => {
      const result = await upload('code,name,voucherType,discountValue,maxUses,minSpend\nQA10,QA offer,' + terms);
      expect(result.status).toBe(400);
      expect(fixtures.inserted).toEqual([]);
    },
  );

  it.each([
    ['outlet manager', true, 'pending'],
    ['vendor owner', false, 'approved'],
  ])('%s imports redemption mode and applies the correct review stage', async (_role, isOutletManager, vendorReviewStatus) => {
    fixtures.isOutletManager = isOutletManager;
    const response = await upload([
      'code,name,voucherType,discountValue,maxUses,redemptionMode,outletId',
      `STORE10,Store voucher,percent,10,20,in_store,${OUTLET_ID}`,
    ].join('\n'));

    expect(response.status).toBe(201);
    expect(fixtures.inserted).toHaveLength(1);
    expect(fixtures.inserted[0]).toMatchObject({
      code: 'STORE10',
      redemption_mode: 'in_store',
      is_claimable: true,
      is_active: vendorReviewStatus === 'approved',
      review_status: 'approved',
      vendor_review_status: vendorReviewStatus,
    });
  });

  it('rejects an imported limit that the single-create form rejects', async () => {
    const response = await upload([
      'code,name,voucherType,discountValue,maxUses,redemptionMode,outletId',
      `TOOMANY,Too many uses,percent,10,100001,both,${OUTLET_ID}`,
    ].join('\n'));

    expect(response.status).toBe(400);
    expect(fixtures.inserted).toEqual([]);
  });

  it('rejects codes already taken globally by another vendor with a per-row error', async () => {
    fixtures.existingCodes = [{ code: 'GLOBAL10' }];
    const response = await upload([
      'code,name,voucherType,discountValue,maxUses,redemptionMode,outletId',
      `GLOBAL10,Duplicate global code,percent,10,20,online,${OUTLET_ID}`,
    ].join('\n'));

    expect(response.status).toBe(400);
    expect(fixtures.inserted).toEqual([]);
    const payload = await response.json();
    expect(payload.error.details.failed).toEqual([
      { row: 2, issues: [{ field: 'code', key: 'voucher.csv.issues.codeTaken' }] },
    ]);
  });

  it('keeps the chosen outlet of each row for a manager of several outlets, and asks where it is missing', async () => {
    const second = '22222222-2222-4222-8222-222222222222';
    const foreign = '33333333-3333-4333-8333-333333333333';
    fixtures.outletIds = [OUTLET_ID, second, foreign];
    fixtures.assignedOutletIds = [OUTLET_ID, second];
    const response = await upload(`code,name,voucherType,discountValue,outletId\nMULTI1,First offer,percent,10,${OUTLET_ID}\nMULTI2,Second offer,percent,10,${second}\nMULTI3,Third offer,percent,10,\nMULTI4,Fourth offer,percent,10,${foreign}`);
    expect(response.status).toBe(201);
    expect(fixtures.inserted.map((record) => [record.code, record.outlet_id])).toEqual([['MULTI1', OUTLET_ID], ['MULTI2', second]]);
    expect((await response.json()).data.failed).toEqual([
      { row: 4, issues: [{ field: 'outletId', key: 'voucher.csv.issues.outletMissing' }] },
      { row: 5, issues: [{ field: 'outletId', key: 'voucher.csv.issues.outletScope' }] },
    ]);
    expect(notices.submitted).toHaveBeenCalledOnce();
  });
});
