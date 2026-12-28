import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { after } from 'next/server';
import type { ContentSurface } from '@/lib/ai/content-assistant';
import { GEMINI_TEXT_MODEL } from '@/lib/ai/models';
import type { AiUnavailableReason } from '@/lib/ai/provider';
import { reserveAiQuota } from '@/lib/rate-limit/ai';

const INSERT_TIMEOUT_MS = 2000;

type GenerationStatus = 'generated' | 'blocked' | 'rate_limited' | 'failed';
type DraftResult = { available: true; model: string } | { available: false; reason: AiUnavailableReason };

/**
 * Records one draft request: who, where, which model and how it ended. Never the
 * prompt or the draft. A finished draft is recorded before it is returned, because
 * the user's decision updates that row; the wait is short and limited. Every other
 * row is written after the response. A failure to write is only logged.
 */
export function startAiGenerationLog(input: {
  request: Request;
  db: SupabaseClient;
  userId: string;
  vendorId: string;
  surface: ContentSurface | 'listing';
}) {
  const id = randomUUID();
  const startedAt = Date.now();

  function buildRow(status: GenerationStatus, model: string) {
    return {
      id,
      user_id: input.userId,
      vendor_id: input.vendorId,
      surface: input.surface,
      model,
      status,
      latency_ms: Date.now() - startedAt,
      created_at: new Date(startedAt).toISOString(),
    };
  }

  async function insertRow(row: ReturnType<typeof buildRow>) {
    try {
      const { error } = await input.db.from('ai_generation_logs').insert(row).abortSignal(AbortSignal.timeout(INSERT_TIMEOUT_MS));
      if (error) console.error('[ai] generation log failed:', error.message);
    } catch (error) {
      console.error('[ai] generation log failed:', error instanceof Error ? error.message : error);
    }
  }

  function writeLater(status: GenerationStatus) {
    const row = buildRow(status, GEMINI_TEXT_MODEL);
    try {
      after(async () => {
        try {
          // A caller already over the limit must not be able to fill the table.
          if (status === 'rate_limited' && !await reserveAiQuota(input.request, 'vendor-content-log', input.userId)) return;
        } catch (error) {
          console.error('[ai] generation log quota failed:', error instanceof Error ? error.message : error);
          return;
        }
        await insertRow(row);
      });
    } catch (error) {
      console.error('[ai] generation log not scheduled:', error instanceof Error ? error.message : error);
    }
  }

  return {
    id,
    rateLimited: () => writeLater('rate_limited'),
    failed: () => writeLater('failed'),
    finished: async (result: DraftResult) => {
      if (result.available) await insertRow(buildRow('generated', result.model));
      else writeLater(result.reason === 'sensitive_input' ? 'blocked' : 'failed');
    },
  };
}
