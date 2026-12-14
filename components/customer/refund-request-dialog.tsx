"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, Check, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export type PublicRefundStatus = {
  status: "pending" | "approved" | "processed" | "rejected" | "failed" | "unknown";
  amount: number;
  createdAt: string;
  processedAt: string | null;
};

export function pendingRefundStatus(
  data: { amount?: number | string; created_at?: string } | null | undefined,
  orderTotal: number,
): PublicRefundStatus {
  const amount = Number(data?.amount);
  return {
    status: "pending",
    amount: Number.isFinite(amount) && amount > 0 ? amount : orderTotal,
    createdAt: data?.created_at || new Date().toISOString(),
    processedAt: null,
  };
}

export type RefundRequestItem = {
  qty: number;
  label: string;
};

type RefundRequestDialogProps = {
  open: boolean;
  summary?: string;
  items?: readonly RefundRequestItem[];
  submitting?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (reason: string, reasonCode?: string) => void;
};

const REFUND_REASON_OPTIONS = [
  { value: "schedule_change", key: "ui.orders.refundReasonSchedule" },
  { value: "mistake", key: "ui.orders.refundReasonMistake" },
  { value: "unavailable", key: "ui.orders.refundReasonUnavailable" },
  { value: "dissatisfied", key: "ui.orders.refundReasonDissatisfied" },
  { value: "other", key: "ui.orders.refundReasonOther" },
];

const MAX_REFUND_REASON_LENGTH = 500;

export function formatRefundItemLabel(activityName: string, variantLabel?: string | null): string {
  const name = activityName.trim();
  const variant = variantLabel?.trim() ?? "";
  if (!variant) return name;

  const lowerName = name.toLowerCase();
  const lowerVariant = variant.toLowerCase();
  if (
    lowerName === lowerVariant ||
    lowerName.endsWith(`(${lowerVariant})`) ||
    lowerName.endsWith(` ${lowerVariant}`) ||
    lowerName.endsWith(`-${lowerVariant}`)
  ) {
    return name;
  }
  return `${name} (${variant})`;
}

export function createRefundReasonSubmission(
  reasonType: string,
  customReason: string,
  translate: (key: string) => string,
): { reason: string; reasonCode: string } | null {
  const details = customReason.trim();
  if (reasonType === "other") {
    return details.length >= 5
      ? { reason: details.slice(0, MAX_REFUND_REASON_LENGTH), reasonCode: "other" }
      : null;
  }
  const option = REFUND_REASON_OPTIONS.find((candidate) => candidate.value === reasonType) ?? REFUND_REASON_OPTIONS[0];
  const label = translate(option.key).trim();
  const reason = details.length > 0
    ? `${label}: ${details}`.slice(0, MAX_REFUND_REASON_LENGTH)
    : label.slice(0, MAX_REFUND_REASON_LENGTH);
  return { reason, reasonCode: option.value };
}

export function RefundRequestDialog({
  open,
  summary,
  items = [],
  submitting = false,
  error = null,
  onCancel,
  onConfirm,
}: RefundRequestDialogProps) {
  const { t } = useTranslation("customer");
  const [reasonType, setReasonType] = useState("schedule_change");
  const [customReason, setCustomReason] = useState("");
  const [validationMessage, setValidationMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset form state when a new dialog opens
    setReasonType("schedule_change");
    setCustomReason("");
    setValidationMessage(null);
  }, [open, summary]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !submitting) {
        onCancel();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, submitting, onCancel]);

  if (!open) return null;

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const submission = createRefundReasonSubmission(reasonType, customReason, t);
    if (!submission) {
      setValidationMessage(t("ui.orders.refundDetailsRequired"));
      return;
    }
    setValidationMessage(null);
    onConfirm(submission.reason, submission.reasonCode);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="refund-request-dialog-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onCancel();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4 backdrop-blur-sm animate-in fade-in duration-200"
    >
      <div
        onMouseDown={(event) => event.stopPropagation()}
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-border bg-card p-6 shadow-2xl animate-in zoom-in-95 duration-200 sm:p-7"
      >
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="absolute right-5 top-5 rounded-full p-2 text-muted-foreground transition hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
          aria-label={t("ui.actions.close")}
        >
          <X size={18} />
        </button>

        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-foreground">
            <RotateCcw size={20} />
          </div>
          <div className="pr-6">
            <h2 id="refund-request-dialog-title" className="text-xl font-bold tracking-tight text-foreground">
              {t("ui.orders.requestRefundModalTitle")}
            </h2>
            {summary && <p className="mt-1 text-xs text-muted-foreground">{summary}</p>}
          </div>
        </div>

        {items.length > 0 && (
          <div className="mt-5 rounded-xl border border-border bg-secondary/35 p-3.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t("ui.orders.refundableItems")}
            </p>
            <div className="mt-2 space-y-1">
              {items.map((item, index) => (
                <p key={`${item.label}-${index}`} className="break-words whitespace-normal text-xs font-medium text-foreground">
                  {item.qty}× {item.label}
                </p>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              {t("ui.orders.refundReasonSelect")}
            </p>
            <div className="mt-2 space-y-2">
              {REFUND_REASON_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className={`flex cursor-pointer items-center justify-between rounded-xl border p-3 text-xs font-semibold transition ${
                    reasonType === option.value
                      ? "border-primary bg-primary/5 text-primary ring-1 ring-primary"
                      : "border-border bg-card text-foreground hover:bg-secondary/40"
                  }`}
                >
                  <span>{t(option.key)}</span>
                  <input
                    type="radio"
                    name="refundReason"
                    value={option.value}
                    checked={reasonType === option.value}
                    onChange={() => {
                      setReasonType(option.value);
                      if (validationMessage) setValidationMessage(null);
                    }}
                    className="sr-only"
                  />
                  {reasonType === option.value && <Check size={14} className="text-primary" />}
                </label>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="refund-request-details" className="block text-xs font-bold uppercase tracking-wider text-muted-foreground">
              {t("ui.orders.refundDetailsLabel")}
            </label>
            <textarea
              id="refund-request-details"
              rows={3}
              maxLength={450}
              value={customReason}
              onChange={(event) => {
                setCustomReason(event.target.value);
                if (validationMessage) setValidationMessage(null);
              }}
              placeholder={
                reasonType === "other"
                  ? t("ui.orders.refundDetailsPlaceholder")
                  : t("ui.orders.refundDetailsOptionalPlaceholder")
              }
              className="mt-2 w-full rounded-xl border border-border bg-background p-3 text-xs text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
            {validationMessage && <p role="alert" className="mt-2 text-xs font-medium text-destructive">{validationMessage}</p>}
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
            >
              <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex gap-2.5 rounded-xl border border-border bg-secondary/45 p-3 text-xs text-muted-foreground">
            <AlertCircle size={15} className="mt-0.5 shrink-0 text-primary/70" aria-hidden="true" />
            <p>{t("ui.orders.refundPolicyNotice")}</p>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-border pt-3.5">
            <Button type="button" variant="outline" className="rounded-full" onClick={onCancel} disabled={submitting}>
              {t("ui.actions.cancel")}
            </Button>
            <Button type="submit" disabled={submitting} className="rounded-full bg-primary font-semibold text-primary-foreground hover:bg-primary/90">
              {submitting ? t("ui.states.submitting") : t("ui.orders.submitRefund")}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
