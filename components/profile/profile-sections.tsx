"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { CheckCircle2, ChevronRight, KeyRound, Loader2, LogOut, MessageCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { validatePassword } from "@/lib/auth/password-policy";
import { PasswordStrengthMeter } from "@/components/shared/password-strength-meter";
import { HumanVerification, useHumanVerification } from "@/components/shared/human-verification";
import { useOtpResend } from "@/components/shared/use-otp-resend";
import { phoneOtpFeedbackKey } from "@/lib/phone/otp-feedback";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/providers/auth";
import { useSupportChat } from "@/components/providers/support-chat";
import type { ProfileSummary } from "@/backend/core/types";
import { InternationalPhoneInput } from "@/components/profile/international-phone-input";
import { parseInternationalPhone } from "@/lib/phone/international";
import { getOptionalDiscoveryCategoryLabelKey } from "@/lib/customer/discovery-categories";
import { BUDGET_RANGES, MOBILITY_NEEDS } from "@/backend/domains/preferences";
import { CustomerPageHeader, CustomerPageShell } from "@/components/customer/customer-page-shell";
import { bioSchema, identitySchema } from "@/lib/validation/profile-schemas";
import { bioErrorKey } from "@/lib/profile/bio-error-key";
import { PROFILE_BIO_MIN_LENGTH as MIN_BIO_LENGTH, PROFILE_BIO_MAX_LENGTH as MAX_BIO_LENGTH, LEGACY_PROFILE_BIO_MAX_LENGTH, unicodeCharLength } from "@/lib/verification/eligibility";
import { ProfileLocationFields } from "@/components/profile/profile-location-fields";
import { ProfilePhotoPicker } from "@/components/profile/profile-photo-picker";
import { AVATAR_MAX_BYTES, formatAvatarFileSize } from "@/lib/profile/avatar-validation";
import { uploadProfileAvatar } from "@/lib/profile/avatar-upload-client";

import { PersonalTravelDetailsPanel } from "@/components/profile/personal-travel-details";
import { SavedTravellers } from "@/components/profile/saved-travellers";
import { requestErrorMessage } from "@/lib/request-error-message";
import { CloseAccountSection } from "@/components/profile/close-account-section";
import { EmailChangeForm } from "@/components/customer/account-security-card";

type SectionId = "personal" | "contact";

function preferenceLabelKey(options: ReadonlyArray<{ value: string; labelKey: string }>, value: string | null | undefined) {
  return options.find((option) => option.value === value)?.labelKey;
}

function SectionCard({ id, title, description, children }: { id?: string; title: string; description?: string; children: React.ReactNode }) {
  return <section id={id} className="scroll-mt-24 rounded-2xl border border-border bg-card p-4 sm:p-6"><div className="mb-4"><h2 className="font-bold text-foreground">{title}</h2>{description && <p className="mt-1 text-xs text-muted-foreground">{description}</p>}</div>{children}</section>;
}

