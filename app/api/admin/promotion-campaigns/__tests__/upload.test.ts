import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ upload: vi.fn() }));

vi.mock("@/lib/staff-permissions/server", () => ({ requireStaffPermission: vi.fn().mockResolvedValue({ response: null }) }));
vi.mock("@/lib/kyc/magic-bytes", () => ({ validateMagicBytes: vi.fn().mockResolvedValue(true) }));
vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: () => ({
    storage: { from: () => ({ upload: mocks.upload, getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn/${path}` } }) }) },
  }),
}));

import { POST } from "@/app/api/admin/promotion-campaigns/upload/route";

const upload = (purpose?: string) => {
  const form = new FormData();
  form.set("file", new File([new Uint8Array([1, 2, 3])], "Stall Photo.webp", { type: "image/webp" }));
  if (purpose) form.set("purpose", purpose);
  return POST(new Request("http://localhost/api/admin/promotion-campaigns/upload", { method: "POST", body: form }));
};

describe("Admin event image upload", () => {
  beforeEach(() => { mocks.upload.mockReset().mockResolvedValue({ error: null }); });

  it("puts Home card photos under home-cards/", async () => {
    const body = await (await upload("home-card")).json();
    expect(body.data.path).toMatch(/^home-cards\/[0-9a-f-]+-stall-photo\.webp$/);
  });

  it("keeps posters under campaigns/", async () => {
    const body = await (await upload()).json();
    expect(body.data.path).toMatch(/^campaigns\//);
  });
});
