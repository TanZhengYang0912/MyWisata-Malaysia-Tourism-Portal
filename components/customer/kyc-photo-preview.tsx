"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { KycDocumentType } from "@/lib/kyc/document-policy";

/** Local-only preview. No upload, quality verdict, persistence or OCR. */
export function KycPhotoPreview({
  file,
  label,
  documentType,
  confirmed,
  disabled = false,
  onConfirmationChange,
  onReplace,
  onRemove,
  onDropFile,
}: {
  file: File | null;
  label: string;
  documentType: KycDocumentType;
  confirmed: boolean;
  disabled?: boolean;
  onConfirmationChange(confirmed: boolean): void;
  onReplace?: () => void;
  onRemove?: () => void;
  onDropFile?: (file: File | null) => void;
}) {
  const { t } = useTranslation("customer");
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    // The URL is created after mount and belongs to this exact File only.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPreview({ file, url });
    setFailed(false);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (!file) return null;
  return <div className="space-y-2 rounded-xl border border-border bg-card p-3">
    <div className="relative">
      {onRemove && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onRemove()}
          aria-label={t("actions.remove", { ns: "common", defaultValue: "Remove" })}
          title={t("actions.remove", { ns: "common", defaultValue: "Remove" })}
          className="absolute right-2 top-2 z-10 flex size-7 cursor-pointer items-center justify-center rounded-full border border-border bg-card/90 text-foreground shadow-sm backdrop-blur-sm transition-colors hover:border-destructive/60 hover:bg-destructive hover:text-destructive-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => onReplace?.()}
        onDragOver={(event) => {
          if (!disabled && onDropFile) event.preventDefault();
        }}
        onDrop={(event) => {
          if (disabled || !onDropFile) return;
          event.preventDefault();
          const dropped = event.dataTransfer.files?.[0] ?? null;
          if (dropped) onDropFile(dropped);
        }}
        aria-label={`${label} — ${t("ui.kyc.clickChange")}`}
        title={t("ui.kyc.clickChange")}
        className="block w-full cursor-pointer overflow-hidden rounded-lg border border-transparent transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {preview?.file === file && !failed && (
          <>
            {/* Local blobs must never go through an image proxy or optimizer. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview.url} alt={t("ui.kyc.previewAlt", { side: label })} onError={() => setFailed(true)} className="max-h-64 w-full rounded-lg object-contain transition-opacity hover:opacity-90" />
          </>
        )}
      </button>
    </div>
    <p className="text-sm text-muted-foreground">{t("ui.kyc.previewGuidance")}</p>
    <label className={`flex items-start gap-3 rounded-lg border border-border p-3 text-sm transition-colors ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-secondary/30"}`}>
      <input
        type="checkbox"
        checked={confirmed}
        disabled={disabled}
        onChange={(event) => onConfirmationChange(event.currentTarget.checked)}
        className="mt-0.5 h-4 w-4 cursor-pointer accent-primary disabled:cursor-not-allowed"
      />
      <span>{t(documentType === "passport" ? "ui.kyc.confirmPassportFrame" : "ui.kyc.confirmDocumentFrame")}</span>
    </label>
    {failed && <p role="status" className="text-sm text-muted-foreground">{t("ui.kyc.previewUnavailable")}</p>}
  </div>;
}
