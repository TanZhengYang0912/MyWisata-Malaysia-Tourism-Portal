"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Close-account "danger zone", shared by the profile page before and after the profile is complete. */
export function CloseAccountSection() {
  const { t: tCustomer } = useTranslation("customer");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function closeAccount() {
    if (confirmation !== "DELETE") return;
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/account/close", { method: "POST" });
      if (!response.ok) throw new Error(tCommon("errors.generic"));
      router.replace("/login");
    } catch { setError(tCommon("errors.generic")); setBusy(false); }
  }

  return (
    <section className="rounded-2xl border border-destructive/25 bg-destructive/[0.03] p-4 sm:p-6">
      <div className="flex items-center gap-2"><Trash2 size={17} className="text-destructive" /><h2 className="font-bold text-foreground">{tCustomer("ui.profileSections.dangerZone")}</h2></div>
      <p className="mt-2 text-sm text-muted-foreground">{tCustomer("ui.profileSections.closeWarning")}</p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder={tCustomer("ui.profileSections.deletePlaceholder")} aria-label={tCustomer("ui.profileSections.deletePlaceholder")} className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm" />
        <Button variant="destructive" onClick={closeAccount} disabled={busy || confirmation !== "DELETE"}>{tCustomer("ui.profileSections.closeAccount")}</Button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    </section>
  );
}
