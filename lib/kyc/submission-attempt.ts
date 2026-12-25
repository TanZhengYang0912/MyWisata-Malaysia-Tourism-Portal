/** Longer than any upload can run. begin_kyc_submission retires a draft of the same age. */
export const KYC_ATTEMPT_LOST_AFTER_MS = 5 * 60_000;

type AttemptState = { state?: string; submissionStatus?: string | null; updatedAt?: string } | null | undefined;

/** True when a sent application never arrived, so the customer must get the form back. */
export function isKycAttemptLost(attempt: AttemptState, now = Date.now()): boolean {
  // 'superseded': another tab or device replaced this draft, so this attempt will never arrive.
  if (!attempt || attempt.state === 'failed' || attempt.submissionStatus === 'superseded') return true;
  if (attempt.state !== 'processing' || (attempt.submissionStatus && attempt.submissionStatus !== 'draft')) return false;
  const updatedAt = Date.parse(attempt.updatedAt ?? '');
  return Number.isFinite(updatedAt) && now - updatedAt > KYC_ATTEMPT_LOST_AFTER_MS;
}
