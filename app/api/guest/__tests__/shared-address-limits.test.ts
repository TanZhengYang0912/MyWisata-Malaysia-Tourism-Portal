import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sliding: vi.fn(), fixed: vi.fn() }));
vi.mock("@/lib/rate-limit/sliding-window", () => ({ reserveSlidingWindowRateLimit: mocks.sliding }));
vi.mock("@/lib/checkout/guest-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/checkout/guest-session")>()),
  isSameOriginMutation: () => true,
  resolveGuestSession: async () => null,
  reserveGuestRateLimit: mocks.fixed,
}));

import { POST as openSession } from "@/app/api/guest/session/route";
import { POST as openOrder } from "@/app/api/guest/orders/access/route";
import { POST as recover } from "@/app/api/guest/orders/recover/route";

const request = (headers: Record<string, string> = {}, body = "{}") =>
  new Request("https://mylawatan.test/api/guest", { method: "POST", headers, body });

beforeEach(() => {
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("GUEST_TRUSTED_PROXY", "");
  mocks.sliding.mockReset().mockResolvedValue(false);
  mocks.fixed.mockReset().mockResolvedValue(false);
});
afterEach(() => vi.unstubAllEnvs());

describe("guest limits when the visitor address cannot be trusted", () => {
  // Every visitor then shares one counter, so a per-visitor limit would lock out the whole site.
  it("allows many new guest sessions across the site", async () => {
    await openSession(request());
    expect(mocks.sliding).toHaveBeenCalledWith("session:guest-address:unavailable", 300, 900);
  });

  it("allows many guests to open their order link and to ask for a new one", async () => {
    await openOrder(request());
    expect(mocks.fixed).toHaveBeenCalledWith("access:guest-address:unavailable", 300, 900);
    await recover(request({}, JSON.stringify({ email: "guest@example.com" })));
    expect(mocks.fixed).toHaveBeenCalledWith("recovery:guest-address:unavailable", 100, 3600);
  });

  it("keeps the small per-address limits when the address is trusted", async () => {
    vi.stubEnv("GUEST_TRUSTED_PROXY", "hostinger-cdn");
    await openSession(request({ "x-forwarded-for": "203.0.113.7" }));
    expect(mocks.sliding).toHaveBeenCalledWith("session:guest-address:203.0.113.7", 5, 900);
    await openOrder(request({ "x-forwarded-for": "203.0.113.7" }));
    expect(mocks.fixed).toHaveBeenCalledWith("access:guest-address:203.0.113.7", 30, 900);
  });
});
