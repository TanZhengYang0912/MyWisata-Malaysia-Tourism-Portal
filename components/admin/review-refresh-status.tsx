"use client";

import { useTranslation } from "react-i18next";

/** Says when the page last refreshed itself; silent until the first refresh, which only starts after the page has loaded. */
export function ReviewRefreshStatus({ refresh, className }: { refresh: { hasRefreshError: boolean; lastSuccessAt: number | null }; className?: string }) {
  const { t, i18n } = useTranslation("admin");
  const time = refresh.lastSuccessAt ? new Date(refresh.lastSuccessAt).toLocaleTimeString(i18n.language) : null;
  const message = refresh.hasRefreshError ? t("reviewRefresh.stale") : t("dashboard.lastRefreshed");
  return (
    <span role="status" className={className}>
      {refresh.hasRefreshError || time ? [message, time].filter(Boolean).join(" · ") : null}
    </span>
  );
}
