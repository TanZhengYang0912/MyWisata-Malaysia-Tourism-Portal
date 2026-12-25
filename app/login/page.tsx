"use client";

import { resolveAppLocale } from "@/lib/i18n/locale";
import { FormEvent, Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Trans, useTranslation } from "react-i18next";
import Link from "next/link";
import { Eye, EyeOff, Loader2, ChevronUp, ChevronDown } from "lucide-react";
import { useAuth } from "@/components/providers/auth";
import { createClient } from "@/lib/supabase/client";
import { validatePassword } from "@/lib/auth/password-policy";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";
import { personalTravelDetailsSchema } from "@/lib/validation/travel-details";
import { postLoginPath } from "@/lib/auth/guest-mode";
import { demoAccountRoleCategories, filterDemoAccountsByRole } from "@/lib/auth/demo-account-filter";
import { postLoginDestination } from "@/lib/auth/post-login-destination";
import { getDemoSignInErrorMessage } from "@/lib/auth/demo-signin-error";
import { BRAND_DOMAIN, BRAND_NAME, MY_PASS_BADGE_LABEL } from "@/lib/i18n/invariant-tokens";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { MyLawatanLogo, MyLawatanMark } from "@/components/shared/mylawatan-logo";
import { PasswordStrengthMeter } from "@/components/shared/password-strength-meter";
import { CustomerSiteFooter } from "@/components/customer/customer-site-footer";
import { HumanVerification, useHumanVerification } from "@/components/shared/human-verification";
import { startGoogleSignIn } from "@/lib/auth/google-sign-in";
import type { Role, User } from "@/backend/core/types";

type DemoUser = User & { vendorName?: string; outletName?: string };
type AuthMode = "signin" | "signup" | "verify" | "forgot" | "recover";
type DemoLoadState = "loading" | "ready" | "error";

const FIELD_INPUT_CLASS =
  "h-10 w-full rounded-xl border border-border bg-white/90 px-3.5 text-sm text-foreground shadow-[inset_0_1px_2px_rgba(1,0,102,0.03)] placeholder:text-muted-foreground/70 transition-colors duration-150 hover:border-primary/35 focus:border-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/15 dark:bg-[#1a2236] dark:shadow-none dark:focus:bg-[#1a2236]";

const OTP_INPUT_CLASS =
  "h-11 w-full rounded-xl border border-border bg-white/90 px-4 text-center font-mono text-2xl font-semibold tracking-[0.45em] text-foreground shadow-[inset_0_1px_2px_rgba(1,0,102,0.03)] transition-colors duration-150 focus:border-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/15 dark:bg-[#1a2236] dark:shadow-none dark:focus:bg-[#1a2236]";

const PRIMARY_PILL_CLASS =
  "inline-flex h-10 w-full items-center justify-center rounded-xl bg-[linear-gradient(180deg,#0f1c82_0%,#010066_100%)] px-4 text-sm font-semibold text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_6px_18px_-4px_rgba(1,0,102,0.34)] transition-all duration-200 hover:-translate-y-[0.5px] hover:brightness-105 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.26),0_10px_24px_-4px_rgba(1,0,102,0.42)] active:translate-y-0 active:scale-[0.985] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none motion-reduce:hover:translate-y-0 dark:bg-none dark:bg-primary dark:shadow-none dark:hover:bg-primary/90";

export default function LoginPage() {
  return (
    <Suspense>
      <LoginContent />
    </Suspense>
  );
}

