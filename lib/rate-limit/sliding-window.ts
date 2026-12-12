import "server-only";
import { createHash } from "node:crypto";
import { reserveGuestRateLimit } from "@/lib/checkout/guest-session";

const ATOMIC_INCR_WITH_EXPIRE_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return count
`;

/**
 * Pluggable sliding-window rate limiter.
 * - P2 Edge/Redis mode: automatically uses Upstash Redis REST atomic EVAL when
 *   UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are configured, shielding
 *   Postgres from bot floods with zero TTL-less key leaks across all Redis versions.
 * - Default mode: falls back to the existing PostgreSQL `reserve_guest_rate_limit` RPC.
 */
async function reserveUpstashRateLimit(key: string, maximum: number, windowSeconds: number): Promise<boolean | null> {
  const baseUrl = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/$/, "");
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!baseUrl || !token) return null;

  const keyHash = createHash("sha256").update(key).digest("hex");
  const windowBucket = Math.floor(Date.now() / (windowSeconds * 1000));
  const redisKey = `rl:${keyHash}:${windowBucket}`;

  try {
    const response = await fetch(baseUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(["EVAL", ATOMIC_INCR_WITH_EXPIRE_LUA, 1, redisKey, windowSeconds + 5]),
      signal: AbortSignal.timeout(1_500),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { result?: number };
    const count = Number(payload?.result ?? 0);
    return Number.isFinite(count) && count > 0 ? count <= maximum : null;
  } catch {
    return null;
  }
}

export async function reserveSlidingWindowRateLimit(
  key: string,
  maximum: number,
  windowSeconds: number,
): Promise<boolean> {
  const upstashDecision = await reserveUpstashRateLimit(key, maximum, windowSeconds);
  if (upstashDecision !== null) return upstashDecision;
  return reserveGuestRateLimit(key, maximum, windowSeconds);
}
