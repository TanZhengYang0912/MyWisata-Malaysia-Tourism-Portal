import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorizeVendor: vi.fn(),
  recordAudit: vi.fn(async () => null),
  update: vi.fn(),
  filters: [] as Array<[string, unknown]>,
  result: { data: null as { id: string; outlet_id: string } | null, error: null as { message: string } | null },
}));
vi.mock("@/lib/vendor-authorization", () => ({ authorizeVendor: mocks.authorizeVendor }));
vi.mock("@/lib/audit", () => ({ recordAudit: mocks.recordAudit }));

import { DELETE } from "../route";

const invitationId = "cb580f34-1cbd-4455-80b0-4b745207668b";
const revoke = (id = invitationId) => DELETE(new Request("http://localhost", { method: "DELETE" }), { params: Promise.resolve({ vendorId: "v1", invitationId: id }) });
const chain = { eq: (column: string, value: unknown) => { mocks.filters.push([column, value]); return chain; }, select: () => chain, maybeSingle: async () => mocks.result };

describe("cancel a pending outlet manager invitation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.filters.length = 0;
    mocks.result = { data: { id: invitationId, outlet_id: "o1" }, error: null };
    mocks.update.mockReturnValue(chain);
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: "owner", serviceDb: { from: () => ({ update: mocks.update }) } } });
  });

  it("revokes only a pending invitation of this vendor and records it", async () => {
    expect((await revoke()).status).toBe(200);
    expect(mocks.authorizeVendor).toHaveBeenCalledWith("v1", ["vendor_owner"], expect.anything());
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith({ status: "revoked" });
    expect(mocks.filters).toEqual([["id", invitationId], ["vendor_id", "v1"], ["status", "pending"]]);
    expect(mocks.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ entityId: invitationId }));
  });

  it("answers 409 when it was accepted, replaced or belongs to another vendor", async () => {
    mocks.result = { data: null, error: null };
    expect((await revoke()).status).toBe(409);
    expect(mocks.recordAudit).not.toHaveBeenCalled();
  });

  it("writes nothing for a caller who is not the owner or for a bad id", async () => {
    expect((await revoke("bad")).status).toBe(404);
    mocks.authorizeVendor.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await revoke()).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
