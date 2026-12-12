// Staff idle sign-out: the proxy refreshes the staff_active_at cookie on this
// call (lib/auth/staff-idle.ts). The browser sends it only after real input.
export function POST() {
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'private, no-store' } });
}
