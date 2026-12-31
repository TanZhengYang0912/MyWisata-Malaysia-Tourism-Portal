"use client";

import { FormEvent, useEffect, useState } from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { createClient } from "@/lib/supabase/client";
import { generateStrongPassword, validatePassword } from "@/lib/auth/password-policy";
import { Button } from "@/components/ui/button";
import { PasswordStrengthMeter } from "@/components/shared/password-strength-meter";

export function EmailChangeForm({
  currentEmail,
  onCancel,
  showCurrentEmail = true,
  idPrefix = "profile",
}: {
  currentEmail: string;
  onCancel?: () => void;
  showCurrentEmail?: boolean;
  idPrefix?: string;
}) {
  const supabase = createClient();
  const { t } = useTranslation("auth");
  const { t: tCommon } = useTranslation("common");

  const [newEmail, setNewEmail] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailMessage, setEmailMessage] = useState<string | null>(null);

  async function submitEmail(event: FormEvent) {
    event.preventDefault();
    if (emailBusy) return;
    setEmailError(null);
    setEmailMessage(null);
    const trimmed = newEmail.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setEmailError(t("accountSecurity.emailInvalid"));
      return;
    }
    if (trimmed.toLowerCase() === currentEmail.trim().toLowerCase()) {
      setEmailError(t("accountSecurity.emailSame"));
      return;
    }
    setEmailBusy(true);
    const { error } = await supabase.auth.updateUser({ email: trimmed });
    setEmailBusy(false);
    if (error) {
      setEmailError(error.message || t("accountSecurity.emailUpdateError"));
      return;
    }
    setNewEmail("");
    setEmailMessage(t("accountSecurity.emailConfirmationSent"));
  }

  return (
    <form onSubmit={submitEmail} className="mt-3 space-y-3">
      {emailError && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {emailError}
        </p>
      )}
      {emailMessage && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
          {emailMessage}
        </p>
      )}
      {showCurrentEmail && (
        <div>
          <label htmlFor={`${idPrefix}-current-email`} className="mb-1.5 block text-xs font-medium text-foreground/80">
            {t("accountSecurity.currentEmail")}
          </label>
          <input
            id={`${idPrefix}-current-email`}
            type="email"
            value={currentEmail}
            readOnly
            className="h-11 w-full rounded-lg border border-border bg-muted/40 px-3 text-sm text-muted-foreground"
          />
        </div>
      )}
      <div>
        <label htmlFor={`${idPrefix}-new-email`} className="mb-1.5 block text-xs font-medium text-foreground/80">
          {t("accountSecurity.newEmail")}
        </label>
        <input
          id={`${idPrefix}-new-email`}
          type="email"
          value={newEmail}
          onChange={(event) => {
            setNewEmail(event.target.value);
            setEmailError(null);
          }}
          placeholder={t("accountSecurity.emailPlaceholder")}
          className="h-11 w-full rounded-lg border border-border bg-background px-3 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size={onCancel ? "sm" : "default"} disabled={emailBusy}>
          {emailBusy && <Loader2 size={14} className="mr-1.5 animate-spin" aria-hidden="true" />}
          {t("accountSecurity.sendConfirmation")}
        </Button>
        {onCancel && (
          <Button type="button" variant="outline" size="sm" disabled={emailBusy} onClick={onCancel}>
            {tCommon("actions.cancel")}
          </Button>
        )}
      </div>
    </form>
  );
}

export function AccountSecurityCard({ currentEmail }: { currentEmail: string }) {
  const supabase = createClient();
  const { t } = useTranslation("auth");

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(true);
  const [showConfirm, setShowConfirm] = useState(true);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwMessage, setPwMessage] = useState<string | null>(null);

  useEffect(() => {
    const generated = generateStrongPassword();
    // Auto-generate a fresh strong password on mount so the user can accept or replace it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPassword(generated);
    setConfirm(generated);
  }, []);

  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    if (pwBusy) return;
    setPwError(null);
    setPwMessage(null);
    const validation = validatePassword(password);
    if (!validation.ok) {
      setPwError(t("errors.passwordPolicy"));
      return;
    }
    if (password !== confirm) {
      setPwError(t("errors.passwordMismatch"));
      return;
    }
    setPwBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setPwBusy(false);
    if (error) {
      setPwError(t("passwordReset.updateError"));
      return;
    }
    const nextGenerated = generateStrongPassword();
    setPassword(nextGenerated);
    setConfirm(nextGenerated);
    setPwMessage(t("accountSecurity.passwordUpdated"));
  }

  return (
    <div className="mt-8 space-y-5">
      <section className="rounded-2xl border border-border bg-card p-6">
        <h2 className="text-base font-bold text-foreground">{t("accountSecurity.emailTitle")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("accountSecurity.emailDescription")}
        </p>
        <EmailChangeForm currentEmail={currentEmail} />
      </section>

      <section className="rounded-2xl border border-border bg-card p-6">
        <h2 className="text-base font-bold text-foreground">{t("accountSecurity.passwordTitle")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("accountSecurity.passwordDescription")}
        </p>
        <form onSubmit={submitPassword} className="mt-4 space-y-4">
          {pwError && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
              {pwError}
            </p>
          )}
          {pwMessage && (
            <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
              {pwMessage}
            </p>
          )}
          <div>
            <label htmlFor="profile-new-password" className="mb-1.5 block text-xs font-medium text-foreground/80">
              {t("fields.newPassword")}
            </label>
            <div className="relative">
              <input
                id="profile-new-password"
                type={showPassword ? "text" : "password"}
                required
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setPwError(null);
                }}
                placeholder={t("fields.newPassword")}
                className="h-11 w-full rounded-lg border border-border bg-background pl-3 pr-10 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground"
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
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
            <label htmlFor="profile-confirm-password" className="block text-xs font-medium text-foreground/80">
              {t("fields.confirmPassword")}
            </label>
            <div className="relative">
              <input
                id="profile-confirm-password"
                type={showConfirm ? "text" : "password"}
                required
                value={confirm}
                onChange={(event) => {
                  setConfirm(event.target.value);
                  setPwError(null);
                }}
                placeholder={t("fields.confirmPassword")}
                className="h-11 w-full rounded-lg border border-border bg-background pl-3 pr-10 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <button
                type="button"
                onClick={() => setShowConfirm((value) => !value)}
                className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground"
                aria-label={showConfirm ? "Hide password" : "Show password"}
              >
                {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className="text-xs text-muted-foreground">{t("passwordReset.requirements")}</p>
          </div>
          <Button type="submit" disabled={pwBusy}>
            {pwBusy && <Loader2 size={14} className="mr-1.5 animate-spin" aria-hidden="true" />}
            {pwBusy ? t("passwordReset.saving") : t("passwordReset.update")}
          </Button>
        </form>
      </section>
    </div>
  );
}
