import VendorPortalShell from '@/components/layout/vendor-portal-shell';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getClaimsUserId } from '@/lib/auth/claims-user';

export default async function VendorLayout({ children }: { children: React.ReactNode }) {
  const db = await createClient();
  // Sign-in redirect only: VendorAccessGate and every vendor API authorize with getUser().
  if (!(await getClaimsUserId(db))) redirect('/login');

  return (
    <>
      {/* clip, not hidden: hidden turns these boxes into non-scrolling scroll
          containers, which silently disables position: sticky in every page. */}
      <style>{'html:has(.vendor-portal), body:has(.vendor-portal) { overflow-x: clip; }'}</style>
      <VendorPortalShell>{children}</VendorPortalShell>
    </>
  );
}
