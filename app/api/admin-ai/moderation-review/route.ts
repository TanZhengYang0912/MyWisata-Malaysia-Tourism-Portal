// P4 — Member 4: moderation assistant. CLAUDE-ADMIN-AI.md Part 2, Capability 3.
// POST /api/admin-ai/moderation-review — body { recommendationId }. Gated on
// super_admin. READ-ONLY overlay on vendor_recommendations (another
// member's table) — this route never writes to it. The cookie-aware client
// authenticates and authorizes first; service-role access is created only
// after the Super Admin check for private recommendation evidence.

import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiOk, apiFail, parseBody } from '@/lib/validation/schemas';
import { adminAiModerationReviewSchema } from '@/lib/validation/admin-ai-schemas';
import { recordAudit } from '@/lib/audit';
import { reviewRecommendation } from '@/lib/admin-ai/moderation';

export async function POST(request: Request) {
  const parsed = await parseBody(request, adminAiModerationReviewSchema);
  if (!parsed.ok) return parsed.response;

  const { response } = await requireStaffPermission('admin.ai_assistant.manage');
  if (response) return response;

  try {
    const service = createServiceClient();
    const assessment = await reviewRecommendation(service, parsed.data.recommendationId);
    await recordAudit({
      action: 'recommendation.ai_review',
      entityType: 'vendor_recommendation',
      entityId: parsed.data.recommendationId,
      afterData: {
        aiAvailable: assessment.aiAvailable,
        photoCount: assessment.photoAssessments.length,
        suggestedAction: assessment.suggestedAction,
        confidence: assessment.confidence,
      },
    });
    return apiOk(assessment);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown_error';
    if (message === 'recommendation_not_found') return apiFail('NOT_FOUND', 'Recommendation not found', 404);
    if (message === 'sensitive_data_detected') return apiFail('PERSONAL_DATA_WITHHELD', 'Recommendation text was not sent to AI because it may contain phone, email, identity, bank, or private-address details. Remove those details and try again, or continue the review manually without AI.', 422);
    if (message === 'image_privacy_review_required') return apiFail('IMAGES_WITHHELD', 'Recommendation photos were not sent to AI because they may contain identity or other private information. Continue the review manually, or remove the photos and try again.', 422);
    console.error('[admin-ai] moderation review failed', message);
    return apiFail('ASSISTANT_UNAVAILABLE', 'The AI assistant is unavailable right now — try again shortly.', 503);
  }
}
