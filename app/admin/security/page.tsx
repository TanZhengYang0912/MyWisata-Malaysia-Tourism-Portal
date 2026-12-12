import { redirect } from 'next/navigation';
import { staffAuthenticatorSetupDestination } from '@/lib/auth/staff-route-boundaries';

export const dynamic = 'force-dynamic';

/** Keep the teammate's existing URL while using the shared standalone MFA flow. */
export default async function StaffSecurityPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const params = await searchParams;
  redirect(staffAuthenticatorSetupDestination(params.next ?? "/admin/dashboard"));
}
