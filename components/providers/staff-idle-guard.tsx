"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { STAFF_ACTIVITY_PATH, STAFF_IDLE_MS } from "@/lib/auth/staff-idle-config";
import { createClient } from "@/lib/supabase/client";

const LAST_INPUT_KEY = "staff-last-input";
const PING_MS = 60_000;
const INPUT_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;

/**
 * Browser half of the staff idle sign-out (server half: lib/supabase/proxy.ts).
 * Real input tells the server at most once a minute; after 15 minutes without
 * input in any staff tab of this browser, signs out and opens the staff sign-in.
 */
export function StaffIdleGuard() {
  const router = useRouter();
  useEffect(() => {
    let lastPing = 0;
    let signingOut = false;
    // Shared across tabs, so an idle tab doesn't sign out a tab still in use.
    const lastInput = () => Number(window.localStorage.getItem(LAST_INPUT_KEY)) || 0;
    window.localStorage.setItem(LAST_INPUT_KEY, String(Math.max(lastInput(), Date.now())));

    const signOut = async () => {
      if (signingOut) return;
      signingOut = true;
      await createClient().auth.signOut({ scope: "local" }).catch(() => undefined);
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      router.replace(`/staff-login?next=${next}&reason=idle`);
    };
    const check = () => {
      if (Date.now() - lastInput() > STAFF_IDLE_MS) void signOut();
    };
    const onInput = () => {
      const now = Date.now();
      if (now - lastInput() > STAFF_IDLE_MS) { void signOut(); return; }
      window.localStorage.setItem(LAST_INPUT_KEY, String(now));
      if (now - lastPing < PING_MS) return;
      lastPing = now;
      fetch(STAFF_ACTIVITY_PATH, { method: "POST" })
        .then(response => { if (response.status === 401) void signOut(); })
        .catch(() => undefined);
    };

    INPUT_EVENTS.forEach(name => window.addEventListener(name, onInput, { capture: true, passive: true }));
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(check, 30_000);
    return () => {
      INPUT_EVENTS.forEach(name => window.removeEventListener(name, onInput, { capture: true }));
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(timer);
    };
  }, [router]);
  return null;
}
