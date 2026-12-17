import 'server-only';
import { checkoutEmailLocale } from '@/lib/email/locale';
import type { AppLocale } from '@/lib/i18n/locale';
import { checkoutContactSchema } from './contact';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { CUSTOMER_CAPABILITY } from '@/lib/auth/customer-capabilities';
import { customerCapabilityFailure, resolveServerCustomerCapability } from '@/lib/auth/customer-capabilities.server';
import {
  guestAddressRateKey,
  guestPrivateResponse,
  hashGuestCredential,
  isSameOriginMutation,
  privateCheckoutJson,
  readGuestCookie,
  resolveGuestSession,
} from './guest-session';
import { reserveSlidingWindowRateLimit } from '@/lib/rate-limit/sliding-window';
import { closeToyyibPayBillForRelease, isProviderCreatingActive, stampProviderSessionExpired } from '@/lib/payments/hold-protection';

export type CheckoutSubject = { kind: 'account'; userId: string } | { kind: 'guest'; guestSubjectId: string };
export type CheckoutContact = { email: string; name: string | null; phone: string | null; locale?: AppLocale };
export type CheckoutBuyer = { subject: CheckoutSubject; contact: CheckoutContact };

const MAX_ACTIVE_GUEST_HOLDS_PER_IP = 2;

