'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { readWorkspaceCookie, WORKSPACE_CHANNEL } from '@/lib/vendor/workspace-key';

/**
 * Two tabs can show two outlets, but the browser holds one choice. A tab that shows the other one is
 * covered until it reloads, so nothing typed there can be saved to the wrong outlet. It lives in the
 * portal frame, so pages and routes added later are covered too.
 */
export function WorkspaceGuard({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation('vendor');
  const { activeWorkspaceKey, workspaces } = useAuth();
  const [stale, setStale] = useState(false);
  const several = workspaces.length > 1;

  useEffect(() => {
    if (!several || !activeWorkspaceKey) return;
    const check = () => setStale(readWorkspaceCookie(document.cookie) !== activeWorkspaceKey);
    check();
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(WORKSPACE_CHANNEL);
    channel?.addEventListener('message', check);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      channel?.close();
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [activeWorkspaceKey, several]);

  const covered = several && Boolean(activeWorkspaceKey) && stale;
  return (
    <>
      <div inert={covered}>{children}</div>
      {covered && (
        <div role="alertdialog" aria-modal="true" aria-labelledby="workspace-changed" className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/45 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center shadow-2xl">
            <h2 id="workspace-changed" className="text-base font-semibold text-foreground">{t('shell.choose.changed')}</h2>
            <Button autoFocus className="mt-5 max-lg:min-h-11" onClick={() => window.location.reload()}>{t('shell.choose.reload')}</Button>
          </div>
        </div>
      )}
    </>
  );
}
