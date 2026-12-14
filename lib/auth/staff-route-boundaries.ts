export function safeStaffVerificationNext(value: string | null | undefined): string {
  if (!value?.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/admin/dashboard';
  const url = new URL(value, 'https://mylawatan.invalid');
  if (url.pathname !== '/staff' && url.pathname !== '/admin' && !url.pathname.startsWith('/admin/')) return '/admin/dashboard';
  return `${url.pathname}${url.search}`;
}

/** Staff sign in with password + authenticator code in one box on /staff-login. */
export function staffVerificationDestination(next: string): string {
  return `/staff-login?next=${encodeURIComponent(safeStaffVerificationNext(next))}`;
}

/** A session without the authenticator code goes to the same staff sign-in. */
export function staffMfaDestination(next: string): string {
  return staffVerificationDestination(next);
}

/** First-time authenticator setup (QR code), reached from the staff sign-in page. */
export function staffAuthenticatorSetupDestination(next: string): string {
  return `/auth/staff-mfa?next=${encodeURIComponent(safeStaffVerificationNext(next))}`;
}

export function isStaffProtectedPath(pathname: string): boolean {
  return ['/admin', '/staff', '/api/admin', '/api/admin-ai', '/api/staff'].some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`));
}
