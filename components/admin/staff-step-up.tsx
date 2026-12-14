"use client";

import { useCallback, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { AdminConfirmDialog } from "@/components/admin/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type StaffStepUpRequest = {
  operation: "manage" | "approve" | "retry-payout" | "reconcile-payout" | "fraud-override" | "jit-activate";
  withdrawalId?: string;
  expectedVersion?: string;
  payload?: Record<string, unknown>;
};

const ERROR_KEYS: Record<string, string> = {
  STAFF_STEP_UP_FAILED: "stepUp.failed",
  STAFF_STEP_UP_RATE_LIMITED: "stepUp.rateLimited",
  STAFF_STEP_UP_RETRY_REQUIRED: "stepUp.retryRequired",
  STAFF_JIT_REQUEST_UNAVAILABLE: "stepUp.retryRequired",
};

/** Password + 6-digit code re-check that replaces the passkey tap before money and permission actions. */
export function StaffStepUp({ request, disabled = false, onBusyChange, onVerified }: {
  request: StaffStepUpRequest;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onVerified: (proofId: string | null) => void | Promise<void>;
}) {
  const { t } = useTranslation("admin");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState("");

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (busy || disabled || !secret) return;
    setBusy(true); onBusyChange?.(true); setErrorKey("");
    try {
      const response = await fetch("/api/auth/staff-step-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret, ...request }),
      });
      const body = await response.json().catch(() => null) as { data?: { proofId?: string | null }; error?: { code?: string } } | null;
      if (!response.ok || !body?.data) { setErrorKey(ERROR_KEYS[body?.error?.code ?? ""] ?? "stepUp.unavailable"); return; }
      setSecret("");
      await onVerified(body.data.proofId ?? null);
    } catch {
      setErrorKey("stepUp.unavailable");
    } finally {
      setBusy(false); onBusyChange?.(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
      <div className="min-w-0 sm:w-56">
        <Input type="password" autoComplete="off" value={secret} onChange={(event) => setSecret(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") void submit(); }}
          placeholder={t("stepUp.label")} aria-label={t("stepUp.label")} disabled={busy || disabled} />
        {errorKey && <p role="alert" className="mt-1 text-xs text-destructive">{t(errorKey)}</p>}
      </div>
      <Button type="button" disabled={busy || disabled || !secret} onClick={() => void submit()}>{busy ? t("stepUp.working") : t("stepUp.confirm")}</Button>
    </div>
  );
}

/** Imperative step-up for flows that ask mid-action; resolves null when cancelled. */
export function useStaffStepUp() {
  const { t } = useTranslation("admin");
  const [pending, setPending] = useState<{ request: StaffStepUpRequest; resolve: (result: { proofId: string | null } | null) => void } | null>(null);
  const [busy, setBusy] = useState(false);
  const requestStepUp = useCallback((request: StaffStepUpRequest) =>
    new Promise<{ proofId: string | null } | null>((resolve) => setPending({ request, resolve })), []);
  const cancel = useCallback(() => {
    pending?.resolve(null);
    setPending(null);
  }, [pending]);

  const stepUpDialog = (
    <AdminConfirmDialog
      open={pending != null}
      title={t("stepUp.title")}
      titleIsTranslated
      description={<>{t("stepUp.description")}</>}
      confirmLabel="stepUp.confirm"
      busy={busy}
      onCancel={cancel}
      onConfirm={() => undefined}
      confirmControl={pending && <StaffStepUp request={pending.request} onBusyChange={setBusy} onVerified={(proofId) => { pending.resolve({ proofId }); setPending(null); }} />}
    />
  );
  return { requestStepUp, stepUpDialog };
}
