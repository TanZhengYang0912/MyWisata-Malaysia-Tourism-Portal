import { NextResponse } from 'next/server';
import { z } from 'zod';
import { passwordSessionClaims, staffAssurance } from '@/lib/auth/staff-assurance';
import { issueStaffActiveValue, STAFF_ACTIVE_COOKIE, staffActiveCookieOptions } from '@/lib/auth/staff-idle';
import { splitPasswordAndCode, staffPasswordKey } from '@/lib/auth/staff-login-gate';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, parseBody, databaseUuidSchema } from '@/lib/validation/schemas';
import { walletReasonSchema } from '@/lib/validation/wallet-reason-schemas';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Replaces the passkey tap before money and permission actions: the staff member
// re-enters password + 6-digit code; the server issues the same bound, 2-minute,
// single-use proof the passkey flow issued.
const schema = z.object({
  secret: z.string().min(7).max(512),
  operation: z.enum(['manage', 'approve', 'retry-payout', 'reconcile-payout', 'fraud-override', 'jit-activate']),
  withdrawalId: databaseUuidSchema.optional(),
  expectedVersion: z.string().regex(/^[0-9a-f]{32}$/).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
}).strict();
const financialPayloadSchema = z.object({ note: z.string().trim().min(10).max(500), reasonCategory: z.string().trim().min(1).max(100) }).strict();
const reconcilePayloadSchema = z.object({ outcome: z.enum(['unlock', 'paid', 'failed']), note: z.string().trim().min(10).max(500), reasonCategory: z.string().trim().min(1).max(100) }).strict();
const riskPayloadSchema = z.object({ reason: z.string().trim().min(10).max(500), reasonCategory: z.string().trim().min(1).max(100) }).strict();
const jitPayloadSchema = z.object({ requestId: databaseUuidSchema, requestVersion: z.number().int().positive() }).strict();

function fail(code: string, status: number) {
  const response = apiFail(code, code === 'STAFF_STEP_UP_FAILED' ? 'Incorrect password or code' : 'Staff verification could not be completed', status);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

function rpcFailure(message: string) {
  if (/step_up_rate_limited/.test(message)) return fail('STAFF_STEP_UP_RATE_LIMITED', 429);
  if (/staff_verification_required/.test(message)) return fail('STAFF_VERIFICATION_REQUIRED', 403);
  if (/withdrawal_changed|withdrawal_not_authorizable/.test(message)) return fail('STAFF_STEP_UP_RETRY_REQUIRED', 409);
  if (/withdrawal_permission_required|super_admin_required/.test(message)) return fail('FORBIDDEN', 403);
  if (/staff_jit_(request_unavailable|ineligible|disabled)/.test(message)) return fail('STAFF_JIT_REQUEST_UNAVAILABLE', 409);
  return fail('STAFF_STEP_UP_UNAVAILABLE', 503);
}

function validPayload(operation: z.infer<typeof schema>['operation'], data: z.infer<typeof schema>): Record<string, unknown> | null {
  if (['approve', 'retry-payout', 'reconcile-payout', 'fraud-override'].includes(operation)) {
    if (!data.withdrawalId || !data.expectedVersion) return null;
    if (operation === 'reconcile-payout') {
      const parsed = reconcilePayloadSchema.safeParse(data.payload);
      if (!parsed.success) return null;
      return walletReasonSchema.safeParse({
        action: 'approve',
        reason: parsed.data.note,
        reasonCategory: parsed.data.reasonCategory,
      }).success ? parsed.data : null;
    }
    const risk = operation === 'fraud-override';
    const result = (risk ? riskPayloadSchema : financialPayloadSchema).safeParse(data.payload);
    if (!result.success) return null;
    const reason = 'reason' in result.data ? result.data.reason : result.data.note;
    return walletReasonSchema.safeParse({ action: risk ? 'fraud_override' : 'approve', reason, reasonCategory: result.data.reasonCategory }).success ? result.data : null;
  }
  if (data.withdrawalId || data.expectedVersion) return null;
  if (operation === 'jit-activate') {
    const result = jitPayloadSchema.safeParse(data.payload);
    return result.success ? result.data : null;
  }
  return data.payload ? null : {};
}

export async function POST(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return fail('FORBIDDEN', 403);
  const parsed = await parseBody(request, schema, { maxBytes: 8192 });
  if (!parsed.ok) return parsed.response;
  const payload = validPayload(parsed.data.operation, parsed.data);
  if (!payload) return fail('VALIDATION_FAILED', 422);
  const parts = splitPasswordAndCode(parsed.data.secret);
  if (!parts) return fail('STAFF_STEP_UP_FAILED', 400);

  try {
    const db = await createClient();
    const { data: { user }, error: userError } = await db.auth.getUser();
    if (userError || !user) return fail('UNAUTHORIZED', 401);
    const { data: claimData, error: claimsError } = await db.auth.getClaims();
    const session = claimData?.claims && claimData.claims.sub === user.id ? passwordSessionClaims(claimData.claims) : null;
    if (claimsError || !session || !(await staffAssurance(db)).verified) return fail('STAFF_VERIFICATION_REQUIRED', 403);

    // Code first: every password guess then also needs a valid fresh code.
    const { data: factors, error: factorError } = await db.auth.mfa.listFactors();
    const factor = factors?.totp.find(item => item.status === 'verified');
    if (factorError || !factor) return fail('STAFF_VERIFICATION_REQUIRED', 403);
    const { error: codeError } = await db.auth.mfa.challengeAndVerify({ factorId: factor.id, code: parts.code });
    if (codeError) return fail('STAFF_STEP_UP_FAILED', 400);

    const service = createServiceClient();
    const { data: matches, error: passwordError } = await service.rpc('staff_password_matches', { p_user_id: user.id, p_password: staffPasswordKey(parts.password) });
    if (passwordError) return rpcFailure(passwordError.message ?? '');
    if (matches !== true) return fail('STAFF_STEP_UP_FAILED', 400);

    const { data, error } = await service.rpc('record_staff_step_up', {
      p_user_id: user.id, p_session_id: session.sessionId, p_operation: parsed.data.operation,
      p_withdrawal_id: parsed.data.withdrawalId ?? null, p_payload: payload, p_expected_version: parsed.data.expectedVersion ?? null,
    });
    if (error) return rpcFailure(error.message ?? '');
    const proofId = typeof data?.proofId === 'string' ? data.proofId : null;
    if (parsed.data.operation !== 'manage' && !proofId) return fail('STAFF_STEP_UP_UNAVAILABLE', 503);
    const { error: touchError } = await service.rpc('touch_staff_session_activity', { p_user_id: user.id, p_session_id: session.sessionId });
    if (touchError) return rpcFailure(touchError.message ?? '');
    const response = NextResponse.json({ data: { proofId }, error: null });
    response.cookies.set(STAFF_ACTIVE_COOKIE, issueStaffActiveValue(), staffActiveCookieOptions());
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch {
    return fail('STAFF_STEP_UP_UNAVAILABLE', 503);
  }
}
