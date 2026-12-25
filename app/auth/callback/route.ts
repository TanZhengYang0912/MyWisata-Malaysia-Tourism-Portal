import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/auth/safe-next";
import { pickDemoRole, type DemoRoleAssignment } from "@/lib/auth/demo-user-role";
import { postLoginDestination } from "@/lib/auth/post-login-destination";
import { staffAssurance } from '@/lib/auth/staff-assurance';
import { staffPasskeyEnforcementEnabled } from '@/lib/auth/staff-passkey-config';
import { staffMfaRequiredForSession } from '@/lib/auth/staff-mfa';
import { adminSiteOriginFor, resolvePublicSiteOrigin } from '@/lib/auth/site-address';

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  // Staff sign-ins (e.g. invitations) finish on the admin address, where their session cookie lives.
  const redirectOrigin = adminSiteOriginFor(request) ?? resolvePublicSiteOrigin(requestUrl);
  const code = requestUrl.searchParams.get("code");
  const next = safeNext(requestUrl.searchParams.get("next"));
  // Mail links (reset, invitation, confirmation) fail for another reason than a Google sign-in.
  const isMailLink = requestUrl.searchParams.get("error_code") === "otp_expired" || /^\/(reset-password|staff-invitations\/|outlet-manager-invitations\/)/.test(next ?? "");
  const failedPath = `/login?error=${isMailLink ? "link" : "oauth"}`;
  const supabase = await createClient();

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(new URL(failedPath, redirectOrigin));
    }
  }

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.redirect(new URL(failedPath, redirectOrigin));
  }

  const { data: roleRows, error: roleError } = await supabase.rpc("get_my_roles");
  if (roleError) {
    return NextResponse.redirect(new URL("/", redirectOrigin));
  }

  const assignments = (roleRows ?? []).map((row: { role_name?: string | null }) => ({
    roles: { name: row.role_name },
  }));
  if (assignments.length === 0) {
    const parsedNext = next ? new URL(next, "https://mylawatan.invalid") : null;
    const outletInvitation = parsedNext && /^\/outlet-manager-invitations\/[0-9a-f]{64}$/.test(parsedNext.pathname);
    const invitationDestination = parsedNext?.pathname.startsWith("/staff-invitations/") || outletInvitation || parsedNext?.pathname === "/reset-password"
      ? `${parsedNext.pathname}${parsedNext.search}${parsedNext.hash}`
      : "/";
    return NextResponse.redirect(new URL(invitationDestination, redirectOrigin));
  }
  const role = pickDemoRole((assignments ?? []) as DemoRoleAssignment[]);
  // Staff sign in only on /staff-login (on the admin address when one is set).
  // /login, Google and email-code sign-ins all finish here, so staff are signed
  // straight out; invitation and password-reset links still complete.
  const nextPath = next ? new URL(next, "https://mylawatan.invalid").pathname : "";
  if (['admin', 'approver', 'staff', 'super_admin'].includes(role) && !adminSiteOriginFor(request)
    && !nextPath.startsWith("/staff-invitations/") && nextPath !== "/reset-password") {
    await supabase.auth.signOut({ scope: "local" });
    return NextResponse.redirect(new URL("/login?error=staff", redirectOrigin));
  }
  let staffVerified = false;
  let staffMfaRequired = false;
  if (['admin', 'approver', 'staff', 'super_admin'].includes(role)) {
    try { staffMfaRequired = await staffMfaRequiredForSession(supabase, user.id); }
    catch { staffMfaRequired = true; }
  }
  const staffPasskeyRequired = staffPasskeyEnforcementEnabled();
  if (staffPasskeyRequired && ['admin', 'approver', 'staff', 'super_admin'].includes(role)) {
    try { staffVerified = (await staffAssurance(supabase)).verified; } catch { /* Verification page handles unavailable setup. */ }
  }
  return NextResponse.redirect(new URL(postLoginDestination(role, next, staffVerified, staffPasskeyRequired, staffMfaRequired), redirectOrigin));
}