async function releaseOrphanedGuestHoldsOnAccountCheckout(request: Request): Promise<void> {
  if (!readGuestCookie(request)) return;
  try {
    const guest = await resolveGuestSession(request);
    if (!guest) return;
    const service = createServiceClient();
    const { data: activeGuestSessions } = await service
      .from('checkout_sessions')
      .select('id,order_id,payment_method,expires_at')
      .eq('guest_subject_id', guest.guestSubjectId)
      .is('user_id', null)
      .in('status', ['pending_payment', 'requires_action'])
      .gt('expires_at', new Date().toISOString())
      .limit(5);
    if (!Array.isArray(activeGuestSessions) || activeGuestSessions.length === 0) return;
    for (const row of activeGuestSessions) {
      if (typeof row?.id !== 'string') continue;
      let closedPaymentRowId: string | null = null;
      if (
        ['stripe_card', 'wallet_split', 'bank_transfer'].includes(String(row.payment_method ?? ''))
        && typeof row.order_id === 'string'
      ) {
        const { data: payment } = await service
          .from('payments')
          .select('id,provider,provider_payment_id,provider_create_status,provider_create_attempted_at,amount')
          .eq('order_id', row.order_id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (isProviderCreatingActive(payment)) {
          continue;
        }
        if (payment?.provider === 'toyyibpay' && typeof payment.provider_payment_id === 'string' && payment.provider_payment_id) {
          const closeResult = await closeToyyibPayBillForRelease(
            payment.provider_payment_id,
            row.id,
            Math.round(Number(payment.amount) * 100),
            typeof row.expires_at === 'string' ? row.expires_at : null,
          );
          if (closeResult.kind !== 'closed') {
            continue;
          }
          closedPaymentRowId = closeResult.providerClosed && typeof payment.id === 'string'
            ? payment.id
            : null;
        } else if (payment?.provider === 'stripe' && process.env.STRIPE_SECRET_KEY) {
          if (typeof payment.provider_payment_id === 'string' && payment.provider_payment_id) {
            try {
              const { stripe } = await import('@/lib/stripe');
              const stripeSession = await stripe.checkout.sessions.retrieve(payment.provider_payment_id);
              if (stripeSession.payment_status === 'paid' || stripeSession.status === 'complete') {
                continue;
              }
              if (stripeSession.status === 'open') {
                await stripe.checkout.sessions.expire(payment.provider_payment_id);
                closedPaymentRowId = typeof payment.id === 'string' ? payment.id : null;
              } else if (stripeSession.status === 'expired') {
                closedPaymentRowId = typeof payment.id === 'string' ? payment.id : null;
              }
            } catch {
              // If Stripe status cannot be verified safely, leave this guest hold to cron expiry.
              continue;
            }
          }
        }
      }
      const { data: cancelData, error: cancelError } = await service.rpc('guest_cancel_checkout', {
        p_checkout_session_id: row.id,
        p_guest_subject_id: guest.guestSubjectId,
        p_outcome: 'cancelled',
      });
      if (!cancelError && (cancelData as { status?: string } | null)?.status !== 'paid') {
        await stampProviderSessionExpired(service, closedPaymentRowId);
      }
    }
  } catch {
    // Best-effort cleanup: never block a valid authenticated checkout if guest cleanup fails.
  }
}

export async function enforceAuthenticatedCheckoutRateLimit(
  request: Request,
  userId: string,
): Promise<ReturnType<typeof privateCheckoutJson> | null> {
  const userAllowed = await reserveSlidingWindowRateLimit(`checkout-user:${userId}`, 25, 900);
  if (!userAllowed) {
    return privateCheckoutJson(
      { data: null, error: { code: 'RATE_LIMITED', message: 'Too many checkout attempts. Please wait a moment and try again.' } },
      { status: 429 },
    );
  }
  const addressKey = guestAddressRateKey(request);
  if (addressKey !== 'guest-address:unavailable') {
    const ipAllowed = await reserveSlidingWindowRateLimit(`checkout-acct-ip:${addressKey}`, 40, 900);
    if (!ipAllowed) {
      return privateCheckoutJson(
        { data: null, error: { code: 'RATE_LIMITED', message: 'Too many checkout attempts from this network. Please wait a moment.' } },
        { status: 429 },
      );
    }
  }
  return null;
}

export async function resolveCheckoutSubject(request: Request) {
  const db = await createClient();
  const { data: { user }, error } = await db.auth.getUser();
  if (user) {
    const failure = customerCapabilityFailure(CUSTOMER_CAPABILITY.CHECKOUT,
      await resolveServerCustomerCapability(user.id, CUSTOMER_CAPABILITY.CHECKOUT), 'Email verification is required before checkout');
    if (failure) return { ok: false as const, response: failure };
    await releaseOrphanedGuestHoldsOnAccountCheckout(request);
    return { ok: true as const, db, subject: { kind: 'account' as const, userId: user.id }, user };
  }
  // Invalid presented account credentials must never become guest authority.
  if (error && error.name !== 'AuthSessionMissingError') return { ok: false as const, response: guestPrivateResponse(null, 401) };
  if (!isSameOriginMutation(request)) return { ok: false as const, response: guestPrivateResponse(null, 403) };
  const guest = await resolveGuestSession(request);
  if (!guest) return { ok: false as const, response: guestPrivateResponse(null, 401) };
  if (!await reserveSlidingWindowRateLimit(`checkout:${guest.guestSubjectId}`, 20, 900)) {
    return { ok: false as const, response: guestPrivateResponse(null, 429) };
  }

  const service = createServiceClient();
  const addressKey = guestAddressRateKey(request);
  if (addressKey !== 'guest-address:unavailable') {
    if (!await reserveSlidingWindowRateLimit(`checkout-guest-ip:${addressKey}`, 12, 900)) {
      return { ok: false as const, response: guestPrivateResponse(null, 429) };
    }
    const { data: activeByIp, error: activeByIpError } = await service.rpc('count_active_guest_checkouts_by_ip', {
      p_ip_hash: hashGuestCredential(addressKey),
      p_exclude_guest_subject_id: guest.guestSubjectId,
    });
    if (!activeByIpError && Number(activeByIp ?? 0) >= MAX_ACTIVE_GUEST_HOLDS_PER_IP) {
      return {
        ok: false as const,
        response: privateCheckoutJson(
          {
            data: null,
            error: {
              code: 'IP_HOLD_LIMIT_REACHED',
              message: 'Too many active unpaid reservations from this network. Complete or cancel an existing order first.',
            },
          },
          { status: 429 },
        ),
      };
    }
  }

  return { ok: true as const, db: service, subject: { kind: 'guest' as const, guestSubjectId: guest.guestSubjectId }, user: null, emailLocale: checkoutEmailLocale(request) };
}
export async function resolveCheckoutContact(context: Awaited<ReturnType<typeof resolveCheckoutSubject>>, input: unknown): Promise<CheckoutContact | null> {
  if (!context.ok) return null;
  if (context.subject.kind === 'guest') {
    const parsed = checkoutContactSchema.safeParse(input);
    return parsed.success ? { email: parsed.data.email, name: parsed.data.name ?? null, phone: parsed.data.phone ?? null, locale: 'emailLocale' in context ? context.emailLocale : 'en' } : null;
  }
  // A signed-in buyer may book under another name or email; it is stored on this order only, never on the profile.
  const user = context.user;
  const submitted = (input ?? {}) as { email?: string; name?: string | null; phone?: string | null };
  const parsed = checkoutContactSchema.safeParse({ email: submitted.email ?? user?.email, name: submitted.name ?? (typeof user?.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : null), phone: submitted.phone ?? (user?.phone || null) });
  return parsed.success ? { email: parsed.data.email, name: parsed.data.name ?? null, phone: parsed.data.phone ?? null } : null;
}
