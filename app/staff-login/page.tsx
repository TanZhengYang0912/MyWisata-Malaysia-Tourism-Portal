"use client";

import Link from "next/link";
import { Suspense, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { AuthPageShell } from "@/components/shared/auth-page-shell";
import { HumanVerification, useHumanVerification } from "@/components/shared/human-verification";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Mode = "sign_in" | "setup";

function StaffLogin() {
  const { t } = useTranslation("auth");
  const params = useSearchParams();
  const next = params.get("next") ?? undefined;
  const signedOutIdle = params.get("reason") === "idle";
  const human = useHumanVerification("staff_login");
  const [mode, setMode] = useState<Mode>("sign_in");
  const [email, setEmail] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(t("humanVerification.required")); return; }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/staff-sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, secret, captchaToken, mode, ...(next ? { next } : {}) }),
      });
      const body = await response.json().catch(() => null) as { data?: { destination?: string }; error?: { code?: string } } | null;
      const destination = body?.data?.destination;
      if (response.ok && destination?.startsWith("/")) { window.location.assign(destination); return; }
      const code = body?.error?.code;
      setError(t(code === "INVALID_CREDENTIALS" ? "staffLogin.invalid" : code === "HUMAN_VERIFICATION_FAILED" ? "humanVerification.invalid" : code === "RATE_LIMITED" ? "phoneVerification.rateLimited" : "errors.generic"));
    } catch {
      setError(t("errors.generic"));
    }
    setBusy(false);
  }

  function switchMode(nextMode: Mode) {
    setMode(nextMode);
    setSecret("");
    setError("");
  }

  const setup = mode === "setup";
  return (
    <AuthPageShell title={t(setup ? "staffLogin.setupTitle" : "staffLogin.title")} description={t(setup ? "staffLogin.setupDescription" : "staffLogin.description")}>
      <form onSubmit={submit} className="space-y-4" data-staff-login={mode}>
        <Input type="email" required autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder={t("fields.email")} aria-label={t("fields.email")} className="h-11" />
        <Input type="password" required autoComplete={setup ? "current-password" : "off"} value={secret} onChange={(event) => setSecret(event.target.value)} placeholder={t(setup ? "fields.password" : "staffLogin.secret")} aria-label={t(setup ? "fields.password" : "staffLogin.secret")} className="h-11" />
        <HumanVerification {...human} showDescription={false} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!error && signedOutIdle && <p role="status" className="text-sm text-muted-foreground">{t("staffLogin.idleSignedOut")}</p>}
        <Button type="submit" disabled={busy} className="h-11 w-full">{busy ? t("staffLogin.working") : t(setup ? "staffLogin.setupSubmit" : "staffLogin.submit")}</Button>
      </form>
      <button type="button" onClick={() => switchMode(setup ? "sign_in" : "setup")} className="mt-4 w-full text-center text-sm font-semibold text-primary hover:underline">
        {t(setup ? "staffLogin.backToSignIn" : "staffLogin.setupLink")}
      </button>
      <Link href="/login?mode=forgot&from=staff" className="mt-2 block w-full text-center text-sm font-medium text-muted-foreground hover:text-primary hover:underline">
        {t("passwordReset.forgotPassword")}
      </Link>
    </AuthPageShell>
  );
}

export default function StaffLoginPage() {
  return <Suspense><StaffLogin /></Suspense>;
}
