import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "11111111-1111-4111-8111-111111111111";
const CAMPAIGN = "22222222-2222-4222-8222-222222222222";
const LOCATION = "33333333-3333-4333-8333-333333333333";

type Call = { op: string; table: string; payload?: unknown; filters: Array<[string, unknown]> };
const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  calls: [] as Call[],
  rows: [] as Array<{ location_id: string | null }>,
  insertError: null as { code: string } | null,
  campaign: null as { status: string; ends_at: string } | null,
  location: null as { status: string; starts_on: string } | null,
}));

function chain(table: string, result: () => unknown, single: () => unknown) {
  const call: Call = { op: "select", table, filters: [] };
  state.calls.push(call);
  const self = {
    select: () => self,
    insert: (payload: unknown) => { call.op = "insert"; call.payload = payload; return self; },
    delete: () => { call.op = "delete"; return self; },
    eq: (column: string, value: unknown) => { call.filters.push([column, value]); return self; },
    is: (column: string, value: unknown) => { call.filters.push([`${column} is`, value]); return self; },
    maybeSingle: async () => ({ data: single(), error: null }),
    then: (resolve: (value: unknown) => void) => resolve(result()),
  };
  return self;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user } }),
      getClaims: async () => ({ data: { claims: state.user ? { sub: state.user.id } : null }, error: null }),
    },
    from: (table: string) => chain(table, () => (state.calls.at(-1)?.op === "insert" ? { error: state.insertError } : { data: state.rows, error: null }), () => null),
  }),
}));
vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: () => ({
    from: (table: string) => chain(table, () => ({ data: null, error: null }), () => (table === "promotion_campaigns" ? state.campaign : state.location)),
  }),
}));
vi.mock("@/lib/datetime/date-input", () => ({ getMalaysiaDateInputValue: () => "2026-12-12" }));

const route = await import("../route");
const request = (method: string, body?: unknown, query = "") => new Request(`http://localhost/api/customer/promotion-campaigns/reminders${query}`, {
  method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
});
const userTableCalls = () => state.calls.filter((call) => call.table === "promotion_campaign_reminders");

describe("event reminders API", () => {
  beforeEach(() => {
    state.user = { id: USER };
    state.calls = [];
    state.rows = [];
    state.insertError = null;
    state.campaign = { status: "approved", ends_at: "2099-01-01T00:00:00Z" };
    state.location = { status: "active", starts_on: "2026-12-20" };
  });

  it("requires sign-in for every method", async () => {
    state.user = null;
    expect((await route.GET(request("GET", undefined, `?campaignId=${CAMPAIGN}`))).status).toBe(401);
    expect((await route.POST(request("POST", { campaignId: CAMPAIGN }))).status).toBe(401);
    expect((await route.DELETE(request("DELETE", { campaignId: CAMPAIGN }))).status).toBe(401);
    expect(userTableCalls()).toHaveLength(0);
  });

  it("lists only the caller's reminders and splits whole-event from single-location ones", async () => {
    state.rows = [{ location_id: null }, { location_id: LOCATION }];
    const response = await route.GET(request("GET", undefined, `?campaignId=${CAMPAIGN}`));
    expect(await response.json()).toMatchObject({ data: { all: true, locationIds: [LOCATION] } });
    expect(userTableCalls()[0].filters).toContainEqual(["user_id", USER]);
  });

  it("saves a whole-event reminder for the signed-in user only", async () => {
    const response = await route.POST(request("POST", { campaignId: CAMPAIGN, user_id: "someone-else" }));
    expect(response.status).toBe(422);
    const ok = await route.POST(request("POST", { campaignId: CAMPAIGN }));
    expect(ok.status).toBe(201);
    expect(userTableCalls().at(-1)?.payload).toEqual({ user_id: USER, campaign_id: CAMPAIGN, location_id: null });
  });

  it("treats a repeated tap as already saved", async () => {
    state.insertError = { code: "23505" };
    expect((await route.POST(request("POST", { campaignId: CAMPAIGN, locationId: LOCATION }))).status).toBe(201);
  });

  it("refuses unpublished events and locations that already started", async () => {
    state.campaign = { status: "draft", ends_at: "2099-01-01T00:00:00Z" };
    expect((await route.POST(request("POST", { campaignId: CAMPAIGN }))).status).toBe(404);
    state.campaign = { status: "approved", ends_at: "2099-01-01T00:00:00Z" };
    state.location = { status: "active", starts_on: "2026-12-12" };
    expect((await route.POST(request("POST", { campaignId: CAMPAIGN, locationId: LOCATION }))).status).toBe(409);
    expect(userTableCalls().filter((call) => call.op === "insert")).toHaveLength(0);
  });

  it("deletes only the caller's own reminder", async () => {
    await route.DELETE(request("DELETE", { campaignId: CAMPAIGN, locationId: LOCATION }));
    expect(userTableCalls().at(-1)).toMatchObject({ op: "delete", filters: [["user_id", USER], ["campaign_id", CAMPAIGN], ["location_id", LOCATION]] });
    await route.DELETE(request("DELETE", { campaignId: CAMPAIGN }));
    expect(userTableCalls().at(-1)?.filters).toContainEqual(["location_id is", null]);
  });
});
