"use client";

import { useCallback, useEffect, useState } from "react";
import type { Outlet } from "@/backend/core/types";
import { getDiscoveryOutletsByIds } from "@/backend/domains/catalogue";

const NO_OUTLETS: Outlet[] = [];

/** The outlets the cart lines are bought from: the line's own outlet, else its product's. */
export function cartOutletIds(
  items: readonly { activityId: string; outletId?: string }[],
  activities: readonly { id: string; outletId: string }[],
): string[] {
  const ids = items.map((item) => item.outletId ?? activities.find((activity) => activity.id === item.activityId)?.outletId);
  return [...new Set(ids.filter((id): id is string => Boolean(id)))].sort();
}

/** Reads only the given outlets. While a new set loads, the previous outlets stay available. */
export function useOutletsByIds(ids: readonly string[]): {
  outlets: Outlet[];
  status: "loading" | "loaded" | "error";
  retry: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ requestKey: "", outlets: NO_OUTLETS, failed: false });
  const idsKey = ids.join(",");
  const requestKey = `${attempt}:${idsKey}`;
  const retry = useCallback(() => setAttempt((current) => current + 1), []);

  useEffect(() => {
    if (!idsKey) return;
    let active = true;
    getDiscoveryOutletsByIds(idsKey.split(",")).then(
      (outlets) => { if (active) setResult({ requestKey, outlets, failed: false }); },
      () => { if (active) setResult({ requestKey, outlets: NO_OUTLETS, failed: true }); },
    );
    return () => { active = false; };
  }, [idsKey, requestKey]);

  if (!idsKey) return { outlets: NO_OUTLETS, status: "loaded", retry };
  if (result.requestKey !== requestKey) return { outlets: result.outlets, status: "loading", retry };
  return { outlets: result.outlets, status: result.failed ? "error" : "loaded", retry };
}
