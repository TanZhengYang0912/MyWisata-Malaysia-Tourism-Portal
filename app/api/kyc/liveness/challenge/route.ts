import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { reserveGuestRateLimit } from '@/lib/checkout/guest-session';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import {
  generateKycLivenessChallengeSteps,
  KYC_LIVENESS_CHALLENGE_TTL_SECONDS,
  KYC_LIVENESS_MAX_DURATION_MS,
  KYC_LIVENESS_MIN_DURATION_MS,
  KYC_LIVENESS_RECORDING_DURATION_MS,
  kycLivenessMaxBytes,
} from '@/lib/kyc/liveness';

const bodySchema = z.object({
  forceNew: z.boolean().optional().default(false),
}).strict();

function withPrivateHeaders(response: Response) {
  response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

export async function POST(request: Request) {
  const authenticated = await createClient();
  const { data: { user } } = await authenticated.auth.getUser();
  if (!user) return withPrivateHeaders(apiFail('UNAUTHORIZED', 'Sign in required', 401));

  let forceNew = false;
  const contentLength = request.headers.get('content-length');
  if (contentLength && contentLength !== '0') {
    const parsed = await parseBody(request, bodySchema, { maxBytes: 1024 });
    if (!parsed.ok) return withPrivateHeaders(parsed.response);
    forceNew = parsed.data.forceNew;
  }

  if (!await reserveGuestRateLimit(`kyc-liveness-challenge:${user.id}`, 10, 600)) {
    return withPrivateHeaders(apiFail('RATE_LIMITED', 'Too many verification attempts; please try again shortly', 429));
  }

  const service = createServiceClient();
  const { data: activeCases, error: activeError } = await service
    .from('kyc_submissions')
    .select('id')
    .eq('user_id', user.id)
    .in('status', ['draft', 'pending'])
    .limit(1);
  if (activeError || !Array.isArray(activeCases)) {
    return withPrivateHeaders(apiFail('KYC_UNAVAILABLE', 'Live verification is temporarily unavailable', 503));
  }
  if (activeCases.length > 0) {
    return withPrivateHeaders(apiFail('ACTIVE_SUBMISSION_EXISTS', 'You already have an active KYC submission', 409));
  }

  const promptSteps = generateKycLivenessChallengeSteps();
  const { data, error } = await service.rpc('issue_kyc_liveness_challenge', {
    p_user_id: user.id,
    p_prompt_steps: promptSteps,
    p_ttl_seconds: KYC_LIVENESS_CHALLENGE_TTL_SECONDS,
    p_force_new: forceNew,
  });
  if (error || !data || typeof data !== 'object') {
    const message = error?.message ?? '';
    if (message.includes('user_not_active')) {
      return withPrivateHeaders(apiFail('FORBIDDEN', 'Account is not eligible for KYC verification', 403));
    }
    return withPrivateHeaders(apiFail('LIVENESS_CHALLENGE_UNAVAILABLE', 'Unable to start live verification challenge', 503));
  }

  const challenge = data as {
    challengeId: string;
    challengeVersion: string;
    promptSteps: unknown;
    expiresAt: string;
    reused?: boolean;
  };
  return withPrivateHeaders(apiOk({
    challengeId: challenge.challengeId,
    challengeVersion: challenge.challengeVersion,
    promptSteps: challenge.promptSteps,
    expiresAt: challenge.expiresAt,
    reused: challenge.reused === true,
    limits: {
      maxBytes: kycLivenessMaxBytes(),
      minDurationMs: KYC_LIVENESS_MIN_DURATION_MS,
      maxDurationMs: KYC_LIVENESS_MAX_DURATION_MS,
      recommendedDurationMs: KYC_LIVENESS_RECORDING_DURATION_MS,
    },
  }));
}
