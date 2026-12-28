"use client";

import { useTranslation } from "react-i18next";
import { REVIEW_REASON_CATEGORIES, type ReviewReasonCategory } from "@/lib/validation/review-reasons";

type Props = {
  value: ReviewReasonCategory | "";
  onChange: (value: ReviewReasonCategory | "") => void;
  disabled?: boolean;
};

export function ReviewReasonSelect({ value, onChange, disabled }: Props) {
  const { t } = useTranslation("admin");
  const { t: tCommon } = useTranslation("common");

  return (
    <label className="block text-sm font-medium text-foreground">
      {t("reviewReason.category")}
      <select
        value={value}
        required
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as ReviewReasonCategory | "")}
        className="mt-1.5 h-11 w-full rounded-xl border border-border bg-background px-3 text-sm font-normal"
      >
        <option value="">{t("reviewReason.select")}</option>
        {REVIEW_REASON_CATEGORIES.map((category) => (
          <option key={category} value={category}>{tCommon(`reviewReasons.${category}`)}</option>
        ))}
      </select>
    </label>
  );
}
