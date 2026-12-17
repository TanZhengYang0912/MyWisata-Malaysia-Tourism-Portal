import { beforeEach, describe, expect, it, vi } from "vitest";

const CAMPAIGN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const UPDATED_AT = "2026-12-17T06:35:00.123456+00:00";

const mocks = vi.hoisted(() => ({
  requireStaffPermission: vi.fn(),
  userRpc: vi.fn(),
  serviceRpc: vi.fn(),
  rows: { data: [] as unknown[], error: null as unknown },
  remove: vi.fn(),
  revalidate: vi.fn(),
}));

vi.mock("@/lib/staff-permissions/server", () => ({ requireStaffPermission: mocks.requireStaffPermission }));
vi.mock("@/lib/cache/revalidate-catalogue", () => ({ revalidatePublicCatalogue: mocks.revalidate }));
vi.mock("@/lib/log", () => ({ log: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: () => ({
    from: () => {
      const builder = { select: () => builder, order: () => Promise.resolve(mocks.rows) };
      return builder;
    },
    rpc: mocks.serviceRpc,
    storage: { from: () => ({ remove: mocks.remove }) },
  }),
}));

import { GET, PUT } from "@/app/api/admin/home-event-cards/route";

const card = (extra: Record<string, unknown> = {}) => ({
  slot: 1, campaignId: CAMPAIGN, titles: { en: " Night Market ", ms: "", "zh-CN": null }, imagePath: "home-cards/new.webp", locationId: null, showStalls: true, ...extra,
});
const put = (body: unknown) => PUT(new Request("http://localhost/api/admin/home-event-cards", {
  method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}));

describe("Admin Home event cards API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rows = { data: [], error: null };
    mocks.remove.mockResolvedValue({ error: null });
    mocks.userRpc.mockResolvedValue({ data: { changed: true, updatedAt: UPDATED_AT, removedImagePaths: ["home-cards/old.webp"] }, error: null });
    mocks.requireStaffPermission.mockResolvedValue({ db: { rpc: mocks.userRpc }, user: { id: "staff" }, response: null });
  });

  it("checks the event permission before reading or writing", async () => {
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: null, response: Response.json({}, { status: 403 }) });
    expect((await GET(new Request("http://localhost/api/admin/home-event-cards"))).status).toBe(403);
    expect((await put({ cards: [], expectedUpdatedAt: null })).status).toBe(403);
    expect(mocks.requireStaffPermission).toHaveBeenCalledWith("admin.promotion_campaign.manage");
    expect(mocks.userRpc).not.toHaveBeenCalled();
  });

  it("lists the slots and only loads candidates when the dialog asks", async () => {
    mocks.rows = { data: [{ slot: 2, campaign_id: CAMPAIGN, title_en: null, title_ms: null, title_zh: null, image_path: null, location_id: null, show_stalls: false, updated_at: UPDATED_AT, campaign: { title: "Fiesta" } }], error: null };
    const plain = await (await GET(new Request("http://localhost/api/admin/home-event-cards"))).json();
    expect(plain.data).toMatchObject({ updatedAt: UPDATED_AT, cards: [{ slot: 2, campaignId: CAMPAIGN, campaignTitle: "Fiesta", showStalls: false }] });
    expect(plain.data.candidates).toBeUndefined();
    expect(mocks.serviceRpc).not.toHaveBeenCalled();

    const future = new Date(Date.now() + 86_400_000).toISOString();
    mocks.serviceRpc.mockResolvedValue({ data: [{ id: CAMPAIGN, title: "Fiesta", posterUrl: null, startsAt: "2026-01-01T00:00:00Z", endsAt: future, locations: [{ id: "loc", name: "KL", startsOn: "2026-01-01", endsOn: "2099-01-01", opensAt: "10:00", closesAt: "22:00" }], vendors: [{}] }], error: null });
    const full = await (await GET(new Request("http://localhost/api/admin/home-event-cards?candidates=1"))).json();
    expect(full.data.candidates).toEqual([{ id: CAMPAIGN, title: "Fiesta", posterUrl: null, locations: [{ id: "loc", name: "KL", startsOn: "2026-01-01", endsOn: "2099-01-01" }] }]);
  });

  it("rejects more than four cards, repeated slots or events, and photos outside home-cards/", async () => {
    for (const cards of [
      [1, 2, 3, 4, 1].map((slot, index) => card({ slot, campaignId: `${index}1111111-1111-4111-8111-111111111111`, imagePath: null })),
      [card(), card({ campaignId: OTHER })],
      [card(), card({ slot: 2 })],
      [card({ imagePath: "campaigns/poster.webp" })],
    ]) {
      expect((await put({ cards, expectedUpdatedAt: null })).status).toBe(422);
    }
    expect(mocks.userRpc).not.toHaveBeenCalled();
  });

  it("maps a stale save to 409", async () => {
    mocks.userRpc.mockResolvedValue({ data: null, error: { message: "stale", code: "40001" } });
    expect((await put({ cards: [card()], expectedUpdatedAt: UPDATED_AT })).status).toBe(409);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });

  it("saves normalised cards, deletes only unused photos and refreshes Home", async () => {
    const response = await put({ cards: [card()], expectedUpdatedAt: UPDATED_AT, discardedImagePaths: ["home-cards/draft.webp", "home-cards/new.webp"] });
    expect(response.status).toBe(200);
    expect(mocks.userRpc).toHaveBeenCalledWith("save_home_event_cards", {
      p_cards: [{ slot: 1, campaign_id: CAMPAIGN, title_en: "Night Market", title_ms: null, title_zh: null, image_path: "home-cards/new.webp", location_id: null, show_stalls: true }],
      p_expected_updated_at: UPDATED_AT,
    });
    expect(mocks.remove).toHaveBeenCalledWith(["home-cards/old.webp", "home-cards/draft.webp"]);
    expect(mocks.revalidate).toHaveBeenCalledWith({ promotions: true });
  });

  it("writes nothing downstream when the set is unchanged", async () => {
    mocks.userRpc.mockResolvedValue({ data: { changed: false, updatedAt: UPDATED_AT, removedImagePaths: [] }, error: null });
    const body = await (await put({ cards: [card()], expectedUpdatedAt: UPDATED_AT, discardedImagePaths: ["home-cards/draft.webp"] })).json();
    expect(body.data).toEqual({ changed: false, updatedAt: UPDATED_AT });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
