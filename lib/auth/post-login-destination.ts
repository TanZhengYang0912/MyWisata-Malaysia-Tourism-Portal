import type { Role } from "@/backend/core/types";
import { postLoginPath } from "@/lib/auth/guest-mode";
import { staffMfaDestination, staffVerificationDestination } from '@/lib/auth/staff-route-boundaries';

const HOME_BY_ROLE: Record<Role, string> = {
  customer: "/customer",
  vendor_owner: "/vendor/dashboard",
  outlet_manager: "/vendor/dashboard",
  event_vendor: "/vendor/events",
  admin: "/admin/dashboard",
  approver: "/admin/withdrawals",
  staff: "/staff",
  super_admin: "/admin/dashboard",
};

export function roleHomePath(role: Role): string {
  return HOME_BY_ROLE[role];
}

export function isWalletApproverPath(pathname: string): boolean {
  return pathname === "/admin/withdrawals" || pathname.startsWith("/admin/withdrawals/");
}

export function postLoginDestination(role: Role, next?: string | null, staffVerified = false, staffPasskeyRequired = true, staffMfaRequired = false): string {
  const staff = ['admin', 'approver', 'staff', 'super_admin'].includes(role);
  const home = staff && staffMfaRequired ? staffMfaDestination(HOME_BY_ROLE[role])
    : staff && staffPasskeyRequired && !staffVerified ? staffVerificationDestination(HOME_BY_ROLE[role]) : HOME_BY_ROLE[role];
  const safeNext = postLoginPath(next ?? null);
  if (!safeNext) return home;

  const parsedNext = new URL(safeNext, "https://mylawatan.invalid");
  const pathname = parsedNext.pathname;

  // Preserve only essential post-auth completion flows (password reset or invitation tokens)
  if (pathname === "/reset-password" || pathname === "/vendor-invite" || pathname.startsWith("/outlet-manager-invitations/") || pathname.startsWith("/staff-invitations/") || pathname === "/event-staff" || pathname.startsWith("/event-staff/")) {
    return `${pathname}${parsedNext.search}${parsedNext.hash}`;
  }

  // Preserve vendor application return link strictly for non-internal customers
  // (e.g. clicking an application update link from a rejection or info-request email)
  if (role === "customer" && pathname === "/customer/profile/register-vendor") {
    return `${pathname}${parsedNext.search}${parsedNext.hash}`;
  }

  // All other logins (customer, vendor, admin, approver) ALWAYS land on their fixed role home page
  return home;
}
