"use client";

import { resolveAppLocale } from "@/lib/i18n/locale";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Buildings2Icon } from "@solar-icons/react/linear/buildings-2";
import { CheckCircleIcon } from "@solar-icons/react/linear/check-circle";
import { LetterIcon } from "@solar-icons/react/linear/letter";
import { ShieldCheckIcon } from "@solar-icons/react/linear/shield-check";
import { ShieldWarningIcon } from "@solar-icons/react/linear/shield-warning";
import { validatePassword } from "@/lib/auth/password-policy";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/components/providers/auth";
import { HumanVerification, useHumanVerification } from "@/components/shared/human-verification";
import { MyLawatanLogo } from "@/components/shared/mylawatan-logo";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { PasswordStrengthMeter } from "@/components/shared/password-strength-meter";
import { useTranslation } from "react-i18next";
import { BRAND_DOMAIN } from "@/lib/i18n/invariant-tokens";
import {
  buildOutletManagerInvitationResumePath,
  shouldAutoAcceptOutletManagerInvitation,
} from "@/lib/vendor/outlet-manager-invitation-resume";
import { requestErrorMessage } from "@/lib/request-error-message";

type Invitation = {
  email: string;
  status: string;
  expiresAt: string;
  vendorName: string;
  outletName: string;
  city: string | null;
  state: string | null;
  currentWorkspaces: string[];
};

