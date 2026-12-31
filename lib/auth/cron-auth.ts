import { createHash, timingSafeEqual } from 'node:crypto';

/** Constant-time Bearer token check for cron and internal operational routes. */
export function isValidCronAuth(header: string | null, secret: string | undefined): boolean {
  const trimmedSecret = secret?.trim();
  if (!trimmedSecret || !header) return false;
  const expected = createHash('sha256').update(`Bearer ${trimmedSecret}`).digest();
  const actual = createHash('sha256').update(header).digest();
  return timingSafeEqual(expected, actual);
}
