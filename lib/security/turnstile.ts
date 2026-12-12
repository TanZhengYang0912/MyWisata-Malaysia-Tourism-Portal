import "server-only";

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type TurnstileResult =
  | { ok: true }
  | { ok: false; code: "BOT_CHALLENGE_REQUIRED" | "BOT_CHALLENGE_FAILED"; status: 403; message: string };

/**
 * Pluggable Cloudflare Turnstile human verification for flash-sale / voucher endpoints.
 * Explicitly gated by TURNSTILE_ENFORCE_TRANSACTIONS=true + TURNSTILE_SECRET_KEY so enabling
 * Turnstile on auth/signup never breaks checkout/vouchers before frontend widgets are wired.
 */
export async function verifyTurnstileChallenge(request: Request, token?: string | null): Promise<TurnstileResult> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  const enforced = process.env.TURNSTILE_ENFORCE_TRANSACTIONS?.trim().toLowerCase() === "true";
  if (!secret || !enforced) return { ok: true };

  const submittedToken = (token ?? request.headers.get("x-turnstile-token") ?? "").trim();
  if (!submittedToken || submittedToken.length > 2048) {
    return {
      ok: false,
      code: "BOT_CHALLENGE_REQUIRED",
      status: 403,
      message: "Please complete the human verification challenge before continuing.",
    };
  }

  try {
    const body = new URLSearchParams({
      secret,
      response: submittedToken,
    });
    const remoteIp = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim()
      ?? request.headers.get("cf-connecting-ip")?.trim();
    if (remoteIp) body.set("remoteip", remoteIp);

    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) {
      return {
        ok: false,
        code: "BOT_CHALLENGE_FAILED",
        status: 403,
        message: "Human verification failed. Please refresh and try again.",
      };
    }
    const result = (await response.json()) as { success?: boolean; hostname?: string };
    if (result.success !== true) {
      return {
        ok: false,
        code: "BOT_CHALLENGE_FAILED",
        status: 403,
        message: "Human verification failed. Please refresh and try again.",
      };
    }
    if (process.env.NODE_ENV === "production" && process.env.APP_URL) {
      try {
        const expectedHost = new URL(process.env.APP_URL).hostname;
        if (result.hostname && result.hostname !== expectedHost) {
          return {
            ok: false,
            code: "BOT_CHALLENGE_FAILED",
            status: 403,
            message: "Human verification failed. Please refresh and try again.",
          };
        }
      } catch {
        // Ignore malformed APP_URL here; payment URL validation handles it separately.
      }
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      code: "BOT_CHALLENGE_FAILED",
      status: 403,
      message: "Human verification could not be completed. Please try again.",
    };
  }
}
