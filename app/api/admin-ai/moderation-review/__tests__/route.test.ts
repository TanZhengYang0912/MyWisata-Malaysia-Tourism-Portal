import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireStaffPermission: vi.fn(),
  reviewRecommendation: vi.fn(),
  createServiceClient: vi.fn(),
  recordAudit: vi.fn(),
}));

vi.mock('@/lib/audit', () => ({
  recordAudit: mocks.recordAudit,
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}));
vi.mock('@/lib/staff-permissions/server', () => ({
  requireStaffPermission: mocks.requireStaffPermission,
}));
vi.mock('@/lib/admin-ai/moderation', () => ({
  reviewRecommendation: mocks.reviewRecommendation,
}));

import { POST } from '../route';

const recommendationId = '3bd3f3ef-8e4c-4bbc-b7f5-be5d9f9ae9fe';
const validAssessment = {
  suggestedAction: 'approve',
  confidence: 'high',
  evidenceChecks: [],
  findings: [],
  duplicateCount: 0,
  duplicateBasis: 'exact_normalized_name',
  feedbackDraft: null,
  photoAssessments: [],
  aiAvailable: true,
};

function validRequest() {
  return new Request('http://localhost/api/admin-ai/moderation-review', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ recommendationId }),
  });
}

describe('POST /api/admin-ai/moderation-review', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStaffPermission.mockReset();
    mocks.reviewRecommendation.mockReset();
    mocks.createServiceClient.mockReset();
    mocks.recordAudit.mockReset();
  });

  it('does not create a service client for an unauthenticated request', async () => {
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: null, response: new Response(null, { status: 401 }) });

    const response = await POST(validRequest());

    expect(response.status).toBe(401);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it('does not create a service client for an unauthorized request', async () => {
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'user-1' }, response: new Response(null, { status: 403 }) });

    const response = await POST(validRequest());

    expect(response.status).toBe(403);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it('creates service access only after permission authorization', async () => {
    const service = { marker: 'service' };
    mocks.requireStaffPermission.mockImplementation(async () => {
      expect(mocks.createServiceClient).not.toHaveBeenCalled();
      return { db: {}, user: { id: 'admin-1' }, response: null };
    });
    mocks.createServiceClient.mockReturnValue(service);
    mocks.reviewRecommendation.mockResolvedValue(validAssessment);

    const response = await POST(validRequest());

    expect(response.status).toBe(200);
    expect(mocks.requireStaffPermission).toHaveBeenCalledWith('admin.ai_assistant.manage');
    expect(mocks.reviewRecommendation).toHaveBeenCalledWith(service, recommendationId);
    expect(mocks.recordAudit).toHaveBeenCalledWith({
      action: 'recommendation.ai_review',
      entityType: 'vendor_recommendation',
      entityId: recommendationId,
      afterData: {
        aiAvailable: true,
        photoCount: 0,
        suggestedAction: 'approve',
        confidence: 'high',
      },
    });
  });

  it('returns the deterministic assessment when Gemini is unavailable', async () => {
    const service = { marker: 'service' };
    const degradedAssessment = {
      ...validAssessment,
      suggestedAction: null,
      confidence: null,
      aiAvailable: false,
      evidenceChecks: [{
        field: 'description',
        label: 'Description',
        status: 'passed',
        message: 'Description is present.',
      }],
    };
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    mocks.createServiceClient.mockReturnValue(service);
    mocks.reviewRecommendation.mockResolvedValue(degradedAssessment);

    const response = await POST(validRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ data: degradedAssessment, error: null });
    expect(body.data.aiAvailable).toBe(false);
    expect(JSON.stringify(body)).not.toContain('Gemini API key');
  });

  it('explains that photos were withheld and manual review can continue', async () => {
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    mocks.createServiceClient.mockReturnValue({ marker: 'service' });
    mocks.reviewRecommendation.mockRejectedValue(new Error('image_privacy_review_required'));

    const response = await POST(validRequest());
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error).toMatchObject({ code: 'IMAGES_WITHHELD' });
    expect(body.error.message).toContain('not sent to AI');
    expect(body.error.message).toContain('manually');
  });
});
