import { createGuestSession, guestAddressRateKey, guestPrivateResponse, isSameOriginMutation, resolveGuestSession } from "@/lib/checkout/guest-session";
import { reserveSlidingWindowRateLimit } from "@/lib/rate-limit/sliding-window";
import { apiFail } from "@/lib/validation/schemas";

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return apiFail("FORBIDDEN", "Use the guest checkout form", 403);
  if (await resolveGuestSession(request)) return guestPrivateResponse({ ready: true });
  if (!await reserveSlidingWindowRateLimit(`session:${guestAddressRateKey(request)}`, 5, 900)) return apiFail("RATE_LIMITED", "Try again later", 429);
  return createGuestSession(request);
}
