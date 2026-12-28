'use client';

import { useCallback, useEffect, useRef } from 'react';

export type AiDraftOutcome = 'applied' | 'discarded';

/**
 * Reports what the user did with the draft on screen, once per draft. A draft
 * that is replaced, or still open when its form closes, counts as discarded.
 * The report is sent in the background and its failure is ignored.
 */
export function useAiDraftOutcome(vendorId: string | null | undefined) {
  const openDraft = useRef<string | null>(null);

  const settle = useCallback((outcome: AiDraftOutcome) => {
    const url = openDraft.current;
    openDraft.current = null;
    if (!url) return;
    void fetch(url, {
      method: 'PATCH',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outcome }),
    }).catch(() => undefined);
  }, []);

  const track = useCallback((generationId: string | null | undefined) => {
    settle('discarded');
    // The vendor is kept with the draft, in case the user switches business before deciding.
    if (vendorId && generationId) openDraft.current = `/api/vendors/${vendorId}/ai/generations/${generationId}`;
  }, [settle, vendorId]);

  useEffect(() => {
    // A page kept for the back button still has its draft open.
    const onPageHide = (event: PageTransitionEvent) => { if (!event.persisted) settle('discarded'); };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      settle('discarded');
    };
  }, [settle]);

  return { track, settle };
}
