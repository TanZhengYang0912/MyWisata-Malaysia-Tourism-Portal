export const STAFF_IDLE_MS = 15 * 60 * 1000;
export const STAFF_ACTIVITY_PATH = '/api/admin/activity';

/** Time of the last real input in any staff tab of this browser (localStorage). */
export const STAFF_LAST_INPUT_KEY = 'staff-last-input';

/** Lets the sign-in page say why a person was signed out, whichever part of the page notices it first. */
export function staffIdleReason(now = Date.now()): '' | '&reason=idle' {
  const lastInput = Number(window.localStorage.getItem(STAFF_LAST_INPUT_KEY)) || 0;
  return lastInput > 0 && now - lastInput > STAFF_IDLE_MS ? '&reason=idle' : '';
}
