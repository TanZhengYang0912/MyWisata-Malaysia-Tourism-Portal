"use client";

import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/shared/status-badge";
import { adminDateLocale } from "@/lib/admin/date";
import { reviewWait } from "@/lib/validation/review-reasons";

/** Time in the review queue. `now` is when the queue was loaded, so rows of one load agree. */
export function ReviewWait({ since, now }: { since: string; now: number }) {
  const { i18n } = useTranslation("admin");
  const { value, unit, overdue } = reviewWait(since, now);
  const text = new Intl.NumberFormat(adminDateLocale(i18n.resolvedLanguage ?? "en"), { style: "unit", unit, unitDisplay: "long" }).format(value);

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={overdue ? "font-semibold text-destructive" : undefined}>{text}</span>
      {overdue && <StatusBadge status="overdue" className="bg-destructive/12 text-destructive" />}
    </span>
  );
}
