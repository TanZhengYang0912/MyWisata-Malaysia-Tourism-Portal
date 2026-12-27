"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { generateStrongPassword, validatePassword } from "@/lib/auth/password-policy";
import { Button } from "@/components/ui/button";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { MyLawatanLogo } from "@/components/shared/mylawatan-logo";
import { PasswordStrengthMeter } from "@/components/shared/password-strength-meter";
import { useTranslation } from "react-i18next";

export default function ResetPasswordPage() {
  const router = useRouter();
  const supabase = createClient();
  const { t } = useTranslation("auth");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(true);
  const [showConfirm, setShowConfirm] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const generated = generateStrongPassword();
    // Pre-fill a fresh client-side strong password on mount so the user can
    // accept it directly or replace it with their own.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPassword(generated);
    setConfirm(generated);
  }, []);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    const validation = validatePassword(password);
    if (!validation.ok) { setError(t("errors.passwordPolicy")); return; }
    if (password !== confirm) { setError(t("errors.passwordMismatch")); return; }
    setBusy(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setBusy(false);
      const samePassword = updateError.code === "same_password" || /different from the old password/i.test(updateError.message);
      setError(samePassword
        ? t("passwordReset.samePasswordError")
        : t("passwordReset.updateError"));
      return;
    }
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    setBusy(false);
    setMessage(t("passwordReset.updated"));
    const returnTo = new URLSearchParams(window.location.search).get("from") === "staff" ? "/staff-login" : "/login";
    timerRef.current = window.setTimeout(() => router.replace(returnTo), 900);
  }

  return (
    <main className="relative mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center px-6 py-12">
      <div className="fixed right-6 top-6 z-10">
        <LanguageSwitcher compact />
      </div>
      <div className="mb-6 flex items-center justify-center">
        <MyLawatanLogo markSize={36} />
      </div>
      <form onSubmit={submit} className="w-full space-y-4 rounded-2xl border border-border bg-card p-6 shadow-sm">
        <h1 className="text-center text-xl font-bold text-foreground">{t("passwordReset.title")}</h1>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {message && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{message}</p>}
        <div className="relative">
          <input
            aria-label={t("fields.newPassword")}
            type={showPassword ? "text" : "password"}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={t("fields.newPassword")}
            className="h-11 w-full rounded-lg border border-border bg-background pl-3 pr-10 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground"
            aria-label={t(showPassword ? "signIn.hidePassword" : "signIn.showPassword")}
          >
            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        <PasswordStrengthMeter
          password={password}
          labels={{
            label: t("passwordStrength.label"),
            empty: t("passwordStrength.empty"),
            weak: t("passwordStrength.weak"),
            medium: t("passwordStrength.medium"),
            strong: t("passwordStrength.strong"),
          }}
        />
        <div className="space-y-1.5">
          <div className="relative">
            <input
              aria-label={t("fields.confirmPassword")}
              type={showConfirm ? "text" : "password"}
              required
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              placeholder={t("fields.confirmPassword")}
              className="h-11 w-full rounded-lg border border-border bg-background pl-3 pr-10 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <button
              type="button"
              onClick={() => setShowConfirm(!showConfirm)}
              className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground"
              aria-label={t(showConfirm ? "signIn.hidePassword" : "signIn.showPassword")}
            >
              {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">{t("passwordReset.requirements")}</p>
        </div>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? t("passwordReset.saving") : t("passwordReset.update")}
        </Button>
      </form>
    </main>
  );
}
