import { createClient } from '@/lib/supabase/server';
import { isProfileStillIncomplete } from '@/lib/profile/completion';
import { createServiceClient } from '@/lib/supabase/service';
import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { bioSchema } from '@/lib/validation/profile-schemas';
import { moderateBio } from '@/lib/moderation';
import { reserveAiQuota } from '@/lib/rate-limit/ai';

const VIOLATION_PERMANENT_LIMIT = 5;
const BIO_RATE_LIMIT_PER_WINDOW = 10;

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const parsed = await parseBody(request, bioSchema);
  if (!parsed.ok) return parsed.response;
  const { bio } = parsed.data;

  // Fetch current moderation state
  const { data: profile, error: profileErr } = await supabase
    .from('users')
    .select('bio,bio_violation_count,bio_cooldown_until,tier,bio_moderated_at,profile_completed_at')
    .eq('id', user.id)
    .single();

  if (profileErr || !profile) return apiFail('NOT_FOUND', 'Profile not found', 404);

  // A validated no-op that was already moderated must not call moderation or update timestamps,
  // but still retries promotion if profile completion has not been promoted yet.
  if (profile.bio === bio && profile.bio_moderated_at != null) {
    if (profile.profile_completed_at == null) {
      const { error: promoteError } = await supabase.rpc('promote_to_profile_complete', { p_user_id: user.id });
      if (promoteError && !isProfileStillIncomplete(promoteError)) {
        console.error('[profile/bio] profile completion promotion failed on retry', promoteError);
        return apiFail(
          'PROFILE_PROMOTION_FAILED',
          'Your bio was saved, but updating your verification status failed. Please try saving again shortly.',
          503,
        );
      }
      const { data: updated } = await supabase.from('users').select('tier').eq('id', user.id).single();
      return apiOk({ updated: true, changed: false, tier: updated?.tier ?? profile.tier ?? null });
    }
    return apiOk({ updated: true, changed: false, tier: profile.tier ?? null });
  }

  const violations = profile.bio_violation_count ?? 0;
  const cooldownUntil = profile.bio_cooldown_until ? new Date(profile.bio_cooldown_until) : null;

  // Permanent flag check
  if (violations >= VIOLATION_PERMANENT_LIMIT) {
    return apiFail(
      'PERMANENTLY_FLAGGED',
      'Your account requires admin review before updating your bio. Contact support.',
      403,
    );
  }

  // Cooldown check
  if (cooldownUntil && cooldownUntil > new Date()) {
    const resetsAt = cooldownUntil.toISOString();
    return apiFail('BIO_COOLDOWN', `Bio submissions are locked until ${resetsAt}`, 429, { resetsAt });
  }

  const quotaAllowed = await reserveAiQuota(request, 'profile-bio', user.id, BIO_RATE_LIMIT_PER_WINDOW);
  if (!quotaAllowed) {
    return apiFail('BIO_RATE_LIMITED', 'Too many bio review attempts — try again shortly', 429);
  }

  // Moderation (fail-closed: unavailable = block)
  const modResult = await moderateBio(bio);
  if ('error' in modResult && modResult.error === 'sensitive_data_detected') {
    return apiFail('PERSONAL_DATA_REMOVE', 'Your bio was not sent for AI review because it may contain identity, bank, phone, email, or private address details. Remove those details and submit it again; review is required to save a bio.', 422);
  }
  if ('error' in modResult) {
    return apiFail('MODERATION_UNAVAILABLE', 'Bio review service is temporarily unavailable — try again shortly', 503);
  }

  const service = createServiceClient();

  if (modResult.flagged) {
    const { data: violationResult, error: violationError } = await service.rpc('record_profile_bio_violation', {
      p_user_id: user.id,
    });
    if (violationError || !violationResult) {
      console.error('[profile/bio] violation record failed', violationError);
      return apiFail(
        'VIOLATION_RECORD_FAILED',
        'Bio review is temporarily unavailable — please retry shortly',
        503,
      );
    }
    const recorded = violationResult as { violation_count?: number; bio_cooldown_until?: string | null };
    return apiFail(
      'BIO_CONTENT_REJECTED',
      'Your bio contains content that violates community guidelines',
      422,
      {
        categories: modResult.categories,
        violationCount: recorded.violation_count ?? violations + 1,
        resetsAt: recorded.bio_cooldown_until ?? null,
      },
    );
  }

  const { data: saveResult, error: saveError } = await service.rpc('save_moderated_profile_bio', {
    p_user_id: user.id,
    p_bio: bio,
  });

  if (saveError) {
    if (saveError.message.includes('permanently_flagged')) {
      return apiFail(
        'PERMANENTLY_FLAGGED',
        'Your account requires admin review before updating your bio. Contact support.',
        403,
      );
    }
    if (saveError.message.includes('bio_cooldown')) {
      return apiFail('BIO_COOLDOWN', 'Bio submissions are locked during cooldown', 429);
    }
    if (saveError.message.includes('bio_length_invalid')) {
      return apiFail('VALIDATION_FAILED', 'Bio must be between 3 and 30 characters', 422);
    }
    console.error('[profile/bio] bio write failed', saveError);
    return apiFail('BIO_SAVE_FAILED', 'Unable to save your bio. Your previous bio is unchanged; please try again.', 500);
  }

  const saved = (saveResult ?? {}) as { changed?: boolean; tier?: string | null };
  if (saved.changed === false && profile.profile_completed_at != null) {
    return apiOk({ updated: true, changed: false, tier: saved.tier ?? profile.tier ?? null });
  }

  const { error: promoteError } = await supabase.rpc('promote_to_profile_complete', { p_user_id: user.id });
  if (promoteError && !isProfileStillIncomplete(promoteError)) {
    console.error('[profile/bio] profile completion promotion failed', promoteError);
    return apiFail(
      'PROFILE_PROMOTION_FAILED',
      'Your bio was saved, but updating your verification status failed. Please try saving again shortly.',
      503,
    );
  }

  const { data: updated } = await supabase.from('users').select('tier').eq('id', user.id).single();

  return apiOk({ updated: true, changed: saved.changed !== false, tier: updated?.tier ?? saved.tier ?? null });
}
