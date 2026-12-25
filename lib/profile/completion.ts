/**
 * The database refuses to mark a profile as complete while a step is still missing ('profile_incomplete: …').
 * That is the normal state while someone is filling in the steps one by one, not a failed save.
 */
export function isProfileStillIncomplete(error: { message?: string } | null | undefined): boolean {
  return Boolean(error?.message?.includes('profile_incomplete'));
}
