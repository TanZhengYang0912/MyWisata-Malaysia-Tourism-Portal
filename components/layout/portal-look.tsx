'use client';

import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';

/**
 * The portal look shared by the vendor portal and the admin area. The look itself
 * lives in app/globals.css, scoped to `.vendor-portal` and `[data-vp-shell]`; this
 * hook only switches it on, tracks the glass or solid material preference and marks
 * the topbar (`[data-vendor-topbar]`) once its scroll container scrolls.
 */

// Kept as is so vendors keep their saved setting; admin shares it.
const preferenceKey = 'mylawatan.vendor.reduceTransparency.v1';

const solidQuery = '(prefers-reduced-transparency: reduce), (forced-colors: active)';

export type PortalMaterialPreference = 'glass' | 'solid' | 'forced';

export function readPortalMaterial({ prefersSolid, supportsBlur, saved }: {
  prefersSolid: boolean;
  supportsBlur: boolean;
  saved: string | null;
}): PortalMaterialPreference {
  if (prefersSolid || !supportsBlur) return 'forced';
  return saved === 'true' ? 'solid' : 'glass';
}

function watchMaterial(notify: () => void) {
  const media = window.matchMedia(solidQuery);
  media.addEventListener('change', notify);
  window.addEventListener('storage', notify);
  window.addEventListener(preferenceKey, notify);
  return () => {
    media.removeEventListener('change', notify);
    window.removeEventListener('storage', notify);
    window.removeEventListener(preferenceKey, notify);
  };
}

function readMaterial(): PortalMaterialPreference {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(preferenceKey);
  } catch {
    saved = null;
  }
  return readPortalMaterial({
    prefersSolid: window.matchMedia(solidQuery).matches,
    supportsBlur: CSS.supports('backdrop-filter', 'blur(1px)'),
    saved,
  });
}

const solidFallback = () => 'forced' as const;
const noSubscription = () => () => {};

type ScrollSource = {
  scrollY?: number;
  scrollTop?: number;
  addEventListener(type: 'scroll', listener: () => void, options?: AddEventListenerOptions): void;
  removeEventListener(type: 'scroll', listener: () => void): void;
};

type TopbarElement = {
  toggleAttribute(name: string, force?: boolean): boolean;
  removeAttribute(name: string): void;
};

/** Sets `data-scrolled` on the topbar while its scroll source is more than 8px down. */
export function watchScrolledTopbar(header: TopbarElement, source: ScrollSource) {
  const read = () => (typeof source.scrollY === 'number' ? source.scrollY : source.scrollTop ?? 0) > 8;
  let scrolled = read();
  header.toggleAttribute('data-scrolled', scrolled);
  const update = () => {
    const next = read();
    if (next === scrolled) return;
    scrolled = next;
    header.toggleAttribute('data-scrolled', scrolled);
  };
  source.addEventListener('scroll', update, { passive: true });
  return () => {
    source.removeEventListener('scroll', update);
    header.removeAttribute('data-scrolled');
  };
}

export function usePortalLook<T extends HTMLElement = HTMLDivElement>({ enabled, scope, scrollTarget = 'window' }: {
  enabled: boolean;
  scope: string | null;
  /** The element that scrolls the page; the vendor portal scrolls the window, admin scrolls `admin-main`. */
  scrollTarget?: 'window' | RefObject<HTMLElement | null>;
}) {
  // State, not a ref: admin renders a loading screen first, so the shell element
  // appears after mount and the topbar watcher must attach then.
  const [root, setRoot] = useState<T | null>(null);
  const preference = useSyncExternalStore(
    enabled ? watchMaterial : noSubscription,
    enabled ? readMaterial : solidFallback,
    solidFallback,
  );
  const [memoryPreference, setMemoryPreference] = useState<boolean>();
  const forced = preference === 'forced';
  const reduced = forced || (memoryPreference ?? (preference === 'solid'));
  const material: 'glass' | 'solid' | undefined = !enabled ? undefined : reduced ? 'solid' : 'glass';

  function changeTransparency(next: boolean) {
    try {
      localStorage.setItem(preferenceKey, String(next));
      setMemoryPreference(undefined);
      // The native storage event only notifies other tabs.
      window.dispatchEvent(new Event(preferenceKey));
    } catch {
      setMemoryPreference(next);
    }
  }

  useEffect(() => {
    if (!enabled || !root) return;
    const header = root.querySelector<HTMLElement>('[data-vendor-topbar]');
    const source = scrollTarget === 'window' ? window : scrollTarget.current;
    if (!header || !source) return;
    return watchScrolledTopbar(header, source);
  }, [enabled, root, scrollTarget]);

  return {
    material,
    forced,
    changeTransparency,
    shellProps: {
      ref: setRoot,
      'data-vp-shell': enabled ? scope ?? undefined : undefined,
      'data-vp-material': material,
    },
  };
}