function StatusBadge({ label, good = false }: { label: string; good?: boolean }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${good ? "bg-primary/10 text-primary" : "bg-secondary text-muted-foreground"}`}>{good && <CheckCircle2 size={12} />}{label}</span>;
}

export function ProfileSections({ shellClassName, showHeader = true, wide = false }: { shellClassName?: string; showHeader?: boolean; wide?: boolean } = {}) {
  const { currentUser, refreshUser } = useAuth();
  const { selectChat } = useSupportChat();
  const { t: tCommon } = useTranslation("common");
  const { t: tCustomer } = useTranslation("customer");
  const { t: tAuth } = useTranslation("auth");
  const human = useHumanVerification("phone_send");
  const resend = useOtpResend();
  const router = useRouter();
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [summary, setSummary] = useState<ProfileSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<SectionId | null>(null);
  const [busy, setBusy] = useState(false);
  const [fullName, setFullName] = useState("");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState("");
  const [cityId, setCityId] = useState<string | null>(null);
  const [countryCode, setCountryCode] = useState<string | null>(null);
  const [bio, setBio] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneCode, setPhoneCode] = useState("");
  const [phonePhase, setPhonePhase] = useState<"enter" | "verify">("enter");
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [changingPassword, setChangingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [changingEmail, setChangingEmail] = useState(false);

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    setPasswordError(null);
    setPasswordNotice(null);
    const validation = validatePassword(newPassword);
    if (!validation.ok) {
      setPasswordError(tAuth("errors.passwordPolicy"));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(tAuth("errors.passwordMismatch"));
      return;
    }
    const accountEmail = summary?.email || currentUser?.email;
    if (!currentPassword || !accountEmail) {
      setPasswordError(tCustomer("ui.profileSecurity.wrongCurrentPassword"));
      return;
    }
    setPasswordBusy(true);
    try {
      const supabase = createClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: accountEmail, password: currentPassword });
      if (signInError) {
        setPasswordError(tCustomer("ui.profileSecurity.wrongCurrentPassword"));
        return;
      }
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) {
        setPasswordError(tAuth("passwordReset.updateError"));
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setChangingPassword(false);
      setPasswordNotice(tCustomer("ui.profileSecurity.passwordUpdated"));
    } finally {
      setPasswordBusy(false);
    }
  }

  async function signOut() {
    setSigningOut(true);
    try {
      const { error: signOutError } = await createClient().auth.signOut();
      if (signOutError) {
        setError(tCommon("errors.generic"));
        return;
      }
      router.replace("/login");
    } finally {
      setSigningOut(false);
    }
  }
  const canKeepSavedBio = bio.trim() === (summary?.bio ?? "").trim()
    && Boolean(summary?.verification?.completedSteps.includes("bio"));
  const invalidBio = !canKeepSavedBio && !bioSchema.safeParse({ bio }).success;
  const hasLegacyBio = canKeepSavedBio && unicodeCharLength(bio.trim()) > MAX_BIO_LENGTH;

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/profile/me", { cache: "no-store" });
      const body = await response.json() as { data?: ProfileSummary; error?: string };
      if (!response.ok || !body.data) throw new Error(tCommon("errors.generic"));
      const next = body.data;
      setSummary(next);
      setFullName(next.fullName ?? ""); setCity(next.city ?? ""); setCountry(next.country ?? "Malaysia"); setCityId(next.cityId); setCountryCode(next.countryCode); setBio(next.bio ?? ""); setPhone(next.phone ?? "");
      setError(null);
    } catch { setError(tCommon("errors.generic")); }
    finally { setLoading(false); }
  }, [tCommon]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void loadProfile(); }, [loadProfile]);
  useEffect(() => () => { if (avatarPreview) URL.revokeObjectURL(avatarPreview); }, [avatarPreview]);

  async function savePersonal() {
    const identity = identitySchema.safeParse({ fullName, city, country, cityId, countryCode });
    if (!identity.success) {
      const firstPath = identity.error.issues[0]?.path[0];
      setError(
        firstPath === "city" || firstPath === "country"
          ? tCustomer("ui.profileWizard.cityValidation")
          : tCustomer("ui.profileWizard.fullNameValidation"),
      );
      return;
    }
    const profileBio = bioSchema.safeParse({ bio });
    if (!canKeepSavedBio && !profileBio.success) {
      setError(tCustomer("ui.profileWizard.bioValidation", { min: MIN_BIO_LENGTH, max: MAX_BIO_LENGTH }));
      return;
    }
    const identityChanged = !summary || identity.data.fullName !== (summary.fullName ?? "")
      || identity.data.city !== (summary.city ?? "") || identity.data.country !== (summary.country ?? "")
      || (identity.data.cityId ?? null) !== (summary.cityId ?? null)
      || (identity.data.countryCode ?? null) !== (summary.countryCode ?? null);
    const bioChanged = !canKeepSavedBio && profileBio.success
      && profileBio.data.bio !== (summary?.bio ?? "").trim();
    if (!identityChanged && !bioChanged) { setEditing(null); setError(null); return; }
    setBusy(true); setError(null);
    let identitySaved = false;
    try {
      let changed = false;
      if (identityChanged) {
        const response = await fetch("/api/profile/identity", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(identity.data) });
        if (!response.ok) throw new Error(tCustomer("ui.profileWizard.saveDetailsFailed"));
        const result = await response.json().catch(() => null) as { data?: { changed?: boolean } } | null;
        identitySaved = true;
        changed ||= result?.data?.changed !== false;
      }
      if (bioChanged && profileBio.success) {
        const bioResponse = await fetch("/api/profile/bio", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profileBio.data) });
        if (!bioResponse.ok) {
          if (identitySaved) await Promise.all([loadProfile(), refreshUser()]);
          const body = await bioResponse.json().catch(() => ({}));
          const reasonKey = bioErrorKey(body.error?.code);
          throw new Error(
            body.error?.code === "PERSONAL_DATA_REMOVE"
              ? tCustomer("ui.profileWizard.personalSaveBioPrivacyBlocked")
              : reasonKey
                ? tCustomer(reasonKey)
              : identitySaved
                ? tCustomer("ui.profileWizard.personalSavePartialFailed")
                : tCustomer("ui.profileWizard.saveDetailsFailed"),
          );
        }
        const result = await bioResponse.json().catch(() => null) as { data?: { changed?: boolean } } | null;
        changed ||= result?.data?.changed !== false;
      }
      if (changed) await Promise.all([loadProfile(), refreshUser()]);
      setEditing(null);
    } catch (cause) { setError(requestErrorMessage(cause, tCustomer("ui.profileWizard.saveDetailsFailed"))); }
    finally { setBusy(false); }
  }

  async function sendPhoneOtp() {
    if (busy || resend.seconds > 0) return;
    const parsedPhone = parseInternationalPhone(phone);
    if (!parsedPhone.ok) { setError(tCustomer("ui.profileWizard.invalidPhone")); return; }
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(tAuth("humanVerification.required")); return; }
    setPhone(parsedPhone.e164);
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/phone/send-otp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: parsedPhone.e164, captchaToken }) });
      if (!response.ok) { setError(tAuth(await phoneOtpFeedbackKey(response, "send"))); return; }
      resend.start();
      setPhoneCode("");
      setPhonePhase("verify");
    } catch { setError(tAuth("humanVerification.unavailable")); }
    finally { setBusy(false); }
  }

  async function verifyPhone() {
    const parsedPhone = parseInternationalPhone(phone);
    if (!parsedPhone.ok) { setError(tCustomer("ui.profileWizard.invalidPhone")); return; }
    setPhone(parsedPhone.e164);
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/phone/verify-otp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: parsedPhone.e164, code: phoneCode.trim() }) });
      if (!response.ok) { setError(tAuth(await phoneOtpFeedbackKey(response, "verify"))); return; }
      await loadProfile(); await refreshUser(); setEditing(null); setPhonePhase("enter"); setPhoneCode("");
    } catch { setError(tCustomer("ui.profileWizard.verifyOtp")); }
    finally { setBusy(false); }
  }

  function updateOtpDigit(index: number, value: string) {
    const digit = value.replace(/\D/g, "").slice(-1);
    const nextCode = phoneCode.split("");
    nextCode[index] = digit;
    setPhoneCode(nextCode.join("").slice(0, 6));
    if (digit && index < 5) otpRefs.current[index + 1]?.focus();
  }

  function handleOtpKeyDown(index: number, event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !phoneCode[index] && index > 0) otpRefs.current[index - 1]?.focus();
  }

  async function uploadAvatar() {
    if (!avatarFile) return;
    setBusy(true); setError(null);
    try {
      const result = await uploadProfileAvatar(avatarFile);
      if (result.changed) { await loadProfile(); await refreshUser(); }
      setAvatarFile(null); setAvatarPreview(null);
    } catch (cause) {
      const code = requestErrorMessage(cause, "");
      const message = code === "UNAUTHORIZED" ? tCustomer("ui.profileWizard.avatarSessionExpired")
        : code === "INVALID_TYPE" ? tCustomer("ui.profileWizard.photoTypeValidation")
          : code === "INVALID_IMAGE" ? (avatarFile.size > AVATAR_MAX_BYTES
            ? tCustomer("ui.profileWizard.photoSizeValidation", { size: formatAvatarFileSize(avatarFile.size) })
            : tCustomer("ui.profileWizard.photoInvalidValidation"))
            : code === "AVATAR_TOO_LARGE" ? tCustomer("ui.profileWizard.photoSizeValidation", { size: formatAvatarFileSize(avatarFile.size) })
              : tCustomer("ui.profileWizard.avatarUploadUnavailable");
      setError(message);
    }
    finally { setBusy(false); }
  }

  function handleAvatarSelected(file: File) {
    setError(null);
    setAvatarFile(file);
    setAvatarPreview((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return URL.createObjectURL(file);
    });
  }

  if (loading) return <CustomerPageShell><div className="py-8 text-center text-sm text-muted-foreground">{tCommon("states.loadingEllipsis")}</div></CustomerPageShell>;
  if (!summary) return <CustomerPageShell><div className="py-8 text-center text-sm text-destructive">{error ?? tCustomer("ui.states.couldNotLoad")}</div></CustomerPageShell>;

  return (
    <CustomerPageShell wide={wide} className={shellClassName}>
      <main className="space-y-6">
      {showHeader && <CustomerPageHeader
        eyebrow={tCustomer("accountGroups.account")}
        title={summary.displayName || summary.fullName || currentUser?.email || tCustomer("ui.profileWizard.title")}
        className="mb-2"
      />}
      {error && <p className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}

      <SectionCard title={tCustomer("ui.profileWizard.identity")}>
        <ProfilePhotoPicker
          variant="compact"
          previewUrl={avatarPreview || summary.avatarUrl}
          error={error}
          disabled={busy}
          onPhotoSelected={handleAvatarSelected}
          onError={setError}
        />
        {avatarFile && <Button size="sm" className="mt-3" onClick={uploadAvatar} disabled={busy}>{tCustomer("ui.profileWizard.savePhoto")}</Button>}
        {editing === "personal" ? <div className="mt-5 space-y-3"><input value={fullName} onChange={(e) => setFullName(e.target.value)} aria-label={tCustomer("ui.profileWizard.fullName")} placeholder={tCustomer("ui.profileWizard.fullNamePlaceholder")} className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm" /><ProfileLocationFields compact value={{ city, country, cityId, countryCode }} disabled={busy} onChange={(location) => { setCity(location.city); setCountry(location.country); setCityId(location.cityId); setCountryCode(location.countryCode); setError(null); }} /><textarea value={bio} onChange={(e) => { setBio(e.target.value); setError(null); }} rows={4} aria-label={tCustomer("ui.profileWizard.bio")} placeholder={tCustomer("ui.profileWizard.bioPlaceholder")} className="w-full resize-none rounded-xl border border-border bg-background px-3 py-2.5 text-sm" /><div className="flex items-center justify-between text-xs"><span className={invalidBio ? "text-destructive" : "text-muted-foreground"}>{invalidBio ? tCustomer("ui.profileWizard.bioValidation", { min: MIN_BIO_LENGTH, max: MAX_BIO_LENGTH }) : hasLegacyBio ? tCustomer("ui.profileWizard.bioLegacyHint", { min: MIN_BIO_LENGTH, max: MAX_BIO_LENGTH }) : tCustomer("ui.profileWizard.bio")}</span><span className="text-muted-foreground">{unicodeCharLength(bio)}/{hasLegacyBio ? LEGACY_PROFILE_BIO_MAX_LENGTH : MAX_BIO_LENGTH}</span></div><div className="flex gap-2"><Button onClick={savePersonal} disabled={busy || invalidBio}>{busy ? <Loader2 className="animate-spin" /> : tCustomer("ui.profileWizard.saveDetails")}</Button><Button variant="outline" onClick={() => setEditing(null)}>{tCommon("actions.cancel")}</Button></div></div> : <div className="mt-5 space-y-2 text-sm"><p className="font-semibold text-foreground">{summary.fullName || tCustomer("ui.profileWizard.fullName")}</p><p className="text-muted-foreground">{[summary.city, summary.country].filter(Boolean).join(", ") || tCustomer("ui.profileWizard.city")}</p><p className="text-muted-foreground">{summary.bio || tCustomer("ui.profileWizard.bio")}</p><Button variant="outline" size="sm" className="mt-2" onClick={() => setEditing("personal")}>{tCustomer("ui.travelDetails.edit")}</Button></div>}
      </SectionCard>

      {currentUser && <>
        <SectionCard title={tCustomer("ui.travelDetails.personalTitle")}><PersonalTravelDetailsPanel key={`personal:${currentUser.id}`} userId={currentUser.id} /></SectionCard>
        <SectionCard title={tCustomer("ui.travelDetails.travellersTitle")}><SavedTravellers key={`travellers:${currentUser.id}`} userId={currentUser.id} /></SectionCard>
      </>}

      <SectionCard title={tCustomer("ui.profileSections.contact")}>
        <div className="divide-y divide-border/70 text-sm">
          <div className="pb-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tCustomer("ui.profileSections.email")}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="break-all font-medium text-foreground">{summary.email}</span>
                  <StatusBadge label={tCustomer(summary.emailVerified ? "ui.profileSections.verified" : "ui.profileSections.unverified")} good={summary.emailVerified} />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{tCustomer("ui.profileSections.emailChangeHint")}</p>
              </div>
              {!changingEmail && (
                <Button variant="outline" size="sm" className="min-w-[8.5rem] shrink-0 justify-center cursor-pointer" onClick={() => setChangingEmail(true)}>
                  {tCustomer("ui.profileSections.changeEmail")}
                </Button>
              )}
            </div>
            {changingEmail && (
              <div className="mt-3 max-w-md border-t border-dashed border-border/80 pt-3">
                <EmailChangeForm currentEmail={summary.email} showCurrentEmail={false} idPrefix="settings" onCancel={() => setChangingEmail(false)} />
              </div>
            )}
          </div>
          <div className="pt-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tCustomer("ui.profileSections.phone")}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="font-medium tabular-nums text-foreground">{summary.maskedPhone || tCustomer("ui.profileSections.notSet")}</span>
                  <StatusBadge label={summary.phoneVerified ? tCustomer("ui.profileSections.verified") : tCustomer("ui.profileSections.unverified")} good={summary.phoneVerified} />
                </div>
              </div>
              {editing !== "contact" && (
                <Button variant="outline" size="sm" className="min-w-[8.5rem] shrink-0 justify-center cursor-pointer" onClick={() => setEditing("contact")}>
                  {tCustomer("ui.profileSections.changePhone")}
                </Button>
              )}
            </div>
            {editing === "contact" && (
              <div className="mt-3 max-w-md space-y-3 border-t border-dashed border-border/80 pt-3">
                <HumanVerification {...human} />
                {resend.seconds > 0 && <p role="status" className="text-xs text-muted-foreground">{tAuth("humanVerification.resendIn", { seconds: resend.seconds })}</p>}
                {phonePhase === "enter" ? (
                  <>
                    <InternationalPhoneInput id="settings-phone" value={phone} onChange={(value) => { setPhone(value); setError(null); }} disabled={busy} error={Boolean(error)} />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" onClick={sendPhoneOtp} disabled={busy || resend.seconds > 0}>{tCustomer("ui.profileWizard.sendOtp")}</Button>
                      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { setEditing(null); setError(null); }}>{tCommon("actions.cancel")}</Button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="font-medium text-green-600">{tCustomer("ui.profileSections.otpSent")}</p>
                    <p className="text-muted-foreground">{tCustomer("ui.profileSections.otpInstruction")}</p>
                    <div className="flex gap-2">{Array.from({ length: 6 }, (_, index) => <input key={index} ref={(element) => { otpRefs.current[index] = element; }} value={phoneCode[index] ?? ""} onChange={(event) => updateOtpDigit(index, event.target.value)} onKeyDown={(event) => handleOtpKeyDown(index, event)} inputMode="numeric" maxLength={1} aria-label={tCustomer("ui.profileSections.otpDigit", { number: index + 1 })} className="h-12 w-11 rounded-xl border border-border bg-background text-center text-lg font-semibold tabular-nums text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-primary/10" />)}</div>
                    <div className="flex flex-wrap items-center gap-3">
                      <Button size="sm" onClick={verifyPhone} disabled={busy || phoneCode.length !== 6}>{busy ? <Loader2 className="animate-spin" /> : tCustomer("ui.profileSections.verifyOtp")}</Button>
                      <button type="button" onClick={() => void sendPhoneOtp()} disabled={busy || resend.seconds > 0} className="cursor-pointer text-sm font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50">{tCustomer("ui.profileSections.resendOtp")}</button>
                      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { setEditing(null); setPhonePhase("enter"); setPhoneCode(""); setError(null); }}>{tCommon("actions.cancel")}</Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </SectionCard>

      <SectionCard title={tCustomer("ui.profileSections.identityVerification")} description={tCustomer("ui.kyc.description")}>
        <div className="grid gap-2 sm:grid-cols-2"><StatusBadge label={tCustomer("ui.profileSections.emailStatus", { status: tCustomer(summary.emailVerified ? "ui.profileSections.verified" : "ui.profileSections.unverified") })} good={summary.emailVerified} /><StatusBadge label={tCustomer("ui.profileSections.phoneStatus", { status: tCustomer(summary.phoneVerified ? "ui.profileSections.verified" : "ui.profileSections.unverified") })} good={summary.phoneVerified} /><StatusBadge label={tCustomer("ui.profileSections.profileStatus", { status: tCustomer(summary.verification.complete ? "ui.profileSections.complete" : "ui.profileSections.incomplete") })} good={summary.verification.complete} /><StatusBadge label={tCustomer("ui.profileSections.kycStatus", { status: tCustomer(`ui.profileSections.kycStatuses.${summary.kycStatus}`) })} good={summary.kycStatus === "approved"} /></div>
        {summary.kycStatus === "rejected" && <div className="mt-4 rounded-xl border border-destructive/25 bg-destructive/5 p-4"><p className="text-sm font-semibold text-destructive">{tCustomer("ui.kyc.rejected")}</p><p className="mt-1 text-sm text-muted-foreground">{tCustomer(`ui.kyc.reviewReasons.${summary.latestKycReview?.reasonCode ?? "default"}`)}</p>{summary.latestKycReview?.reasonDetail && <p className="mt-2 text-sm text-foreground">{summary.latestKycReview.reasonDetail}</p>}<Button className="mt-3" size="sm" onClick={() => router.push("/customer/kyc")}>{tCustomer("ui.kyc.newSubmission")} <ChevronRight size={14} /></Button></div>}
        {summary.kycStatus !== "approved" && summary.kycStatus !== "rejected" && <Button variant="outline" size="sm" className="mt-4" onClick={() => router.push("/customer/kyc")}>{tCustomer("ui.kyc.submitDocuments")} <ChevronRight size={14} /></Button>}
      </SectionCard>

      <SectionCard id="preferences" title={tCustomer("ui.preferencesPage.eyebrow")}>
        <div className="space-y-2 text-sm">
          <p className="text-foreground">{summary.survey?.interests?.length ? summary.survey.interests.map((slug) => { const key = getOptionalDiscoveryCategoryLabelKey(slug); return key ? tCustomer(key) : slug; }).join(", ") : tCustomer("ui.profileSections.noInterests")}</p>
          {summary.survey && <p className="text-muted-foreground">{preferenceLabelKey(BUDGET_RANGES, summary.survey.budgetRange) ? tCustomer(preferenceLabelKey(BUDGET_RANGES, summary.survey.budgetRange)!) : tCustomer("ui.profileSections.budgetNotSet")} · {preferenceLabelKey(MOBILITY_NEEDS, summary.survey.mobilityNeeds) ? tCustomer(preferenceLabelKey(MOBILITY_NEEDS, summary.survey.mobilityNeeds)!) : tCustomer("ui.profileSections.mobilityNotSet")}</p>}
          <Button variant="outline" size="sm" className="mt-2" onClick={() => router.push("/customer/preferences")}>{tCustomer("ui.preferencesEditor.save")} <ChevronRight size={14} /></Button>
        </div>
      </SectionCard>

      <SectionCard id="security" title={tCustomer("ui.profileSecurity.title")}>
        {passwordNotice && <p className="mb-3 text-sm font-medium text-emerald-600 dark:text-emerald-400">{passwordNotice}</p>}
        {!changingPassword ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setChangingPassword(true);
                setPasswordError(null);
                setPasswordNotice(null);
              }}
            >
              <KeyRound size={14} className="mr-1.5" /> {tCustomer("ui.profileSecurity.changePassword")}
            </Button>
            <Button variant="outline" size="sm" disabled={signingOut} onClick={() => void signOut()}>
              <LogOut size={14} className="mr-1.5" /> {tCommon("actions.signOut")}
            </Button>
          </div>
        ) : (
          <form onSubmit={(event) => void changePassword(event)} className="space-y-3">
            <input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              aria-label={tCustomer("ui.profileSecurity.currentPassword")}
              placeholder={tCustomer("ui.profileSecurity.currentPassword")}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
            <div>
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                aria-label={tCustomer("ui.profileSecurity.newPassword")}
                placeholder={tCustomer("ui.profileSecurity.newPassword")}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
              />
              <PasswordStrengthMeter
                password={newPassword}
                labels={{
                  label: tAuth("passwordStrength.label"),
                  empty: tAuth("passwordStrength.empty"),
                  weak: tAuth("passwordStrength.weak"),
                  medium: tAuth("passwordStrength.medium"),
                  strong: tAuth("passwordStrength.strong"),
                }}
              />
            </div>
            <input
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              aria-label={tCustomer("ui.profileSecurity.confirmPassword")}
              placeholder={tCustomer("ui.profileSecurity.confirmPassword")}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
            {passwordError && <p className="text-xs text-destructive">{passwordError}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={passwordBusy}>
                {passwordBusy ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : null}
                {tAuth("passwordReset.update")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={passwordBusy}
                onClick={() => {
                  setChangingPassword(false);
                  setCurrentPassword("");
                  setNewPassword("");
                  setConfirmPassword("");
                  setPasswordError(null);
                }}
              >
                {tCommon("actions.cancel")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {tCustomer("ui.profileSecurity.oauthHint")}{" "}
              <Link href="/reset-password" className="font-medium text-primary underline">
                {tCustomer("ui.profileSecurity.openResetPassword")}
              </Link>
            </p>
          </form>
        )}
      </SectionCard>

      <SectionCard title={tCustomer("ui.profileSections.support")}>
        <Button variant="outline" size="sm" onClick={() => selectChat({ kind: "support" })}>
          <MessageCircle size={14} className="mr-1.5" /> {tCustomer("ui.profileSections.contactSupport")}
        </Button>
      </SectionCard>

      <CloseAccountSection />
      </main>
    </CustomerPageShell>
  );
}
