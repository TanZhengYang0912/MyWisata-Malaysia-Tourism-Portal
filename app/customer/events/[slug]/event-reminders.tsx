"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/components/providers/auth";
import { useActionFeedback } from "@/components/providers/action-feedback";

type Reminders = { all: boolean; locationIds: ReadonlySet<string> };
const NONE: Reminders = { all: false, locationIds: new Set() };
const ENDPOINT = "/api/customer/promotion-campaigns/reminders";

/** The signed-in customer's "remind me" choices for one event. Signed-out taps go to sign-in and come back here. */
export function useEventReminders(campaignId: string) {
  const { t } = useTranslation("customer");
  const { currentUser, loading } = useAuth();
  const { showFeedback } = useActionFeedback();
  const router = useRouter();
  const [reminders, setReminders] = useState<Reminders>(NONE);
  const pending = useRef(new Set<string>());
  const userId = currentUser?.id ?? null;

  useEffect(() => {
    if (loading || !userId) return;
    const controller = new AbortController();
    void fetch(`${ENDPOINT}?campaignId=${encodeURIComponent(campaignId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const body = await response.json() as { data?: { all?: boolean; locationIds?: string[] } };
        setReminders({ all: Boolean(body.data?.all), locationIds: new Set(body.data?.locationIds ?? []) });
      })
      // Without the list the buttons simply start unpressed; a tap still saves correctly.
      .catch(() => {});
    return () => controller.abort();
  }, [campaignId, userId, loading]);
  const shown = userId ? reminders : NONE;

  /** locationId null = every location of the event that has not started yet. */
  const toggle = useCallback(async (locationId: string | null, name?: string) => {
    if (loading) return;
    if (!userId) {
      router.push(`/login?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`);
      return;
    }
    if (locationId && reminders.all) {
      showFeedback("info", t("ui.promotionCampaigns.remindCovered"));
      return;
    }
    const key = locationId ?? "*";
    if (pending.current.has(key)) return;
    const wasOn = locationId ? reminders.locationIds.has(locationId) : reminders.all;
    const apply = (on: boolean) => setReminders((current) => {
      if (!locationId) return { ...current, all: on };
      const locationIds = new Set(current.locationIds);
      if (on) locationIds.add(locationId); else locationIds.delete(locationId);
      return { ...current, locationIds };
    });
    pending.current.add(key);
    apply(!wasOn);
    try {
      const response = await fetch(ENDPOINT, {
        method: wasOn ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId, locationId }),
      });
      if (!response.ok) throw new Error(`reminder_${response.status}`);
      showFeedback("success", wasOn
        ? t("ui.promotionCampaigns.remindRemoved")
        : locationId ? t("ui.promotionCampaigns.remindOneSaved", { name }) : t("ui.promotionCampaigns.remindAllSaved"));
    } catch {
      apply(wasOn);
      showFeedback("error", t("ui.promotionCampaigns.remindFailed"));
    } finally {
      pending.current.delete(key);
    }
  }, [campaignId, loading, reminders, router, showFeedback, t, userId]);

  return { reminders: shown, toggle };
}
