'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { StatusBadge } from '@/components/vendor/status-badge';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/supabase/client';
import { setTabShop } from '@/lib/vendor/tab-shop';
import { safeNextPath, workspaceLabel, type VendorWorkspace } from '@/lib/vendor/workspace-key';

function ChooseWorkspace() {
  const { t } = useTranslation('vendor');
  const { t: tCommon } = useTranslation('common');
  const { user, workspaces, isCustomer } = useAuth();
  const next = safeNextPath(useSearchParams().get('next'));

  function choose(workspace: VendorWorkspace) {
    if (!user) return;
    setTabShop(user.id, workspace.key);
    // A full page load, so nothing of the previous shop stays on screen. A page this role may not
    // open is sent to its home by the access gate.
    window.location.assign(next ?? (workspace.vendorKind === 'event' ? '/vendor/events' : '/vendor/dashboard'));
  }

  async function signOut() {
    await createClient().auth.signOut();
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load drops the previous account
    window.location.assign('/login');
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
      <h1 className="text-2xl font-semibold tracking-[-0.02em] text-foreground">{t('shell.choose.title')}</h1>
      <ul className="mt-6 space-y-2.5">
        {workspaces.map((workspace) => (
          <li key={workspace.key}>
            <button
              type="button"
              disabled={!workspace.canEnter}
              onClick={() => choose(workspace)}
              className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:hover:bg-card"
            >
              <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-primary/[0.09] text-sm font-semibold text-primary dark:text-secondary-foreground">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {workspace.logoUrl ? <img src={workspace.logoUrl} alt="" className="size-full object-cover" /> : (workspace.vendorName[0] ?? '?').toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-semibold text-foreground">{workspaceLabel(workspace)}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{t(workspace.role === 'outlet_manager' ? 'shell.choose.manager' : workspace.vendorKind === 'event' ? 'shell.roles.eventVendor' : 'shell.choose.owner')}</span>
              </span>
              {workspace.vendorStatus !== 'approved' && <StatusBadge status={workspace.vendorStatus} />}
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm font-medium text-muted-foreground">
        {isCustomer && <Link href="/customer" className="inline-flex min-h-11 items-center hover:text-foreground">{t('shell.switchToCustomer')}</Link>}
        <button type="button" onClick={() => void signOut()} className="inline-flex min-h-11 items-center hover:text-foreground">{tCommon('actions.signOut')}</button>
      </div>
    </main>
  );
}

export default function ChooseWorkspacePage() {
  return <Suspense><ChooseWorkspace /></Suspense>;
}
