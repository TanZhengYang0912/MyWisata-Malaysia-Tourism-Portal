"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AdminConfirmDialog } from "@/components/admin/confirm-dialog";
import { ReviewReasonSelect } from "@/components/admin/review-reason-select";
import { Textarea } from "@/components/ui/textarea";
import { REVIEW_NOTE_MIN_LENGTH, type ReviewReasonCategory } from "@/lib/validation/review-reasons";

export type ReviewDecisionDraft = { note: string; category: ReviewReasonCategory | "" };

type Props = {
  action: "change_requested" | "reject";
  /** Every record the decision applies to, as the reviewer sees it in the queue. */
  names: string[];
  /** The item is a voucher customers can already use, so the decision takes it away from them. */
  isLiveVoucher?: boolean;
  /** The items are changes to listings on sale, which stay as they are after this decision. */
  isListingUpdate?: boolean;
  initialDraft?: ReviewDecisionDraft;
  busy?: boolean;
  onCancel: (draft: ReviewDecisionDraft) => void;
  onConfirm: (draft: ReviewDecisionDraft) => void;
};

/** Mount it per decision; the reason starts from `initialDraft`. */
export function ReviewDecisionDialog({ action, names, isLiveVoucher = false, isListingUpdate = false, initialDraft, busy = false, onCancel, onConfirm }: Props) {
  const { t } = useTranslation("admin");
  const [note, setNote] = useState(initialDraft?.note ?? "");
  const [category, setCategory] = useState(initialDraft?.category ?? "");
  const canConfirm = names.length > 0 && category !== "" && note.trim().length >= REVIEW_NOTE_MIN_LENGTH;

  return (
    <AdminConfirmDialog
      open
      titleIsTranslated
      title={names.length === 1
        ? t(`catalogue.decision.${action}.title`, { name: names[0] })
        : t(`catalogue.decision.${action}.batchTitle`, { count: names.length })}
      description={<p>{t(isLiveVoucher ? "catalogue.decision.liveVoucherImpact" : isListingUpdate ? `catalogue.decision.${action}.updateImpact` : `catalogue.decision.${action}.impact`)}</p>}
      confirmLabel={action === "reject" ? "batchActions.reject" : "batchActions.request_changes"}
      confirmVariant={action === "reject" ? "destructive" : "default"}
      busy={busy}
      confirmDisabled={!canConfirm}
      onCancel={() => onCancel({ note, category })}
      onConfirm={() => onConfirm({ note: note.trim(), category })}
      content={
        <>
          {names.length > 1 && (
            <ul className="mt-3 max-h-32 list-disc space-y-1 overflow-y-auto pl-5 text-sm text-foreground">
              {names.map((name, index) => <li key={index} className="break-words">{name}</li>)}
            </ul>
          )}
          <div className="mt-4"><ReviewReasonSelect value={category} onChange={setCategory} disabled={busy} /></div>
          <label className="mt-4 block text-sm font-medium text-foreground">
            {t("reviewReason.explanation")}
            <Textarea
              className="mt-1.5 max-h-48"
              rows={4}
              maxLength={500}
              value={note}
              disabled={busy}
              aria-describedby="review-decision-hint"
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <p id="review-decision-hint" className="mt-1 text-xs text-muted-foreground">{t("reviewReason.hint")}</p>
        </>
      }
    />
  );
}
