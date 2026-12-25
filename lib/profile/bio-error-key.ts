const BIO_ERROR_KEYS: Record<string, string> = {
  BIO_CONTENT_REJECTED: "ui.profileWizard.bioRejected",
  BIO_COOLDOWN: "ui.profileWizard.bioCooldown",
  PERMANENTLY_FLAGGED: "ui.profileWizard.bioLocked",
  BIO_RATE_LIMITED: "ui.profileWizard.bioRateLimited",
  MODERATION_UNAVAILABLE: "ui.profileWizard.bioReviewUnavailable",
};

/**
 * Message key for a refused bio save. A plain "try again" hides a rejected text,
 * and every further attempt counts towards the cooldown and the permanent lock.
 */
export function bioErrorKey(code: string | undefined): string | null {
  return (code && BIO_ERROR_KEYS[code]) || null;
}