async function fetchInvitation(token: string, fallback: string): Promise<Invitation> {
  const response = await fetch(`/api/outlet-manager-invitations/${encodeURIComponent(token)}`, { cache: "no-store" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error?.message || fallback);
  return body.data as Invitation;
}

export default function OutletManagerInvitationPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { refreshUser } = useAuth();
  const { t, i18n } = useTranslation("auth");
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [sessionEmail, setSessionEmail] = useState("");
  const [mode, setMode] = useState<"sign_in" | "register">("sign_in");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [busy, setBusy] = useState(false);
  const human = useHumanVerification("invitation_auth");
  const [loadedToken, setLoadedToken] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const autoAcceptAttempt = useRef<string | null>(null);
  const acceptRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const fullNameId = useId();
  const passwordId = useId();
  const supportEmail = `support@${BRAND_DOMAIN}`;
  const loading = loadedToken !== params.token;

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchInvitation(params.token, tRef.current("outletInvitation.notFound")),
      supabase.auth.getUser(),
    ]).then(([data, auth]) => {
      if (cancelled) return;
      setError("");
      setMessage("");
      setInvitation(data);
      setSessionEmail(auth.data.user?.email?.trim().toLowerCase() ?? "");
      setLoadedAt(Date.now());
      setLoadedToken(params.token);
    }).catch((reason) => {
      if (cancelled) return;
      setInvitation(null);
      setMessage("");
      setError(requestErrorMessage(reason, tRef.current("outletInvitation.notFound")));
      setLoadedToken(params.token);
    });
    return () => { cancelled = true; };
  }, [params.token, supabase]);

  function handleModeChange(nextMode: "sign_in" | "register") {
    if (nextMode === mode) return;
    setMode(nextMode);
    setError("");
    human.reset();
  }

  function hasExpiredNow(current: Invitation | null) {
    if (!current) return false;
    if (current.status !== "pending") return true;
    if (!current.expiresAt) return false;
    const parsedExpiry = Date.parse(current.expiresAt);
    return Number.isFinite(parsedExpiry) && Date.now() >= parsedExpiry;
  }

  async function accept() {
    if (hasExpiredNow(invitation)) {
      setLoadedAt(Date.now());
      setError(t("outletInvitation.inactive"));
      return;
    }
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/outlet-manager-invitations/${encodeURIComponent(params.token)}`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(body.error?.message || t("outletInvitation.acceptError")); return; }
      setMessage(t("outletInvitation.accepted"));
      // Open the outlet they just accepted. If this fails, the portal asks which one.
      await fetch("/api/vendor/workspace", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: `outlet:${body.data?.outlet_id}` }),
      }).catch(() => undefined);
      await refreshUser();
      router.push("/vendor/dashboard");
      router.refresh();
    } catch {
      setError(t("outletInvitation.acceptError"));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    acceptRef.current = accept;
  });

  useEffect(() => {
    if (loading || !invitation || !sessionEmail) return;
    if (!shouldAutoAcceptOutletManagerInvitation(window.location.search, invitation.email, sessionEmail, invitation.currentWorkspaces)) return;

    const attemptKey = `${params.token}:${sessionEmail.trim().toLowerCase()}`;
    if (autoAcceptAttempt.current === attemptKey) return;
    autoAcceptAttempt.current = attemptKey;
    void acceptRef.current();
  }, [invitation, loading, params.token, sessionEmail]);

  async function switchAccount() {
    setBusy(true); setError(""); setMessage("");
    try {
      await supabase.auth.signOut();
      setSessionEmail("");
      human.reset();
      await refreshUser();
    } catch {
      setError(t("staffInvitation.errors.switchAccount"));
    } finally {
      setBusy(false);
    }
  }

  async function authenticate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invitation || busy) return;
    if (hasExpiredNow(invitation)) {
      setLoadedAt(Date.now());
      setError(t("outletInvitation.inactive"));
      return;
    }
    setBusy(true); setError(""); setMessage("");
    let handedOffToAccept = false;
    try {
      if (mode === "register" && !validatePassword(password).ok) {
        setError(t("errors.passwordPolicy"));
        return;
      }
      const captchaToken = human.takeToken();
      if (!captchaToken) {
        setError(t("humanVerification.required"));
        return;
      }
      const result = mode === "sign_in"
        ? await supabase.auth.signInWithPassword({ email: invitation.email, password, options: { captchaToken } })
        : await supabase.auth.signUp({ email: invitation.email, password, options: { captchaToken, emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(buildOutletManagerInvitationResumePath(params.token))}`, data: { full_name: fullName.trim(), preferred_locale: resolveAppLocale({ accountLocale: i18n.resolvedLanguage }) } } });
      if (result.error) {
        human.reset();
        setError(result.error.code === "captcha_failed" ? t("humanVerification.invalid") : result.error.message);
        return;
      }
      if (!result.data.session) {
        human.reset();
        setMessage(t("outletInvitation.accountCreated"));
        return;
      }
      // The invitation was read while signed out. Read it again before anything can accept it: someone
      // who already has a shop or an outlet must first see that, and accept it themselves.
      const current = await fetchInvitation(params.token, t("outletInvitation.notFound"));
      setInvitation(current);
      setSessionEmail(current.email.trim().toLowerCase());
      if (current.currentWorkspaces.length > 0) return;
      handedOffToAccept = true;
      await accept();
    } catch {
      human.reset();
      setError(t("errors.generic"));
    } finally {
      if (!handedOffToAccept) setBusy(false);
    }
  }

  async function resendVerification() {
    if (!invitation || busy) return;
    if (hasExpiredNow(invitation)) {
      setLoadedAt(Date.now());
      setError(t("outletInvitation.inactive"));
      return;
    }
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(t("humanVerification.required")); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      const { error: resendError } = await supabase.auth.resend({
        type: "signup", email: invitation.email,
        options: { captchaToken, emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(buildOutletManagerInvitationResumePath(params.token))}` },
      });
      if (resendError) {
        setError(t("errors.generic"));
      } else {
        setMessage(t("signUp.verificationResent"));
      }
    } catch {
      setError(t("errors.generic"));
    } finally {
      human.reset();
      setBusy(false);
    }
  }

  const normalizedSessionEmail = sessionEmail.trim().toLowerCase();
  const normalizedInvitedEmail = invitation?.email.trim().toLowerCase() ?? "";
  const isExpired = Boolean(
    invitation && (
      invitation.status !== "pending" ||
      (invitation.expiresAt && Number.isFinite(Date.parse(invitation.expiresAt)) && loadedAt > 0 && Date.parse(invitation.expiresAt) <= loadedAt)
    ),
  );
  const isMatchingSession = !normalizedSessionEmail || normalizedSessionEmail === normalizedInvitedEmail;

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
        <div role="status" className="w-full max-w-[480px] rounded-2xl border border-border bg-white px-6 py-10 text-center text-sm text-muted-foreground shadow-[0_1px_2px_rgba(1,0,102,0.04)] dark:bg-card dark:shadow-none">
          {t("outletInvitation.loading")}
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-8 sm:px-6 sm:py-12">
      <div className="w-full max-w-[480px]">
        <Card className="gap-0 overflow-hidden rounded-2xl border-border bg-white shadow-[0_1px_2px_rgba(1,0,102,0.04),0_16px_40px_-18px_rgba(1,0,102,0.12)] dark:bg-card dark:shadow-[0_18px_44px_-18px_rgba(0,0,0,0.45)]">
          <div className="h-[3px] w-full bg-[#FFCC00]" aria-hidden="true" />

          <header className="px-6 pt-7 pb-6 sm:px-8 sm:pt-8">
            <MyLawatanLogo markSize={36} priority />
            <p className="mt-6 text-xs font-medium text-primary">{t("outletInvitation.eyebrow")}</p>
            <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-foreground">{t("outletInvitation.title")}</h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">{t("outletInvitation.description")}</p>
          </header>

          <Separator />

          <div className="space-y-5 px-6 py-6 sm:px-8 sm:py-7">
            {error && (
              <div role="alert" className="rounded-xl border border-destructive/25 bg-destructive/8 px-4 py-3 text-sm leading-5 text-destructive">
                {error}
              </div>
            )}
            {message && (
              <div role="status" className="rounded-xl border border-emerald-600/20 bg-emerald-500/8 px-4 py-3 text-sm leading-5 text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-500/12 dark:text-emerald-300">
                {message}
              </div>
            )}

            {invitation && (
              <section className="rounded-xl border border-border bg-background/80 p-4 dark:bg-muted/40">
                <p className="text-xs font-medium text-muted-foreground">{t("outletInvitation.invitedTo")}</p>
                <div className="mt-2.5 flex items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-white text-primary dark:bg-card" aria-hidden="true">
                    <Buildings2Icon size={18} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-base font-semibold leading-snug text-foreground break-words">{invitation.outletName}</p>
                    <p className="mt-0.5 text-sm leading-5 text-muted-foreground break-words">
                      {invitation.vendorName} · {[invitation.city, invitation.state].filter(Boolean).join(", ") || t("outletInvitation.malaysia")}
                    </p>
                  </div>
                </div>
                <Separator className="my-3.5" />
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <LetterIcon size={14} className="shrink-0" aria-hidden="true" />
                    <span>{t("outletInvitation.emailLabel")}</span>
                  </span>
                  <strong className="font-medium text-foreground break-all">{invitation.email}</strong>
                </div>
              </section>
            )}

            {invitation && (isExpired ? (
              <div className="rounded-xl border border-border bg-muted/60 px-4 py-3.5 text-sm leading-6 text-muted-foreground">
                {t("outletInvitation.inactive")}
              </div>
            ) : normalizedSessionEmail && isMatchingSession ? (
              <div className="space-y-4">
                <p className="text-sm leading-6 text-muted-foreground">
                  {t("outletInvitation.signedInAs")} <strong className="font-medium text-foreground break-all">{normalizedSessionEmail}</strong>.
                </p>
                {invitation.currentWorkspaces.length > 0 && (
                  <p className="text-sm leading-6 text-foreground">
                    {t("outletInvitation.alreadyManage", { names: invitation.currentWorkspaces.join("; "), outlet: invitation.outletName })}
                  </p>
                )}
                <Button type="button" size="lg" onClick={accept} disabled={busy} className="h-11 w-full gap-2">
                  <CheckCircleIcon size={16} aria-hidden="true" />
                  {busy ? t("outletInvitation.accepting") : t("outletInvitation.accept")}
                </Button>
              </div>
            ) : normalizedSessionEmail && !isMatchingSession ? (
              <div role="alert" className="space-y-3.5 rounded-xl border border-amber-500/30 bg-amber-50/80 p-4 text-sm leading-6 text-amber-950 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200">
                <p className="flex items-start gap-2.5">
                  <ShieldWarningIcon size={16} className="mt-1 shrink-0" aria-hidden="true" />
                  <span className="break-words">{t("staffInvitation.wrongAccount", { current: normalizedSessionEmail, invited: invitation.email })}</span>
                </p>
                <Button type="button" variant="outline" size="sm" onClick={switchAccount} disabled={busy} className="h-10 w-full bg-white dark:bg-transparent">
                  {t("staffInvitation.switchAccount")}
                </Button>
              </div>
            ) : (
              <form onSubmit={authenticate} className="space-y-4">
                <div className="grid grid-cols-2 rounded-xl border border-border bg-muted/60 p-1 text-sm">
                  <button
                    type="button"
                    onClick={() => handleModeChange("sign_in")}
                    aria-pressed={mode === "sign_in"}
                    className={`cursor-pointer rounded-lg px-3 py-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
                      mode === "sign_in"
                        ? "bg-white text-foreground shadow-xs dark:bg-card dark:text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t("outletInvitation.haveAccount")}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleModeChange("register")}
                    aria-pressed={mode === "register"}
                    className={`cursor-pointer rounded-lg px-3 py-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
                      mode === "register"
                        ? "bg-white text-foreground shadow-xs dark:bg-card dark:text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t("outletInvitation.createAccount")}
                  </button>
                </div>

                <div className="space-y-3.5">
                  {mode === "register" && (
                    <div className="space-y-1.5">
                      <Label htmlFor={fullNameId} className="text-xs font-medium text-foreground/80">
                        {t("fields.fullName")}
                      </Label>
                      <Input
                        id={fullNameId}
                        required
                        value={fullName}
                        onChange={(event) => setFullName(event.target.value)}
                        placeholder={t("fields.fullName")}
                        aria-label={t("fields.fullName")}
                        className="h-11 rounded-xl border-border bg-white px-3.5 dark:bg-input-background"
                      />
                    </div>
                  )}

                  <div className="relative">
                    <LetterIcon size={15} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input
                      readOnly
                      value={invitation.email}
                      aria-label={t("outletInvitation.emailLabel")}
                      className="h-11 rounded-xl border-border bg-muted/50 pl-10 pr-3.5 text-muted-foreground dark:bg-muted/50"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={passwordId} className="text-xs font-medium text-foreground/80">
                      {t("fields.password")}
                    </Label>
                    <div className="relative">
                      <ShieldCheckIcon size={15} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                      <Input
                        id={passwordId}
                        required
                        type="password"
                        minLength={mode === "register" ? 10 : undefined}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder={mode === "register" ? t("outletInvitation.passwordHint") : t("fields.password")}
                        aria-label={t("fields.password")}
                        className="h-11 rounded-xl border-border bg-white pl-10 pr-3.5 dark:bg-input-background"
                      />
                    </div>
                    {mode === "register" && (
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
                    )}
                  </div>
                </div>

                <HumanVerification {...human} />

                <div className="space-y-2.5 pt-1">
                  <Button type="submit" size="lg" disabled={busy} className="h-11 w-full">
                    {busy ? t("outletInvitation.waiting") : mode === "sign_in" ? t("outletInvitation.signInAndAccept") : t("outletInvitation.createAndAccept")}
                  </Button>
                  <Button type="button" variant="outline" onClick={resendVerification} disabled={busy} className="h-10 w-full">
                    {t("verification.resendCode")}
                  </Button>
                </div>
              </form>
            ))}

            <Separator />

            <p className="text-xs leading-5 text-muted-foreground">{t("outletInvitation.footer")}</p>
          </div>
        </Card>

        <p className="mt-4 px-1 text-xs text-muted-foreground">
          <a href={`mailto:${supportEmail}`} className="underline-offset-2 transition-colors hover:text-foreground hover:underline">
            {supportEmail}
          </a>
        </p>
      </div>
    </main>
  );
}
