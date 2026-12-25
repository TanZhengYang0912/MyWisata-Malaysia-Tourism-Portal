import { createGuestSession, guestAddressRateKey, guestPrivateResponse, isSameOriginMutation, resolveGuestSession } from "@/lib/checkout/guest-session";
import { reserveSlidingWindowRateLimit } from "@/lib/rate-limit/sliding-window";
import { apiFail } from "@/lib/validation/schemas";

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return apiFail("FORBIDDEN", "Use the guest checkout form", 403);
  if (await resolveGuestSession(request)) return guestPrivateResponse({ ready: true });
  // Without a trusted proxy every visitor shares one key, so the per-address limit would let
  // five visitors lock out the whole site; the shared counter is then a cap on total new sessions.
  const address = guestAddressRateKey(request);
  if (!await reserveSlidingWindowRateLimit(`session:${address}`, address.endsWith(":unavailable") ? 300 : 5, 900)) return apiFail("RATE_LIMITED", "Try again later", 429);
  return createGuestSession(request);
}
