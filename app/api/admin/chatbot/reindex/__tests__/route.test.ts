import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), requireStaffPermission: vi.fn() }));

vi.mock("@/lib/supabase/service", () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock("@/lib/staff-permissions/server", () => ({ requireStaffPermission: mocks.requireStaffPermission }));
vi.mock("@/lib/chatbot/embed", () => ({ embedText: vi.fn() }));

import { POST } from "../route";

describe("POST /api/admin/chatbot/reindex public error boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("LLM_API_KEY", "test-key");
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: { id: "admin-1" }, response: null });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("does not disclose provider configuration names", async () => {
    vi.stubEnv("LLM_API_KEY", "");
    const response = await POST();
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(JSON.stringify(body)).not.toContain("LLM_API_KEY");
  });

  it("does not return database driver diagnostics", async () => {
    const query = { select: vi.fn(), eq: vi.fn() };
    query.select.mockReturnValue(query);
    query.eq.mockResolvedValue({ data: null, error: { message: "ECONNREFUSED 127.0.0.1:5432" } });
    mocks.createServiceClient.mockReturnValue({ from: vi.fn(() => query) });

    const response = await POST();
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
    expect(JSON.stringify(body)).not.toContain("127.0.0.1");
  });
});