function LoginContent() {
  const { switchUser } = useAuth();
  const { t: tAuth, i18n } = useTranslation("auth");
  const { t: tCommon } = useTranslation("common");
  const { t: tCustomer } = useTranslation("customer");
  const GENERIC_ERROR = tAuth("errors.generic");
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();

  const [users, setUsers] = useState<DemoUser[]>([]);
  const [demoLoadState, setDemoLoadState] = useState<DemoLoadState>("loading");
  const [demoRetryKey, setDemoRetryKey] = useState(0);
  const demoRequestGeneration = useRef(0);
  const [demoDrawerOpen, setDemoDrawerOpen] = useState(false);
  const [roleFilter, setRoleFilter] = useState<Role | null>(null);
  const [mode, setMode] = useState<AuthMode>(() =>
    searchParams.get("mode") === "signup" ? "signup" : "signin",
  );
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [resendReady, setResendReady] = useState(true);
  const human = useHumanVerification("login", { manualRefreshAfterUse: true });

  function startResendCooldown() {
    setResendReady(false);
    window.setTimeout(() => setResendReady(true), 60_000);
  }

  useEffect(() => {
    const queryError = new URLSearchParams(window.location.search).get("error");
    if (queryError === "staff") {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setError(tAuth("signIn.staffAccount"));
    } else if (queryError === "oauth") {
      setError(tAuth("signIn.oauthFailed"));
    } else if (queryError === "link") {
      setError(tAuth("signIn.linkExpired"));
    } else if (queryError) {
      setError(GENERIC_ERROR);
    }
  }, [GENERIC_ERROR, tAuth]);

  useEffect(() => {
    if (process.env.NODE_ENV === "production" || !human.hasVerifiedOnce) return;

    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    const generation = ++demoRequestGeneration.current;
    fetch("/api/auth/demo-users", { signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Demo account lookup failed");
        const payload: unknown = await response.json();
        if (!Array.isArray(payload)) throw new Error("Demo account lookup returned an invalid response");
        return payload as DemoUser[];
      })
      .then((loadedUsers) => {
        if (controller.signal.aborted || generation !== demoRequestGeneration.current) return;
        setUsers(loadedUsers);
        setDemoLoadState("ready");
      })
      .catch(() => {
        if (controller.signal.aborted || generation !== demoRequestGeneration.current) return;
        setUsers([]);
        setDemoLoadState("error");
      });
    return () => controller.abort();
  }, [GENERIC_ERROR, demoRetryKey, human.hasVerifiedOnce]);

  function resetFeedback() {
    setError(null);
    setMessage(null);
  }

  function retryDemoLoad() {
    setDemoLoadState("loading");
    setUsers([]);
    setDemoRetryKey((key) => key + 1);
  }

  function requestedNext() {
    return postLoginPath(new URLSearchParams(window.location.search).get("next"));
  }

  async function pick(user: User) {
    resetFeedback();
    if (busy) return;
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(tAuth("humanVerification.required")); return; }
    setBusy(true);
    try {
      const signedInUser = await switchUser(user.id, user, captchaToken);
      router.push(postLoginDestination(signedInUser?.role ?? user.role, requestedNext(), signedInUser?.staffVerified, signedInUser?.staffPasskeyRequired, signedInUser?.staffMfaRequired));
      router.refresh();
    } catch (error) {
      setError(getDemoSignInErrorMessage(error, tAuth("humanVerification.invalid"), GENERIC_ERROR));
    } finally { setBusy(false); }
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetFeedback();
    if (busy) return;
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(tAuth("humanVerification.required")); return; }
    setBusy(true);
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
      options: { captchaToken },
    });
    if (signInError) {
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      setBusy(false);
      if (signInError.code === "email_not_confirmed") {
        setMode("verify");
        setOtp("");
        setResendReady(true);
        setMessage(tAuth("signIn.verifyEmailMessage"));
        return;
      }
      if (signInError.code === "captcha_failed") { setError(tAuth("humanVerification.invalid")); return; }
      setError(tAuth("signIn.error"));
      return;
    }
    setBusy(false);
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session?.user.email_confirmed_at) {
      setMode("verify");
      setMessage(tAuth("signIn.verifyEmailMessage"));
      startResendCooldown();
      return;
    }
    router.push(`/auth/callback?next=${encodeURIComponent(requestedNext() ?? "/")}`);
    router.refresh();
  }

  async function enterGuestMode() {
    resetFeedback();
    setBusy(true);
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const { error: signOutError } = session
      ? await supabase.auth.signOut({ scope: "local" })
      : { error: null };
    setBusy(false);
    if (signOutError) {
      setError(tCommon("guest.startError"));
      return;
    }
    router.replace("/customer");
    router.refresh();
  }

  async function signUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetFeedback();
    const validation = validatePassword(password);
    if (!validation.ok) {
      setError(tAuth("errors.passwordPolicy"));
      return;
    }
    if (password !== confirmPassword) {
      setError(tAuth("errors.passwordMismatch"));
      return;
    }
    const trimmedDob = dateOfBirth.trim();
    if (trimmedDob && !personalTravelDetailsSchema.shape.dateOfBirth.safeParse(trimmedDob).success) {
      setError(tAuth("errors.invalidDateOfBirth"));
      return;
    }
    if (busy) return;
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(tAuth("humanVerification.required")); return; }
    const next = requestedNext() ?? "/customer";
    setBusy(true);
    const { data, error: signUpError } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        captchaToken,
        data: {
          preferred_locale: resolveAppLocale({ accountLocale: i18n.resolvedLanguage }),
          ...(trimmedDob ? { date_of_birth: trimmedDob } : {}),
        },
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
      },
    });
    setBusy(false);
    if (signUpError) {
      setError(signUpError.code === "captcha_failed" ? tAuth("humanVerification.invalid") : GENERIC_ERROR);
      return;
    }
    if (data.session && data.user?.email_confirmed_at) {
      router.push(`/auth/callback?next=${encodeURIComponent(next)}`);
      router.refresh();
      return;
    }
    setMode("verify");
    startResendCooldown();
    setMessage(tAuth("signUp.verificationSent"));
  }

  async function verifyEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetFeedback();
    if (!/^\d{6}$/.test(otp)) {
      setError(tAuth("verification.invalidCode"));
      return;
    }
    setBusy(true);
    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: otp,
      type: "signup",
    });
    setBusy(false);
    if (verifyError) {
      setError(GENERIC_ERROR);
      return;
    }
    router.push(`/auth/callback?next=${encodeURIComponent(requestedNext() ?? "/customer/explore")}`);
    router.refresh();
  }

  async function resendOtp() {
    if (!resendReady || busy) return;
    resetFeedback();
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(tAuth("humanVerification.required")); return; }
    setBusy(true);
    const { error: resendError } = await supabase.auth.resend({
      type: "signup",
      email: email.trim(),
      options: { captchaToken, emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(requestedNext() ?? "/customer")}` },
    });
    setBusy(false);
    startResendCooldown();
    if (resendError) {
      setError(resendError.code === "captcha_failed" ? tAuth("humanVerification.invalid") : GENERIC_ERROR);
      return;
    }
    setMessage(tAuth("signUp.verificationResent"));
  }

  async function requestReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetFeedback();
    if (busy) return;
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(tAuth("humanVerification.required")); return; }
    setBusy(true);
    const locale = i18n.language === "zh-CN" || i18n.language === "ms" ? i18n.language : "en";
    const response = await fetch("/api/auth/request-reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.trim(), captchaToken, locale }),
    }).catch(() => null);
    setBusy(false);
    if (!response || !response.ok) {
      const payload = await response?.json().catch(() => null) as { error?: { code?: string } } | null;
      const code = payload?.error?.code;
      setError(
        code === "CAPTCHA_INVALID" || code === "captcha_failed"
          ? tAuth("humanVerification.invalid")
          : GENERIC_ERROR,
      );
      return;
    }
    setMessage(tAuth("passwordReset.instructionsSent"));
    setOtp("");
    setMode("recover");
  }

  async function verifyRecoveryCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetFeedback();
    if (!/^\d{6}$/.test(otp)) {
      setError(tAuth("verification.invalidCode"));
      return;
    }
    setBusy(true);
    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: otp,
      type: "recovery",
    });
    setBusy(false);
    if (verifyError) {
      setError(tAuth("passwordReset.invalidCode"));
      return;
    }
    router.push("/reset-password");
    router.refresh();
  }

  async function continueWithGoogle() {
    resetFeedback();
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(tAuth("humanVerification.required")); return; }
    setBusy(true);
    const result = await startGoogleSignIn({ captchaToken, action: "login", next: requestedNext() ?? "/customer/explore" });
    if (result !== "started") {
      setBusy(false);
      setError(result === "captcha" ? tAuth("humanVerification.invalid") : GENERIC_ERROR);
    }
  }

  const title =
    mode === "signup"
      ? tAuth("titles.createAccount")
      : mode === "verify"
        ? tAuth("titles.verifyEmail")
        : mode === "forgot"
          ? tAuth("titles.resetPassword")
          : tAuth("titles.welcomeBack");

  const roleCategories = demoAccountRoleCategories(users);
  const visibleUsers = filterDemoAccountsByRole(users, roleFilter);

  return (
    <div
      data-security-verification-page={!human.hasVerifiedOnce ? "true" : undefined}
      data-login-surface="true"
      className={human.hasVerifiedOnce
        ? "relative flex min-h-dvh w-full flex-col justify-between overflow-x-hidden bg-background bg-[radial-gradient(70%_50%_at_50%_0%,rgba(1,0,102,0.045),transparent_70%),radial-gradient(45%_35%_at_85%_15%,rgba(244,185,0,0.06),transparent_65%)] px-4 pb-6 pt-4 text-foreground dark:bg-[radial-gradient(70%_50%_at_50%_0%,rgba(124,139,255,0.08),transparent_70%)] sm:px-8 sm:pt-5"
        : "flex min-h-dvh w-full flex-col bg-background px-6 text-foreground sm:px-8"}
    >
      {/* Keep <main> and its inner <section> at fixed fiber positions across verification so Turnstile never remounts. */}
      <main
        className={human.hasVerifiedOnce
          ? "mx-auto flex w-full max-w-5xl flex-1 flex-col"
          : "mx-auto w-full max-w-7xl flex-1 pb-10 pt-8 sm:pt-10"}
      >
        <header
          className={human.hasVerifiedOnce
            ? "flex min-h-[44px] w-full items-center justify-between gap-4"
            : "mb-6 flex min-h-[44px] items-center gap-3 sm:mb-12 sm:gap-4"}
        >
          {human.hasVerifiedOnce ? (
            <>
              <MyLawatanLogo markSize={52} priority />
              <div className="w-28 shrink-0 sm:w-[120px]">
                <LanguageSwitcher compact />
              </div>
            </>
          ) : (
            <>
              <MyLawatanMark size={40} title={BRAND_NAME} />
              <span className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">{BRAND_DOMAIN}</span>
            </>
          )}
        </header>

        <Card
          className={human.hasVerifiedOnce
            ? "mw-login-card-enter mx-auto my-auto flex w-full max-w-[440px] flex-col gap-0 rounded-2xl border border-border bg-white/95 p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_1px_3px_rgba(1,0,102,0.04),0_20px_48px_-16px_rgba(1,0,102,0.1)] dark:bg-[#131b2e] dark:shadow-[0_20px_48px_-16px_rgba(0,0,0,0.45)] sm:p-8"
            : "max-w-4xl gap-0 border-0 bg-transparent shadow-none"}
        >
          <section
            aria-hidden={human.hasVerifiedOnce && (mode === "recover" || (!human.needsRefresh && !human.isRechecking)) ? true : undefined}
            className={
              human.hasVerifiedOnce
                ? mode !== "recover" && (human.needsRefresh || human.isRechecking)
                  ? "order-2 mt-5 border-t border-border/70 pt-4"
                  : "order-2 pointer-events-none h-0 overflow-hidden opacity-0"
                : "max-w-4xl"
            }
          >
            <div className="max-w-4xl" hidden={human.hasVerifiedOnce}>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                {tAuth("humanVerification.checking")}
              </h1>
              <p className="mt-3 max-w-4xl text-base leading-7 text-muted-foreground sm:text-xl sm:leading-9">
                {tAuth("humanVerification.entryDescription")}
              </p>
              <div
                className="mt-7 inline-flex min-h-10 items-center text-primary"
                role="status"
                aria-label={tAuth("humanVerification.checking")}
              >
                <Loader2 size={32} strokeWidth={2.2} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              </div>
            </div>
            {/* Visible on every attempt: each sign-in, sign-up or Google start consumes the token and re-runs the check. */}
            <div
              hidden={mode === "recover"}
              className={human.hasVerifiedOnce ? "flex justify-center" : "mt-4"}
            >
              <HumanVerification
                action={human.action}
                resetKey={human.resetKey}
                onToken={human.onToken}
                manualRefreshAfterUse={human.manualRefreshAfterUse}
                needsRefresh={human.needsRefresh}
                reset={human.reset}
                appearance="interaction-only"
                showDescription={false}
              />
            </div>
          </section>

          {human.hasVerifiedOnce && (
            <div className="order-1">
              <div className="mb-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-primary">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#f4b900] shadow-[0_0_0_3px_rgba(244,185,0,0.22)]" aria-hidden="true" />
                    <span>{tAuth("folio.eyebrow")}</span>
                  </p>
                  <span className="font-mono text-[10px] font-medium tracking-[0.16em] text-primary/45" aria-hidden="true">
                    {MY_PASS_BADGE_LABEL}
                  </span>
                </div>
                <h1 className="mt-1.5 font-[family-name:var(--font-display)] text-[26px] font-bold leading-tight tracking-tight text-foreground">
                  {title}
                </h1>
                <svg
                  className="mt-1 block h-2.5 w-24 text-[#f4b900]"
                  viewBox="0 0 228 24"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path
                    className="mw-login-brush-draw"
                    pathLength={1}
                    d="M4 20 C 72 15 146 5 222 7"
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeWidth="6"
                  />
                </svg>
              </div>

              {/* Error & Feedback Messages */}
              {error && (
                <div
                  role="alert"
                  className="mw-login-panel-switch mb-5 rounded-xl bg-destructive/8 px-3.5 py-2.5 text-xs font-medium text-destructive sm:text-sm"
                >
                  {error}
                </div>
              )}
              {message && (
                <div
                  role="status"
                  className="mw-login-panel-switch mb-5 rounded-xl bg-emerald-500/10 px-3.5 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 sm:text-sm"
                >
                  {message}
                </div>
              )}

              {/* Mode: Recover Password Code */}
              {mode === "recover" ? (
                <form onSubmit={verifyRecoveryCode} className="space-y-4">
                  <p className="text-center text-sm leading-relaxed text-neutral-500 dark:text-neutral-400">
                    {tAuth("passwordReset.codeSentTo")}{" "}
                    <strong className="font-semibold text-neutral-900 dark:text-neutral-100">{email}</strong>
                  </p>
                  <input
                    aria-label={tAuth("passwordReset.codeLabel")}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    value={otp}
                    onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    className={OTP_INPUT_CLASS}
                  />
                  <button type="submit" disabled={busy} className={PRIMARY_PILL_CLASS}>
                    {busy ? tCommon("states.processingEllipsis") : tAuth("passwordReset.verifyCode")}
                  </button>
                  <div className="flex flex-col items-center gap-2 pt-1 text-xs sm:text-sm">
                    <button
                      type="button"
                      onClick={() => {
                        resetFeedback();
                        setOtp("");
                        setMode("forgot");
                      }}
                      className="font-medium text-neutral-900 underline-offset-4 hover:underline focus:outline-none dark:text-neutral-100"
                    >
                      {tAuth("passwordReset.requestAnotherCode")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resetFeedback();
                        setMode("signin");
                      }}
                      className="text-neutral-500 transition-colors hover:text-neutral-900 focus:outline-none dark:text-neutral-400 dark:hover:text-neutral-100"
                    >
                      {tAuth("actions.backToSignIn")}
                    </button>
                  </div>
                </form>
              ) : mode === "verify" ? (
                /* Mode: Verify Email */
                <form onSubmit={verifyEmail} className="space-y-4">
                  <p className="text-center text-sm leading-relaxed text-neutral-500 dark:text-neutral-400">
                    {tAuth("verification.codeSentTo")}{" "}
                    <strong className="font-semibold text-neutral-900 dark:text-neutral-100">{email}</strong>
                  </p>
                  <input
                    aria-label={tAuth("verification.codeLabel")}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    value={otp}
                    onChange={(event) =>
                      setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    className={OTP_INPUT_CLASS}
                  />
                  <button type="submit" disabled={busy} className={PRIMARY_PILL_CLASS}>
                    {busy ? tCommon("states.processingEllipsis") : tAuth("verification.verifyEmail")}
                  </button>
                  <div className="flex flex-col items-center gap-2 pt-1 text-xs sm:text-sm">
                    <button
                      type="button"
                      onClick={resendOtp}
                      disabled={busy || !resendReady}
                      className="font-medium text-neutral-900 underline-offset-4 hover:underline focus:outline-none disabled:opacity-50 dark:text-neutral-100"
                    >
                      {tAuth("verification.resendCode")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resetFeedback();
                        setMode("signin");
                      }}
                      className="text-neutral-500 transition-colors hover:text-neutral-900 focus:outline-none dark:text-neutral-400 dark:hover:text-neutral-100"
                    >
                      {tAuth("actions.backToSignIn")}
                    </button>
                  </div>
                </form>
              ) : mode === "forgot" ? (
                /* Mode: Forgot Password */
                <form onSubmit={requestReset} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                      {tAuth("fields.email")}
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder={tAuth("fields.email")}
                      aria-label={tAuth("fields.email")}
                      className={FIELD_INPUT_CLASS}
                    />
                  </div>
                  <button type="submit" disabled={busy} className={PRIMARY_PILL_CLASS}>
                    {busy ? (
                      <span className="inline-flex items-center justify-center gap-2">
                        <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                        <span>{tCommon("states.processingEllipsis")}</span>
                      </span>
                    ) : (
                      tAuth("passwordReset.sendInstructions")
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetFeedback();
                      setMode("signin");
                    }}
                    className="w-full pt-1 text-center text-xs font-medium text-neutral-500 transition-colors hover:text-neutral-900 focus:outline-none dark:text-neutral-400 dark:hover:text-neutral-100 sm:text-sm"
                  >
                    {tAuth("actions.backToSignIn")}
                  </button>
                </form>
              ) : (
                /* Mode: Sign In or Sign Up */
                <div className="space-y-4">
                  <div className="relative grid grid-cols-2 border-b border-border">
                    <button
                      type="button"
                      onClick={() => {
                        resetFeedback();
                        setMode("signin");
                      }}
                      className={`pb-2.5 text-center text-sm font-semibold transition-colors duration-200 focus:outline-none ${
                        mode === "signin"
                          ? "text-primary"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {tCommon("account.signIn")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resetFeedback();
                        setMode("signup");
                      }}
                      className={`pb-2.5 text-center text-sm font-semibold transition-colors duration-200 focus:outline-none ${
                        mode === "signup"
                          ? "text-primary"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {tCommon("account.createAccount")}
                    </button>
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute -bottom-px left-0 h-[2px] w-1/2 rounded-full bg-primary transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                        mode === "signup" ? "translate-x-full" : "translate-x-0"
                      }`}
                    />
                  </div>

                  <form
                    key={mode}
                    onSubmit={mode === "signup" ? signUp : signIn}
                    className="mw-login-panel-switch space-y-3.5"
                  >
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground/75">
                        {tAuth("fields.email")}
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        placeholder={tAuth("fields.email")}
                        aria-label={tAuth("fields.email")}
                        className={FIELD_INPUT_CLASS}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-medium text-foreground/75">
                          {tAuth("fields.password")}
                        </label>
                        {mode === "signin" && (
                          <button
                            type="button"
                            onClick={() => {
                              resetFeedback();
                              setMode("forgot");
                            }}
                            className="text-xs font-medium text-primary/80 underline-offset-4 transition-colors hover:text-primary hover:underline focus:outline-none"
                          >
                            {tAuth("passwordReset.forgotPassword")}
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          type={showPassword ? "text" : "password"}
                          required
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          placeholder={tAuth("fields.password")}
                          aria-label={tAuth("fields.password")}
                          className={`${FIELD_INPUT_CLASS} pr-10`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground transition-all hover:text-foreground active:scale-90 focus:outline-none"
                          aria-label={tAuth(showPassword ? "signIn.hidePassword" : "signIn.showPassword")}
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                      {mode === "signup" && (
                        <PasswordStrengthMeter
                          password={password}
                          labels={{
                            label: tAuth("passwordStrength.label"),
                            empty: tAuth("passwordStrength.empty"),
                            weak: tAuth("passwordStrength.weak"),
                            medium: tAuth("passwordStrength.medium"),
                            strong: tAuth("passwordStrength.strong"),
                          }}
                        />
                      )}
                    </div>

                    {mode === "signup" && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-foreground/75">
                          {tAuth("fields.confirmPassword")}
                        </label>
                        <div className="relative">
                          <input
                            type={showConfirmPassword ? "text" : "password"}
                            required
                            value={confirmPassword}
                            onChange={(event) => setConfirmPassword(event.target.value)}
                            placeholder={tAuth("fields.confirmPassword")}
                            aria-label={tAuth("fields.confirmPassword")}
                            className={`${FIELD_INPUT_CLASS} pr-10`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                            className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground transition-all hover:text-foreground active:scale-90 focus:outline-none"
                            aria-label={tAuth(showConfirmPassword ? "signIn.hidePassword" : "signIn.showPassword")}
                          >
                            {showConfirmPassword ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                        <p className="text-[11px] leading-relaxed text-neutral-400 dark:text-neutral-500">
                          {tAuth("passwordReset.requirements")}
                        </p>
                        <div className="space-y-1.5 pt-1">
                          <label
                            htmlFor="signup-dob"
                            className="block text-xs font-medium text-foreground/75"
                          >
                            {tAuth("fields.dateOfBirthOptional")}
                          </label>
                          <input
                            id="signup-dob"
                            type="date"
                            min="1900-01-01"
                            max={getMalaysiaDateInputValue()}
                            value={dateOfBirth}
                            onChange={(event) => {
                              setDateOfBirth(event.target.value);
                              setError(null);
                            }}
                            aria-label={tAuth("fields.dateOfBirthOptional")}
                            className={FIELD_INPUT_CLASS}
                          />
                        </div>
                      </div>
                    )}

                    <button type="submit" disabled={busy} className={`${PRIMARY_PILL_CLASS} mt-1`}>
                      {busy
                        ? tCommon("states.processingEllipsis")
                        : mode === "signup"
                          ? tCommon("account.createAccount")
                          : tCommon("account.signIn")}
                    </button>
                  </form>

                  <div className="flex items-center gap-3">
                    <div className="h-px flex-1 bg-border" />
                    <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      {tAuth("actions.or")}
                    </span>
                    <div className="h-px flex-1 bg-border" />
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={continueWithGoogle}
                    className="inline-flex h-10 w-full items-center justify-center gap-2.5 rounded-xl border border-border bg-white/90 px-4 text-sm font-medium text-foreground shadow-[0_1px_2px_rgba(1,0,102,0.04)] transition-all duration-150 hover:border-primary/25 hover:bg-[#f7faff] active:scale-[0.985] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none dark:bg-[#1a2236] dark:shadow-none dark:hover:bg-[#222c45]"
                  >
                    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                      />
                    </svg>
                    <span>{tAuth("actions.continueWithGoogle")}</span>
                  </button>

                  {/* Someone who bought without an account ends up here when looking for the order. */}
                  {searchParams.get("next")?.startsWith("/customer/orders") && (
                    <Link href="/customer/orders/access" className="block text-center text-sm font-medium text-primary underline-offset-4 hover:underline">
                      {tCustomer("guestCheckout.accessTitle")}
                    </Link>
                  )}

                  <button
                    type="button"
                    onClick={enterGuestMode}
                    disabled={busy}
                    className="inline-flex h-9 w-full items-center justify-center rounded-xl text-sm font-medium text-primary/80 transition-all duration-150 hover:bg-secondary/60 hover:text-primary active:scale-[0.985] focus:outline-none disabled:cursor-wait disabled:opacity-60 motion-reduce:transition-none"
                  >
                    {tCommon("guest.continue")}
                  </button>

                  {/* Shown before any account is created or used, password or Google. */}
                  <p data-legal-agreement className="text-center text-xs leading-5 text-muted-foreground">
                    <Trans
                      t={tAuth}
                      i18nKey="legal.agreement"
                      components={{
                        terms: <Link href="/legal/terms" target="_blank" rel="noopener" className="font-medium text-foreground underline underline-offset-2 hover:text-primary" />,
                        privacy: <Link href="/legal/privacy" target="_blank" rel="noopener" className="font-medium text-foreground underline underline-offset-2 hover:text-primary" />,
                      }}
                    />
                  </p>
                </div>
              )}
            </div>
          )}
        </Card>
      </main>

      {human.hasVerifiedOnce && <CustomerSiteFooter variant="slim" />}

      {/* Demo accounts are local development tools, tucked into a quiet collapsible drawer. */}
      {human.hasVerifiedOnce && process.env.NODE_ENV !== "production" && (
        <aside className="fixed right-4 bottom-4 z-30 flex flex-col items-end">
          {demoDrawerOpen && (
            <div className="mw-login-drawer-in mb-2.5 w-[min(360px,calc(100vw-2rem))] rounded-3xl border border-neutral-200/90 bg-white/95 p-4 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.16)] backdrop-blur-xl dark:border-white/10 dark:bg-[#141417]/95">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="flex h-2 w-2 rounded-full bg-emerald-500" />
                  <p className="text-xs font-semibold uppercase tracking-wider text-neutral-900 dark:text-neutral-100">
                    {tAuth("demo.title")}
                  </p>
                </div>
                <Badge variant="secondary" className="rounded-full text-[10px] font-medium">
                  {tAuth("demo.quickEntry")}
                </Badge>
              </div>

              {roleCategories.length > 1 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRoleFilter(null)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      roleFilter === null
                        ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-950"
                        : "border border-neutral-200 bg-white text-neutral-500 hover:text-neutral-900 dark:border-white/10 dark:bg-white/5 dark:text-neutral-400"
                    }`}
                  >
                    {tCommon("filters.all")}
                  </button>
                  {roleCategories.map((role) => (
                    <button
                      key={role}
                      type="button"
                      onClick={() => setRoleFilter(role)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        roleFilter === role
                          ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-950"
                          : "border border-neutral-200 bg-white text-neutral-500 hover:text-neutral-900 dark:border-white/10 dark:bg-white/5 dark:text-neutral-400"
                      }`}
                    >
                      {tAuth(`roles.${role}`)}
                    </button>
                  ))}
                </div>
              )}

              <div className="thin-scrollbar mt-3 max-h-[340px] space-y-1.5 overflow-y-auto pr-0.5">
                {demoLoadState === "loading" && (
                  <p role="status" className="rounded-2xl bg-neutral-100 px-3 py-2 text-xs text-neutral-500 dark:bg-white/5 dark:text-neutral-400">
                    {tAuth("demo.loading")}
                  </p>
                )}
                {demoLoadState === "error" && (
                  <div role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                    <p>{tAuth("errors.demoLoad")}</p>
                    <Button type="button" variant="outline" size="sm" className="mt-2" onClick={retryDemoLoad}>
                      {tAuth("demo.retry")}
                    </Button>
                  </div>
                )}
                {demoLoadState === "ready" && users.length === 0 && (
                  <p className="rounded-2xl bg-neutral-100 px-3 py-2 text-xs text-neutral-500 dark:bg-white/5 dark:text-neutral-400">
                    {tAuth("demo.empty")}
                  </p>
                )}
                {visibleUsers.map((user) => (
                  <button
                    key={user.id}
                    type="button"
                    onClick={() => pick(user)}
                    className="group flex w-full items-center gap-2.5 rounded-2xl border border-neutral-200/70 bg-neutral-50/70 p-2 text-left transition-colors hover:bg-neutral-100 focus:outline-none dark:border-white/10 dark:bg-white/[0.03] dark:hover:bg-white/[0.07]"
                  >
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-neutral-200/80 text-xs font-semibold text-neutral-700 dark:bg-white/10 dark:text-neutral-200">
                      {user.avatarInitial}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-neutral-900 dark:text-neutral-100">
                        {user.name}
                      </p>
                      <p className="truncate text-[10px] text-neutral-500 dark:text-neutral-400">
                        {user.vendorName || user.outletName || user.email}
                      </p>
                    </div>
                    <Badge variant="outline" className="shrink-0 rounded-full text-[10px] font-medium text-neutral-500 dark:text-neutral-400">
                      {tAuth(`roles.${user.role}`)}
                    </Badge>
                  </button>
                ))}
              </div>

              <p className="mt-2.5 text-center text-[10px] text-neutral-400 dark:text-neutral-500">
                {tAuth("demo.disclaimer")}
              </p>
            </div>
          )}

          <button
            type="button"
            aria-expanded={demoDrawerOpen}
            onClick={() => setDemoDrawerOpen((open) => !open)}
            className="inline-flex items-center gap-2 rounded-full border border-neutral-200 bg-white/95 px-3.5 py-2 text-xs font-medium text-neutral-800 shadow-sm backdrop-blur-md transition-colors hover:bg-neutral-50 dark:border-white/12 dark:bg-[#141417]/95 dark:text-neutral-100"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
            <span>{tAuth("demo.title")}</span>
            {demoDrawerOpen ? (
              <ChevronDown className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
            )}
          </button>
        </aside>
      )}

      {!human.hasVerifiedOnce && (
        <footer className="w-full border-t border-border px-6 py-5 text-center text-sm text-muted-foreground sm:px-8">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-1">
            <Link href="/legal/privacy" className="text-primary underline underline-offset-4 hover:text-primary/80">
              {tCustomer("legal.nav.privacy")}
            </Link>
          </div>
        </footer>
      )}
    </div>
  );
}
