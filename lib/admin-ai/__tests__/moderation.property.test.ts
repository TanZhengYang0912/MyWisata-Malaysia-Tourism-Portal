import { describe, expect, it } from "vitest";
import {
  applyDecisionGuardrails,
  type AiModerationResult,
  type EvidenceCheck,
  type ModerationFinding,
  type PhotoAssessment,
} from "@/lib/admin-ai/moderation";
import {
  buildVendorInvitePreview,
  maskInviteEmail,
  maskInvitePhone,
} from "@/lib/recommendations/vendor-invite-preview";
import { forAll, intBetween, pick, sampleSubset } from "@/tests/helpers/property";

describe("AI moderation and vendor-invite privacy property invariants", () => {
  it("property: across 300 combinations of AI outputs, checks, photos, and duplicates, applyDecisionGuardrails never approves unverified evidence or echoes raw text", async () => {
    const photoUuid = "11111111-1111-4111-8111-111111111111";

    await forAll(0x6d6f6401, 300, (rng) => {
      const checks: EvidenceCheck[] = [
        {
          field: "vendor_name",
          label: "Business name",
          status: pick(rng, ["passed", "missing", "low_quality"] as const),
          message: "check",
        },
        {
          field: "links",
          label: "Submitted links",
          status: pick(rng, ["passed", "needs_manual_review"] as const),
          message: "link check",
        },
        {
          field: "photos",
          label: "Photos",
          status: pick(rng, ["passed", "missing", "needs_manual_review"] as const),
          message: "photo check",
        },
      ];

      const findings: ModerationFinding[] = sampleSubset(rng, [
        {
          field: "description",
          severity: pick(rng, ["low", "medium", "high"] as const),
          kind: pick(rng, ["low_quality", "spam", "test_content", "policy"] as const),
          message: "SECRET_RAW_FINDING_MARKER user@secret.example",
          evidenceSummary: null,
        },
        {
          field: "photos",
          severity: "medium",
          kind: pick(rng, ["conflict", "manual_review"] as const),
          message: "This photo shows a genuine location proof",
          evidenceSummary: null,
        },
      ]);

      const photoAssessments: PhotoAssessment[] = rng() < 0.7
        ? [
            {
              imageId: photoUuid,
              status: pick(rng, ["appears_relevant", "possible_conflict", "unclear", "could_not_analyse"] as const),
              message: "Assessment note",
            },
          ]
        : [];

      const duplicateCount = intBetween(rng, 0, 3);
      const ai: AiModerationResult = {
        suggestedAction: pick(rng, ["approve", "request_changes", "reject"] as const),
        confidence: pick(rng, ["low", "medium", "high"] as const),
        findings,
        feedbackDraft: rng() < 0.5 ? "RAW_AI_DRAFT_TOKEN_999" : null,
        photoAssessments,
      };

      const out = applyDecisionGuardrails(ai, checks, duplicateCount);

      const hasRequiredBlocker = checks.some((c) => ["missing", "invalid", "low_quality"].includes(c.status));
      const hasSuspiciousLink = checks.some((c) => c.field === "links" && c.status === "needs_manual_review");
      const hasUnanalysedPhoto = photoAssessments.some((p) => p.status === "could_not_analyse");
      const hasPhotoConflict = photoAssessments.some((p) => p.status === "possible_conflict")
        || findings.some((f) => f.field === "photos" && f.kind === "conflict");
      const hasHighFinding = findings.some((f) => f.severity === "high");

      if (hasRequiredBlocker || hasSuspiciousLink || hasUnanalysedPhoto || hasPhotoConflict || hasHighFinding || duplicateCount > 0) {
        expect(out.suggestedAction).not.toBe("approve");
      }
      if (hasUnanalysedPhoto) {
        expect(out.suggestedAction).toBe("request_changes");
      }
      if (out.suggestedAction !== ai.suggestedAction && ai.confidence === "high") {
        expect(out.confidence).toBe("medium");
      }
      if (out.feedbackDraft !== null) {
        expect(out.feedbackDraft).not.toContain("SECRET_RAW_FINDING_MARKER");
        expect(out.feedbackDraft).not.toContain("RAW_AI_DRAFT_TOKEN_999");
      }
    });
  });

  it("property: across 200 auth states and random phone/email inputs, vendor invite preview never leaks unmasked PII without verified owner match", async () => {
    await forAll(0x76696e02, 200, (rng) => {
      const authenticated = rng() < 0.5;
      const emailMatched = authenticated && rng() < 0.5;
      const phoneVerified = rng() < 0.5;
      const inviteEmail = `owner${intBetween(rng, 10, 999)}@vendor-domain.my`;
      const contactEmail = `outlet${intBetween(rng, 10, 999)}@shop.my`;
      const contactPhone = pick(rng, ["1234", "+60123456789", "0198765432"]);
      const verifiedPhone = "+601122334455";

      const maskedShort = maskInvitePhone("1234");
      expect(maskedShort).toBe("****");
      expect(maskedShort).not.toContain("1234");

      const maskedLong = maskInvitePhone(contactPhone);
      if (maskedLong && contactPhone.length > 4) {
        expect(maskedLong.startsWith("****")).toBe(true);
        expect(maskedLong).not.toBe(contactPhone);
      }

      const maskedMail = maskInviteEmail(inviteEmail);
      expect(maskedMail).toContain("***@vendor-domain.my");

      const preview = buildVendorInvitePreview({
        inviteEmail,
        authenticated,
        emailMatched,
        phoneVerified,
        verifiedPhone,
        categories: [{ id: "cat-1", name: "Food", slug: "food" }],
        recommendation: {
          vendorName: "Kopitiam A",
          description: "Nice local cafe with kaya toast and coffee.",
          whyRecommend: "Great heritage kopitiam",
          categoryId: "cat-1",
          categoryName: "Food",
          locationName: "Kopitiam A",
          formattedAddress: "12 Jalan Tun HS Lee",
          fallbackAddress: null,
          latitude: 3.14,
          longitude: 101.69,
          contactEmail,
          contactPhone,
        },
        images: [],
      });

      if (!authenticated || !emailMatched) {
        expect(preview.account.maskedVerifiedPhone).toBeNull();
        expect(preview.prefill.contactEmail).toBeNull();
        expect(preview.prefill.contactPhone).toBeNull();
      } else {
        expect(preview.prefill.contactEmail).toBe(contactEmail);
        expect(preview.prefill.contactPhone).toBe(contactPhone);
      }
    });
  });
});
