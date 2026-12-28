"use client";

import type { ReactNode } from "react";
import { CheckIcon } from "@solar-icons/react/linear/check";
import { RestartIcon } from "@solar-icons/react/linear/restart";
import { StarsMinimalisticIcon } from "@solar-icons/react/linear/stars-minimalistic";
import { CloseIcon } from "@solar-icons/react/linear/close";
import { useTranslation } from "react-i18next";

interface Props {
  draft?: ReactNode;
  busy?: boolean;
  error?: string | null;
  label?: string;
  buttonLabel?: string;
  compact?: boolean;
  onGenerate: () => void;
  onApply?: () => void;
  onDiscard?: () => void;
}

export default function AiWritingAssistant({
  draft,
  busy = false,
  error,
  label = "AI writing assistant",
  buttonLabel = "Generate with AI",
  compact = false,
  onGenerate,
  onApply,
  onDiscard,
}: Props) {
  const { t } = useTranslation("vendor");
  const resolvedLabel = label === "AI writing assistant" ? t("assistant.title") : label === "AI hero copy" ? t("assistant.heroLabel") : label === "AI listing assistant" ? t("assistant.listingLabel") : label;
  const resolvedButtonLabel = buttonLabel === "Generate with AI" ? t("assistant.generateWithAi") : buttonLabel === "Generate" ? t("assistant.generate") : buttonLabel === "Suggest listing" ? t("assistant.suggestListing") : buttonLabel;
  return (
    <div className={`rounded-xl border border-primary/10 bg-primary/[0.03] dark:border-border dark:bg-secondary/40 ${compact ? "px-3 py-2.5" : "px-4 py-3"}`}>
      <div className="flex flex-col items-stretch gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary dark:bg-primary/20">
              <StarsMinimalisticIcon size={14} aria-hidden="true" />
            </span>
            <span className="truncate">{resolvedLabel}</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{t("assistant.privacy")}</p>
        </div>
        <button
          type="button"
          onClick={onGenerate}
          disabled={busy}
          className="group inline-flex h-9 w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-primary/90 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 motion-reduce:transform-none disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          <StarsMinimalisticIcon size={13} className="transition-transform duration-150 group-hover:scale-110 motion-reduce:transform-none" aria-hidden="true" />
          {busy ? t("assistant.drafting") : resolvedButtonLabel}
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
      {draft && (
        <div className="mt-3 rounded-xl border border-border bg-card p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-primary">{t("assistant.draftPreview")}</p>
          <div className="mt-2 text-sm leading-6 text-foreground">{draft}</div>
          <p className="mt-2 text-xs font-medium text-amber-800 dark:text-amber-300">{t("assistant.factCheck")}</p>
          {(onApply || onDiscard) && <div className="mt-3 flex flex-wrap gap-2">
            {onApply && <button type="button" onClick={onApply} className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-[background-color,transform] duration-150 hover:bg-primary/90 active:scale-[0.97] motion-reduce:transform-none"><CheckIcon size={13} /> {t("assistant.applyDraft")}</button>}
            {onDiscard && <button type="button" onClick={onDiscard} className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-muted px-3.5 text-xs font-semibold text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-muted/80 hover:text-foreground active:scale-[0.97] motion-reduce:transform-none"><CloseIcon size={13} /> {t("assistant.discard")}</button>}
            {onGenerate && <button type="button" onClick={onGenerate} disabled={busy} className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary/10 px-3.5 text-xs font-semibold text-primary transition-[background-color,transform] duration-150 hover:bg-primary/15 active:scale-[0.97] motion-reduce:transform-none disabled:opacity-50"><RestartIcon size={13} /> {t("assistant.regenerate")}</button>}
          </div>}
        </div>
      )}
    </div>
  );
}
