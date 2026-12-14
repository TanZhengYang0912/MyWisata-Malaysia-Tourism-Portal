// P4 — CLAUDE-SUPPORT-MUTE-REPORT.md Feature 3/4: report-a-chat validation.

import { z } from 'zod';
import { databaseUuidSchema } from '@/lib/validation/schemas';

export const reportChatSchema = z.object({
  chatType: z.enum(['user_vendor', 'user_admin', 'vendor_admin']),
  threadId: databaseUuidSchema,
  reason: z.string().trim().max(500).optional(),
}).strict();

export type ReportChatInput = z.infer<typeof reportChatSchema>;
