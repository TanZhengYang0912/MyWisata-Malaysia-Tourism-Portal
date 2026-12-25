import { afterEach, describe, expect, it, vi } from "vitest";
import type { NextConfig } from "next";
import * as nextConfigModule from "../../../next.config";

const nextConfig = (nextConfigModule as unknown as { default: NextConfig }).default;
type HeaderRule = Awaited<ReturnType<NonNullable<NextConfig["headers"]>>>[number];
type ConfigHeader = HeaderRule["headers"][number];
type RedirectRule = Awaited<ReturnType<NonNullable<NextConfig["redirects"]>>>[number];

afterEach(() => vi.unstubAllEnvs());

async function headerMap() {
  const rules = await nextConfig.headers!();
  const all = rules.find((rule: HeaderRule) => rule.source === "/(.*)");
  return new Map((all?.headers ?? []).map((header: ConfigHeader) => [header.key, header.value]));
}

describe("security headers", () => {
  it("sends the baseline security headers on every route", async () => {
    const headers = await headerMap();
    expect(headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(headers.get("Strict-Transport-Security")).toContain("max-age=63072000");
    expect(headers.get("Permissions-Policy")).toContain("microphone=()");
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("blocks framing by other sites, plugins, base hijacking and unknown script origins", async () => {
    const csp = (await headerMap()).get("Content-Security-Policy") ?? "";
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toMatch(/script-src 'self' 'unsafe-inline'[^;]*https:\/\/maps\.googleapis\.com/);
    expect(csp).not.toMatch(/script-src[^;]*\s(\*|https:)(\s|;|$)/);
    expect(csp).toContain("worker-src 'self' blob:");
    // Without this the recorded identity video stays black for the customer and the reviewer.
    expect(csp).toContain("media-src 'self' blob:");
    expect(csp).toMatch(/script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
    expect(csp).toContain("frame-src 'self' https://challenges.cloudflare.com");
  });
});

describe("single indexed host", () => {
  it("redirects www to the public site permanently and names each page's canonical URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://mylawatan.my");
    expect((await nextConfig.redirects!()).filter((rule: RedirectRule) => rule.has)).toEqual([{
      source: "/:path*",
      has: [{ type: "host", value: "www\\.mylawatan\\.my" }],
      destination: "https://mylawatan.my/:path*",
      permanent: true,
    }]);
    const canonical = (await nextConfig.headers!()).filter((rule: HeaderRule) => rule.headers.some((header: ConfigHeader) => header.key === "Link"));
    expect(canonical).toEqual([
      { source: "/", headers: [{ key: "Link", value: '<https://mylawatan.my/>; rel="canonical"' }] },
      { source: "/:path+", headers: [{ key: "Link", value: '<https://mylawatan.my/:path+>; rel="canonical"' }] },
    ]);
  });

  it.each(["http://localhost:3000", "", "not a url"])("adds neither on localhost or without a site URL (%j)", async (siteUrl) => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", siteUrl);
    expect((await nextConfig.redirects!()).filter((rule: RedirectRule) => rule.has)).toEqual([]);
    expect((await nextConfig.headers!()).some((rule: HeaderRule) => rule.headers.some((header: ConfigHeader) => header.key === "Link"))).toBe(false);
  });
});
