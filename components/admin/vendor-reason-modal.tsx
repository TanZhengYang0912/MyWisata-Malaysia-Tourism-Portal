"use client";

// P4 — Member 4: reason-entry modal for the vendor reject / suspend /
// request_information actions. Replaces the old browser prompt previously used
// to collect their `reason` with a proper textarea plus an optional
// "Draft with AI" button (lib/vendors/action-draft.ts) — same "AI drafts,
// admin edits, admin confirms" shape as AiDraftEmailModal, but for a single
// reason field instead of an email's recipient/subject/body. Confirming here
// only returns the (possibly hand-edited) text to the caller; nothing is
// sent or actioned by this component itself.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { keepFocusInside } from "@/components/admin/confirm-dialog";
import { ReviewReasonSelect } from "@/components/admin/review-reason-select";
import { Textarea } from "@/components/ui/textarea";
import type { VendorStatus } from "@/lib/constants";
import { REVIEW_NOTE_MIN_LENGTH, type ReviewReasonCategory } from "@/lib/validation/review-reasons";

export type VendorReasonAction = "reject" | "suspend" | "request_information";

type Props = {
  open: boolean;
  action: VendorReasonAction | null;
  /** One vendor, or every vendor of a batch. */
  vendors: Array<{ id: string; name: string; status: VendorStatus }>;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: (reason: string, category?: ReviewReasonCategory) => void;
};

const TITLE_KEY: Record<VendorReasonAction, string> = {
  reject: "ui.vendors.reason.rejection",
  suspend: "ui.vendors.reason.suspension",
  request_information: "ui.vendors.reason.informationRequest",
};

export function VendorReasonModal({ open, action, vendors, confirmLabel, onClose, onConfirm }: Props) {
  const { t } = useTranslation("admin");
  const [reason, setReason] = useState("");
  const [category, setCategory] = useState<ReviewReasonCategory | "">("");
  const vendorId = vendors.length === 1 ? vendors[0].id : null;
  const target = vendors.map((vendor) => vendor.id).join(",");
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const draftRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    closeRef.current?.focus();
    return () => { if (opener instanceof HTMLElement) opener.focus(); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReason("");
    setCategory("");
    setDraftError(null);
    setDrafting(false);
    // A draft for one vendor must never land in the reason for another.
    return () => draftRequest.current?.abort();
  }, [open, target, action]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "Tab") keepFocusInside(event, dialogRef.current);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open || !action || !vendors.length) return null;

  async function runDraft() {
    const controller = new AbortController();
    draftRequest.current = controller;
    setDrafting(true);
    setDraftError(null);
    try {
      const res = await fetch(`/api/admin/vendors/${vendorId}/action-draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
        signal: controller.signal,
      });
      const body = (await res.json()) as { data: { reason: string } | null; error: { message: string } | null };
      if (controller.signal.aborted) return;
      if (!res.ok || !body.data) {
        setDraftError(body.error?.message ?? t("ui.vendors.reasonModal.error"));
        return;
      }
      setReason(body.data.reason);
    } catch {
      if (!controller.signal.aborted) setDraftError(t("ui.vendors.reasonModal.error"));
    } finally {
      if (!controller.signal.aborted) setDrafting(false);
    }
  }

  // A suspension is an account action, not a review decision.
  const isReview = action !== "suspend";
  const canConfirm = reason.trim().length >= (isReview ? REVIEW_NOTE_MIN_LENGTH : 5) && (!isReview || category !== "");

  // Only an approved shop gets a deadline; an application that is still pending has nothing to lose.
  const effectKey = action === "suspend" ? "suspendEffect"
    : action === "request_information" && vendors.some((vendor) => vendor.status === "approved") ? "requestEffect" : null;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/45 p-4" role="presentation">
      <div ref={dialogRef} className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-5 shadow-2xl" role="alertdialog" aria-modal="true" aria-labelledby="vendor-reason-modal-title" aria-describedby={effectKey ? "vendor-reason-modal-effect" : undefined}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="vendor-reason-modal-title" className="break-words text-base font-semibold text-foreground">
              {vendorId ? t(TITLE_KEY[action], { name: vendors[0].name }) : t("ui.vendors.batch.confirm", { action: confirmLabel, count: vendors.length })}
            </h2>
            {effectKey && <p id="vendor-reason-modal-effect" className="mt-1 text-sm text-foreground">{t(`ui.vendors.reasonModal.${effectKey}`)}</p>}
            {vendorId && <p className="mt-1 text-xs text-muted-foreground">{t("ui.vendors.reasonModal.advisory")}</p>}
          </div>
          <button ref={closeRef} type="button" aria-label={t("ui.vendors.reasonModal.close")} onClick={onClose} className="inline-flex shrink-0 items-center justify-center rounded-md p-1 max-lg:-mr-2 max-lg:-mt-2 max-lg:size-11 text-muted-foreground hover:bg-secondary">
            <X size={17} />
          </button>
        </div>

        {!vendorId && (
          <ul className="mt-3 max-h-32 list-disc space-y-1 overflow-y-auto pl-5 text-sm text-foreground">
            {vendors.map((vendor) => <li key={vendor.id} className="break-words">{vendor.name}</li>)}
          </ul>
        )}
        {isReview && <div className="mt-4"><ReviewReasonSelect value={category} onChange={setCategory} /></div>}
        <div className="mt-4 space-y-2">
          {vendorId && <div className="flex justify-end">
            <Button type="button" size="sm" variant="outline" className="h-6 gap-1 px-2 text-[0.6875rem] max-lg:h-11" onClick={() => void runDraft()} disabled={drafting}>
              <Sparkles size={11} /> {drafting ? t("ui.vendors.reasonModal.drafting") : t("ui.vendors.reasonModal.draft")}
            </Button>
          </div>}
          <Textarea
            rows={5}
            maxLength={500}
            aria-label={t("reviewReason.explanation")}
            aria-describedby={isReview ? "vendor-reason-hint" : undefined}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={drafting ? t("ui.vendors.reasonModal.drafting") : t("ui.vendors.reasonModal.placeholder")}
          />
          {isReview && <p id="vendor-reason-hint" className="text-xs text-muted-foreground">{t("reviewReason.hint")}</p>}
          {draftError && <p className="text-xs text-destructive">{draftError}</p>}
        </div>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" className="max-lg:min-h-11" onClick={onClose}>{t("ui.vendors.reasonModal.cancel")}</Button>
          <Button className="max-lg:min-h-11" onClick={() => onConfirm(reason.trim(), category || undefined)} disabled={!canConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}
