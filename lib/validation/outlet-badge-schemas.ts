import { z } from 'zod';
import { databaseUuidSchema } from '@/lib/validation/schemas';
import { REVIEW_NOTE_MIN_LENGTH, reviewReasonCategorySchema } from '@/lib/validation/review-reasons';

export const BADGE_LABEL_MAX = 40;

const label = z.string().trim().min(1).max(BADGE_LABEL_MAX);
const labels = { labelEn: label, labelMs: label, labelZh: label };

export const createBadgeSchema = z.object(labels).strict();
export const updateBadgeSchema = z.union([
  z.object({ id: databaseUuidSchema, ...labels }).strict(),
  z.object({ id: databaseUuidSchema, isActive: z.boolean() }).strict(),
]);

export const outletBadgeReviewSchema = z.object({
  outletId: databaseUuidSchema,
  action: z.enum(['approve', 'reject']),
  note: z.string().trim().max(500).optional(),
  reasonCategory: reviewReasonCategorySchema.optional(),
  /** The choice the reviewer saw. */
  expectedVersion: z.string().trim().datetime({ offset: true }).max(64),
}).strict().superRefine((data, context) => {
  if (data.action === 'approve') return;
  if (!data.reasonCategory) context.addIssue({ code: 'custom', path: ['reasonCategory'], message: 'Choose a reason category' });
  if ((data.note?.length ?? 0) < REVIEW_NOTE_MIN_LENGTH) {
    context.addIssue({ code: 'custom', path: ['note'], message: `Reject requires a reason of at least ${REVIEW_NOTE_MIN_LENGTH} characters` });
  }
});
