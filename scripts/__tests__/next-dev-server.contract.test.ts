import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Next.js development server", () => {
  it("uses the stable Webpack runner for development and production builds", () => {
    const packageJson = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8")) as {
      scripts?: { dev?: string; "dev:server"?: string; build?: string };
    };
    const devWrapper = readFileSync(resolve(process.cwd(), "scripts/dev-supabase.mjs"), "utf8");

    expect(packageJson.scripts?.dev).toBe("node scripts/dev-supabase.mjs online");
    expect(packageJson.scripts?.["dev:server"]).toBe("next dev --webpack");
    expect(devWrapper).toContain("'dev:server'");
    expect(packageJson.scripts?.build).toBe("next build --webpack");
  });

  it("does not declare a Turbopack configuration", () => {
    const nextConfig = readFileSync(resolve(process.cwd(), "next.config.ts"), "utf8");

    expect(nextConfig).not.toMatch(/\bturbopack\s*:/);
  });
});
