"use client";

import { resolveAppLocale } from "@/lib/i18n/locale";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { Button } from "@/components/ui/button";
import { PasswordStrengthMeter } from "@/components/shared/password-strength-meter";
import { useTranslation } from "react-i18next";
import { BRAND_NAME } from "@/lib/i18n/invariant-tokens";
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
};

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
  const loading = loadedToken !== params.token;

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch(`/api/outlet-manager-invitations/${encodeURIComponent(params.token)}`).then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error?.message || tRef.current("outletInvitation.notFound"));
        return body.data as Invitation;
      }),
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
    if (!shouldAutoAcceptOutletManagerInvitation(window.location.search, invitation.email, sessionEmail)) return;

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
      setSessionEmail(invitation.email.trim().toLowerCase());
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

  if (loading) return <main className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">{t("outletInvitation.loading")}</main>;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-lg overflow-hidden rounded-3xl border border-border bg-card shadow-[0_18px_60px_rgba(1,0,102,0.12)]">
        <div className="bg-[#010066] px-6 py-8 text-white sm:px-9">
          <div className="flex items-center gap-2 text-sm font-bold"><span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15"><ShieldCheckIcon size={16} /></span> {BRAND_NAME}</div>
          <p className="mt-8 text-xs font-bold uppercase tracking-[0.2em] text-[#FFCC00]">{t("outletInvitation.eyebrow")}</p>
          <h1 className="mt-2 text-3xl font-black">{t("outletInvitation.title")}</h1>
          <p className="mt-3 text-sm leading-6 text-white/75">{t("outletInvitation.description")}</p>
        </div>

        <div className="space-y-5 p-6 sm:p-9">
          {error && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>}
          {message && <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">{message}</div>}

          {invitation && (
            <div className="rounded-2xl border border-primary/15 bg-secondary/50 p-4">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-primary">{t("outletInvitation.invitedTo")}</p>
              <div className="mt-3 flex items-start gap-3"><Buildings2Icon className="mt-0.5 shrink-0 text-primary" size={20} /><div><p className="font-bold text-foreground">{invitation.outletName}</p><p className="mt-1 text-sm text-muted-foreground">{invitation.vendorName} · {[invitation.city, invitation.state].filter(Boolean).join(", ") || t("outletInvitation.malaysia")}</p></div></div>
              <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><LetterIcon size={14} /> {t("outletInvitation.emailLabel")} <strong className="text-foreground">{invitation.email}</strong></p>
            </div>
          )}

          {invitation && (isExpired ? (
            <div className="rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">{t("outletInvitation.inactive")}</div>
          ) : normalizedSessionEmail && isMatchingSession ? (
            <div>
              <p className="text-sm text-muted-foreground">{t("outletInvitation.signedInAs")} <strong className="text-foreground">{normalizedSessionEmail}</strong>.</p>
              <Button type="button" onClick={accept} disabled={busy} className="mt-4 w-full gap-2"><CheckCircleIcon size={16} /> {busy ? t("outletInvitation.accepting") : t("outletInvitation.accept")}</Button>
            </div>
          ) : normalizedSessionEmail && !isMatchingSession ? (
            <div role="alert" className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
              <p className="flex items-start gap-2">
                <ShieldWarningIcon size={16} className="mt-0.5 shrink-0" />
                <span>{t("staffInvitation.wrongAccount", { current: normalizedSessionEmail, invited: invitation.email })}</span>
              </p>
              <Button type="button" variant="outline" size="sm" onClick={switchAccount} disabled={busy} className="w-full">
                {t("staffInvitation.switchAccount")}
              </Button>
            </div>
          ) : (
            <form onSubmit={authenticate} className="space-y-3">
              <HumanVerification {...human} />
              <div className="flex rounded-xl bg-muted p-1 text-sm font-semibold"><button type="button" onClick={() => handleModeChange("sign_in")} className={`flex-1 rounded-lg px-3 py-2 ${mode === "sign_in" ? "bg-card text-primary shadow-sm" : "text-muted-foreground"}`}>{t("outletInvitation.haveAccount")}</button><button type="button" onClick={() => handleModeChange("register")} className={`flex-1 rounded-lg px-3 py-2 ${mode === "register" ? "bg-card text-primary shadow-sm" : "text-muted-foreground"}`}>{t("outletInvitation.createAccount")}</button></div>
              {mode === "register" && <input required value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder={t("fields.fullName")} aria-label={t("fields.fullName")} className="h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary" />}
              <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/50 px-3"><LetterIcon size={15} className="text-muted-foreground" /><input readOnly value={invitation.email} aria-label={t("outletInvitation.emailLabel")} className="h-11 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none" /></div>
              <div className="flex items-center gap-2 rounded-xl border border-border bg-background px-3"><ShieldCheckIcon size={15} className="text-muted-foreground" /><input required type="password" minLength={mode === "register" ? 10 : undefined} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={t("outletInvitation.passwordHint")} aria-label={t("fields.password")} className="h-11 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none" /></div>
              {mode === "register" && <PasswordStrengthMeter password={password} labels={{ label: t("passwordStrength.label"), empty: t("passwordStrength.empty"), weak: t("passwordStrength.weak"), medium: t("passwordStrength.medium"), strong: t("passwordStrength.strong") }} />}
              <Button type="submit" disabled={busy} className="w-full">{busy ? t("outletInvitation.waiting") : mode === "sign_in" ? t("outletInvitation.signInAndAccept") : t("outletInvitation.createAndAccept")}</Button>
              <Button type="button" variant="outline" onClick={resendVerification} disabled={busy} className="w-full">{t("verification.resendCode")}</Button>
            </form>
          ))}

          <p className="text-center text-xs leading-5 text-muted-foreground">{t("outletInvitation.footer")}</p>
        </div>
      </div>
    </main>
  );
}
