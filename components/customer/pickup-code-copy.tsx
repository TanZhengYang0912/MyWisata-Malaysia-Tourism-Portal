"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";

export function PickupCodeCopy({ code }: { code: string }) {
  const { t } = useTranslation("customer");
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  async function copyCode() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setCopyFailed(false);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  }

  const copyLabel = copied ? t("ui.pickupPasses.codeCopied") : t("ui.pickupPasses.copyCode");

  return (
    <div className="mt-3.5 flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-muted-foreground">{t("ui.pickupPasses.pickupCode")}</span>
      <button
        type="button"
        onClick={() => void copyCode()}
        aria-label={`${copyLabel}: ${code}`}
        title={copyLabel}
        className="group inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border border-slate-200/90 bg-slate-50/90 px-3 text-primary transition-all hover:border-primary/30 hover:bg-white hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 active:scale-[0.98] dark:border-border dark:bg-secondary/60 dark:hover:bg-secondary"
      >
        <code className="select-all whitespace-nowrap font-mono text-xs font-semibold tracking-[0.06em]">{code}</code>
        {copied
          ? <Check size={13} aria-hidden="true" className="text-emerald-600 dark:text-emerald-400" />
          : <Copy size={13} aria-hidden="true" className="text-muted-foreground transition-colors group-hover:text-primary" />}
      </button>
      <span className="sr-only" aria-live="polite">{copied ? t("ui.pickupPasses.codeCopied") : ""}</span>
      {copyFailed && <span role="alert" className="w-full text-xs text-destructive">{t("ui.pickupPasses.copyCodeFailed")}</span>}
    </div>
  );
}
