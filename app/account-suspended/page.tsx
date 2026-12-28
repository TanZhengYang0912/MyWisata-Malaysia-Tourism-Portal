"use client";

import Link from "next/link";
import { useAuth } from "@/components/providers/auth";
import { useTranslation } from "react-i18next";
import { SuspensionAppealForm } from "@/components/shared/suspension-appeal-form";

export default function AccountSuspendedPage() {
  const { currentUser } = useAuth();
  const { t } = useTranslation("customer");

  async function submitAppeal(body: string): Promise<string> {
    const response = await fetch("/api/account-suspended/appeal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.data?.id) throw new Error(result.error?.message ?? t("accountLifecycle.suspended.submitError"));
    return result.data.id;
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-background px-6 py-10">
      <section className="w-full max-w-md rounded-2xl border border-border bg-card p-7 shadow-sm">
        <h1 className="text-2xl font-bold text-foreground">{t("accountLifecycle.suspended.title")}</h1>
        <p className="mt-3 text-sm text-muted-foreground text-center">
          {currentUser?.email ? `${currentUser.email} ${t("accountLifecycle.suspended.statusSuffix")}` : t("accountLifecycle.suspended.status")} {t("accountLifecycle.suspended.contact")}
        </p>
        <SuspensionAppealForm onSubmit={submitAppeal} ticketId={null} />
        <Link href="/customer/support" className="mt-5 block text-center text-xs font-semibold text-muted-foreground hover:text-primary">{t("accountLifecycle.suspended.viewTickets")}</Link>
      </section>
    </main>
  );
}
