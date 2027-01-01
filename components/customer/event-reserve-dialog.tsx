"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { CalendarCheck, Loader2 } from "lucide-react";
import { useAuth } from "@/components/providers/auth";
import { Button } from "@/components/ui/button";
import { InternationalPhoneInput } from "@/components/profile/international-phone-input";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { defaultPaymentChoiceId, PAYMENT_CHOICES } from "@/lib/checkout/payment-choices";
import { isBelowMinimumCharge, MINIMUM_CHARGE_SEN } from "@/lib/checkout/payment-minimum";
import { checkoutContactSchema } from "@/lib/checkout/contact";
import { getCheckoutErrorCode, getCheckoutErrorTranslationKey } from "@/lib/checkout/errors";
import {
  clearClientIdempotencyKey,
  EVENT_RESERVE_IDEMPOTENCY_STORAGE_KEY,
  getOrCreateClientIdempotencyKey,
  rotateClientIdempotencyKey,
} from "@/lib/checkout/client-idempotency";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";
import { formatMYR, formatMYRFromSen } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { formatEventHours } from "@/lib/promotion-campaigns/locations";
import { requestErrorMessage } from "@/lib/request-error-message";

type Props = {
  registrationId: string;
  listingId: string;
  itemName: string;
  price: number;
  locationName: string;
  startsOn: string;
  endsOn: string;
  /** What the visitor taps to open the dialog (the stall page uses the whole product card). */
  trigger: (open: () => void) => ReactNode;
};

type Slot = { id: string; startsAt: string; endsAt: string; remaining: number };
type Availability = { slots: Slot[]; itemRemaining: number };
type WalletSummary = { topupSen: number; earningsSen: number };

const KNOWN_ERRORS = ["EVENT_SOLD_OUT", "EVENT_SLOT_FULL", "EVENT_SLOT_INVALID", "EVENT_DATE_INVALID", "EVENT_ITEM_UNAVAILABLE", "WALLET_INSUFFICIENT"];

/** Reserve one event item: pickup date → time slot → quantity → pay (or confirm when free). */
export function EventReserveButton({ registrationId, listingId, itemName, price, locationName, startsOn, endsOn, trigger }: Props) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { currentUser } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const gate = useCustomerCapabilityGate();
  const firstDate = [getMalaysiaDateInputValue(), startsOn].sort()[1];
  const isFree = price === 0;

  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(firstDate);
  // Kept per date, so a slow answer for one date can never show under another.
  const [byDate, setByDate] = useState<Record<string, Availability | "loading" | "failed">>({});
  const loaded = byDate[date];
  const availability = typeof loaded === "object" ? loaded : null;
  const loading = loaded === "loading";
  const [slotId, setSlotId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [methodId, setMethodId] = useState(PAYMENT_CHOICES[0]?.id ?? "");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const awaitingNavRef = useRef(false);
  const navTimerRef = useRef<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [walletSummary, setWalletSummary] = useState<WalletSummary | null>(null);
  const [walletSummaryState, setWalletSummaryState] = useState<"idle" | "loaded" | "error">("idle");
  const [cancellingHold, setCancellingHold] = useState(false);
  const [holdReleasedNotice, setHoldReleasedNotice] = useState(false);

  useEffect(() => {
    const releaseNavLock = () => {
      if (navTimerRef.current !== null) {
        window.clearTimeout(navTimerRef.current);
        navTimerRef.current = null;
      }
      awaitingNavRef.current = false;
      submittingRef.current = false;
      setSubmitting(false);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted || awaitingNavRef.current) releaseNavLock();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && awaitingNavRef.current) releaseNavLock();
    };
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (navTimerRef.current !== null) {
        window.clearTimeout(navTimerRef.current);
        navTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (open) return;
    if (navTimerRef.current !== null) {
      window.clearTimeout(navTimerRef.current);
      navTimerRef.current = null;
    }
    awaitingNavRef.current = false;
    submittingRef.current = false;
  }, [open]);

  const [contactEmail, setContactEmail] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [phoneEdited, setPhoneEdited] = useState(false);
  const [trackedUserId, setTrackedUserId] = useState<string | null>(currentUser?.id ?? null);
  const currentUserId = currentUser?.id ?? null;
  if (trackedUserId !== currentUserId) {
    setTrackedUserId(currentUserId);
    setContactEmail("");
    setContactName("");
    setContactPhone("");
    setPhoneEdited(false);
    setActiveOrderId(null);
    setWalletSummary(null);
    setWalletSummaryState("idle");
    setError(null);
    if (!currentUserId && ["wallet", "wallet_split"].includes(methodId)) {
      setMethodId(defaultPaymentChoiceId(PAYMENT_CHOICES));
    }
  }
  const resolvedPhone = phoneEdited ? contactPhone : (contactPhone || currentUser?.phone || "");
  const choices = currentUser ? PAYMENT_CHOICES : PAYMENT_CHOICES.filter(choice => !["wallet", "wallet_split"].includes(choice.paymentMethod));
  const selectedChoice = choices.find((entry) => entry.id === methodId) ?? choices[0];
  const ended = firstDate > endsOn;
  const slot = availability?.slots.find((entry) => entry.id === slotId) ?? null;
  const maxQuantity = Math.max(0, Math.min(20, availability?.itemRemaining ?? 0, slot?.remaining ?? 20));
  const totalSen = Math.max(0, Math.round(price * quantity * 100));
  const walletSpendableSen = (walletSummary?.topupSen ?? 0) + (walletSummary?.earningsSen ?? 0);
  const walletSummaryLoaded = walletSummaryState !== "idle";
  const walletSummaryFailed = Boolean(currentUser && !isFree && walletSummaryState === "error");
  const walletInsufficient = !isFree && walletSummaryState === "loaded" && walletSpendableSen < totalSen;
  const walletSplitCoverSen = Math.min(totalSen, Math.max(0, walletSpendableSen));
  const walletSplitRemainderSen = Math.max(0, totalSen - walletSplitCoverSen);
  const walletSplitBelowMinimum = !isFree && walletSummaryState === "loaded" && isBelowMinimumCharge("stripe", walletSplitRemainderSen);
  const walletSplitUnavailable = !isFree && walletSummaryLoaded && (walletSummaryFailed || walletSpendableSen <= 0 || walletSplitBelowMinimum);
  // A split charges only the remainder, which has its own check above.
  const selectedExternalMinimumBlocked = selectedChoice && selectedChoice.paymentMethod !== "wallet_split"
    && isBelowMinimumCharge(selectedChoice.checkoutProvider, totalSen);

  const [walletSummaryRetry, setWalletSummaryRetry] = useState(0);
  useEffect(() => {
    if (!open || !currentUserId || isFree) return;
    let active = true;
    const controller = new AbortController();
    fetch("/api/wallet/summary", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("wallet_summary_failed");
        const body = (await response.json()) as { data?: WalletSummary };
        if (!active) return;
        setWalletSummary(body.data ?? null);
        setWalletSummaryState(body.data ? "loaded" : "error");
      })
      .catch((err) => {
        if (!active || (err instanceof Error && err.name === "AbortError")) return;
        setWalletSummary(null);
        setWalletSummaryState("error");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [open, currentUserId, isFree, walletSummaryRetry]);

  async function loadAvailability(pickupDate: string) {
    const keep = (value: Availability | "loading" | "failed") => setByDate((previous) => ({ ...previous, [pickupDate]: value }));
    keep("loading");
    setError(null);
    setSlotId(null);
    setQuantity(1);
    try {
      const response = await fetch(`/api/customer/event-reservations/availability?registrationId=${registrationId}&date=${pickupDate}`, { cache: "no-store" });
      const body = await response.json() as { data?: { slots?: Slot[]; items?: { id: string; remaining: number }[] } };
      if (!response.ok || !body.data) throw new Error("availability");
      keep({
        slots: body.data.slots ?? [],
        itemRemaining: body.data.items?.find((item) => item.id === listingId)?.remaining ?? 0,
      });
    } catch {
      keep("failed");
    }
  }

  function openDialog(next: boolean) {
    setOpen(next);
    if (!next) {
      setSubmitting(false);
      return;
    }
    setHoldReleasedNotice(false);
    setContactPhone((previous) => previous || currentUser?.phone || "");
    if (!ended) void loadAvailability(date);
  }

  function changeDate(value: string) {
    setDate(value);
    if (value >= firstDate && value <= endsOn) { void loadAvailability(value); return; }
    setSlotId(null);
  }

  async function handleReleaseActiveHold() {
    if (!activeOrderId || cancellingHold) return;
    setCancellingHold(true);
    try {
      const response = await fetch(`/api/customer/orders/${encodeURIComponent(activeOrderId)}/payment-session?cancel=1`, {
        method: "POST",
        cache: "no-store",
      });
      const body = await response.json().catch(() => ({})) as { data?: { canReviewCart?: boolean } };
      if (!response.ok || !body.data?.canReviewCart) {
        setError(t(getCheckoutErrorTranslationKey("CHECKOUT_SERVICE_UNAVAILABLE")));
        return;
      }
      clearClientIdempotencyKey(EVENT_RESERVE_IDEMPOTENCY_STORAGE_KEY);
      setActiveOrderId(null);
      setError(null);
      setHoldReleasedNotice(true);
    } catch {
      setError(t(getCheckoutErrorTranslationKey("CHECKOUT_CONNECTION_FAILED")));
    } finally {
      setCancellingHold(false);
    }
  }

  async function reserve() {
    if (submittingRef.current || submitting) return;
    if (!gate(CUSTOMER_CAPABILITY.CHECKOUT, pathname)) return;
    if (!slot || quantity < 1 || quantity > maxQuantity) return;
    const choice = selectedChoice;
    if (!choice) return;
    if (!currentUser) {
      const contactCheck = checkoutContactSchema.safeParse({
        email: contactEmail.trim(),
        name: contactName.trim() || null,
        phone: resolvedPhone.trim() || null,
      });
      if (!contactCheck.success) {
        const contactCode = getCheckoutErrorCode({ code: "VALIDATION_FAILED", details: contactCheck.error.flatten() });
        setError(t(getCheckoutErrorTranslationKey(contactCode)));
        return;
      }
      if (!isFree && choice.paymentProvider === "toyyibpay" && !contactCheck.data.phone) {
        setError(t(getCheckoutErrorTranslationKey("CONTACT_PHONE_REQUIRED")));
        return;
      }
    } else if (!isFree && choice.paymentProvider === "toyyibpay") {
      const phoneValue = resolvedPhone.trim();
      if (!phoneValue) {
        setError(t(getCheckoutErrorTranslationKey("CONTACT_PHONE_REQUIRED")));
        return;
      }
      const phoneCheck = checkoutContactSchema.shape.phone.safeParse(phoneValue);
      if (!phoneCheck.success) {
        const phoneCode = getCheckoutErrorCode({ code: "VALIDATION_FAILED", details: { fieldErrors: { phone: phoneCheck.error.issues.map((issue) => issue.message) } } });
        setError(t(getCheckoutErrorTranslationKey(phoneCode)));
        return;
      }
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    let redirecting = false;
    const armNavigationLock = () => {
      redirecting = true;
      awaitingNavRef.current = true;
      if (navTimerRef.current !== null) window.clearTimeout(navTimerRef.current);
      navTimerRef.current = window.setTimeout(() => {
        if (document.visibilityState === "visible" && awaitingNavRef.current) {
          awaitingNavRef.current = false;
          submittingRef.current = false;
          setSubmitting(false);
        }
      }, 8_000);
    };
    try {
      if (!currentUser) {
        const guestController = new AbortController();
        const guestTimer = window.setTimeout(() => guestController.abort(), 15_000);
        try {
          const ready = await fetch("/api/guest/session", { method: "POST", signal: guestController.signal });
          if (!ready.ok) throw new Error(t("guestCheckout.unavailable"));
        } finally {
          window.clearTimeout(guestTimer);
        }
      }
      const payload = {
        contact: currentUser ? (resolvedPhone ? { email: currentUser.email, phone: resolvedPhone } : undefined) : { email: contactEmail, name: contactName || null, phone: resolvedPhone || null },
        listingId,
        pickupDate: date,
        slotId: slot.id,
        quantity,
        paymentMethod: isFree ? "free_reservation" : choice.paymentMethod,
        paymentProvider: isFree ? null : choice.paymentProvider,
      };
      const fingerprint = JSON.stringify({ subjectId: currentUser?.id ?? "guest", ...payload });
      let idempotencyKey = getOrCreateClientIdempotencyKey(
        EVENT_RESERVE_IDEMPOTENCY_STORAGE_KEY,
        fingerprint,
      );
      const submitReserve = async (key: string) => {
        const reserveController = new AbortController();
        const reserveTimer = window.setTimeout(() => reserveController.abort(), 30_000);
        try {
          return await fetch("/api/customer/event-reservations", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Idempotency-Key": key },
            signal: reserveController.signal,
            body: JSON.stringify({
              ...payload,
              idempotencyKey: key,
            }),
          });
        } finally {
          window.clearTimeout(reserveTimer);
        }
      };
      let response = await submitReserve(idempotencyKey);
      if (await gate.handleResponse(response, pathname)) return;
      type ReserveBody = {
        data?: { checkout_session_id?: string; order_id?: string; status?: string; stripeUrl?: string; toyyibpayUrl?: string; simulatorUrl?: string; externalAmountSen?: number };
        error?: { code?: string; activeOrderId?: string };
      };
      let body = ((await response.json().catch(() => null)) as ReserveBody | null) ?? {};
      if (!response.ok && response.status === 409 && body.error?.code === "CHECKOUT_CLOSED") {
        idempotencyKey = rotateClientIdempotencyKey(EVENT_RESERVE_IDEMPOTENCY_STORAGE_KEY, fingerprint);
        response = await submitReserve(idempotencyKey);
        if (await gate.handleResponse(response, pathname)) return;
        body = ((await response.json().catch(() => null)) as ReserveBody | null) ?? {};
      }
      if (!response.ok || !body.data?.order_id) {
        // The balance may have changed since the dialog read it.
        if (["wallet", "wallet_split"].includes(choice.paymentMethod)) setWalletSummaryRetry((n) => n + 1);
        const code = body.error?.code ?? "";
        if (code === 'ACTIVE_CHECKOUT_EXISTS') {
          const id = body.error?.activeOrderId;
          setActiveOrderId(id && /^[0-9a-f-]{36}$/i.test(id) ? id : null);
          throw new Error(t('checkoutSafety.activeCheckout'));
        }
        if (response.status >= 400 && response.status < 500 && response.status !== 429) {
          clearClientIdempotencyKey(EVENT_RESERVE_IDEMPOTENCY_STORAGE_KEY);
        }
        if (KNOWN_ERRORS.includes(code)) {
          throw new Error(t(`ui.reserve.errors.${code}`));
        }
        if (response.status >= 500 && !body.error) {
          throw new Error(t(getCheckoutErrorTranslationKey("PAYMENT_STATUS_UNCERTAIN")));
        }
        const mappedCheckoutCode = getCheckoutErrorCode(body.error ?? code);
        throw new Error(mappedCheckoutCode !== "CHECKOUT_FAILED"
          ? t(getCheckoutErrorTranslationKey(mappedCheckoutCode))
          : t("ui.reserve.errors.generic"));
      }
      const redirect = body.data.stripeUrl ?? body.data.toyyibpayUrl ?? body.data.simulatorUrl;
      if (redirect) {
        armNavigationLock();
        window.location.assign(redirect);
        return;
      }
      if (body.data.status !== "paid") {
        // Wallet payments are settled right away, the same way the cart checkout does.
        const finalizeController = new AbortController();
        const finalizeTimer = window.setTimeout(() => finalizeController.abort(), 20_000);
        let finalized: Response;
        try {
          finalized = await fetch("/api/checkout/finalize", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: finalizeController.signal,
            body: JSON.stringify({ checkoutSessionId: body.data.checkout_session_id, outcome: "succeeded" }),
          });
        } finally {
          window.clearTimeout(finalizeTimer);
        }
        if (!finalized.ok) {
          setActiveOrderId(body.data.order_id);
          throw new Error(t("ui.reserve.errors.generic"));
        }
      }
      clearClientIdempotencyKey(EVENT_RESERVE_IDEMPOTENCY_STORAGE_KEY);
      armNavigationLock();
      router.push(`/customer/orders/${body.data.order_id}`);
    } catch (err) {
      setError(requestErrorMessage(err, t("ui.reserve.errors.generic")));
    } finally {
      if (!redirecting) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  }

  return (
    <>
      {trigger(() => openDialog(true))}
      <Dialog open={open} onOpenChange={openDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("ui.reserve.title", { item: itemName })}</DialogTitle>
            <DialogDescription>{t("ui.reserve.description", { location: locationName })}</DialogDescription>
          </DialogHeader>

            <div className="space-y-4 text-sm">
              <label className="block text-xs font-semibold text-muted-foreground">
                {t("ui.reserve.date")}
                <Input type="date" min={firstDate} max={endsOn} value={date} onChange={(e) => changeDate(e.target.value)} className="mt-1" />
              </label>

              <fieldset>
                <legend className="text-xs font-semibold text-muted-foreground">{t("ui.reserve.time")}</legend>
                {loading ? (
                  <p className="mt-2 flex items-center gap-2 text-muted-foreground"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> {t("ui.reserve.loading")}</p>
                ) : !availability || availability.slots.length === 0 ? (
                  <p className="mt-2 text-muted-foreground">{t("ui.reserve.noSlots")}</p>
                ) : (
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {availability.slots.map((entry) => (
                      <label key={entry.id} className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border p-2.5 ${slotId === entry.id ? "border-primary bg-primary/5" : "border-border"} ${entry.remaining === 0 ? "cursor-not-allowed opacity-50" : ""}`}>
                        <span className="flex items-center gap-2">
                          <input type="radio" name="pickup-slot" value={entry.id} checked={slotId === entry.id} disabled={entry.remaining === 0} onChange={() => { setSlotId(entry.id); setQuantity(1); }} />
                          {formatEventHours(entry.startsAt, entry.endsAt, locale)}
                        </span>
                        <span className="text-xs text-muted-foreground">{entry.remaining === 0 ? t("ui.reserve.full") : t("ui.reserve.left", { count: Math.min(entry.remaining, availability.itemRemaining || entry.remaining) })}</span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>

              {availability && availability.itemRemaining === 0 && <p className="text-destructive">{t("ui.reserve.soldOutDay")}</p>}

              <div className="flex items-end gap-3">
                <label className="block text-xs font-semibold text-muted-foreground">
                  {t("ui.reserve.quantity")}
                  <Input type="number" min={1} max={Math.max(1, maxQuantity)} value={quantity} onChange={(e) => setQuantity(Math.max(1, Math.floor(Number(e.target.value) || 1)))} className="mt-1 w-24" />
                </label>
                <p className="pb-2 text-base font-bold text-foreground">{isFree ? t("ui.reserve.free") : formatMYR(price * quantity)}</p>
              </div>
              {slot && maxQuantity > 0 && quantity > maxQuantity && <p role="alert" className="text-destructive">{t("ui.reserve.maxQuantity", { count: maxQuantity })}</p>}

              {!isFree && (
                <fieldset className="space-y-2">
                  <legend className="text-xs font-semibold text-muted-foreground">{t("ui.reserve.payment")}</legend>
                  <div role="radiogroup" aria-label={t("ui.checkout.paymentMethod")} className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                    {choices.map((choice) => {
                      const selected = selectedChoice?.id === choice.id;
                      const disabled = (choice.id === "wallet" && (walletSummaryFailed || walletInsufficient))
                        || (choice.id === "wallet_split" && walletSplitUnavailable);
                      return (
                        <button
                          key={choice.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={disabled}
                          onClick={() => setMethodId(choice.id)}
                          className={`flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                            selected ? "bg-primary/5" : "hover:bg-muted/30"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`flex size-4 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                              selected ? "border-primary" : "border-muted-foreground/40"
                            }`}
                          >
                            {selected && <span className="size-2 rounded-full bg-primary" />}
                          </span>
                          <choice.icon size={15} aria-hidden="true" className={selected ? "shrink-0 text-primary" : "shrink-0 text-muted-foreground"} />
                          <div className="min-w-0 flex-1">
                            <span className={`block text-sm ${selected ? "font-semibold text-foreground" : "font-medium text-foreground/90"}`}>
                              {t(choice.labelKey)}
                            </span>
                            {choice.id === "wallet_split" && walletSummaryState === "loaded" && (
                              <span className="mt-0.5 block text-xs text-muted-foreground">
                                {walletSpendableSen <= 0
                                  ? t("ui.checkout.walletSplitUnavailable")
                                  : walletSplitBelowMinimum
                                    ? t("ui.checkout.walletSplitMinimumCard", { amount: formatMYRFromSen(MINIMUM_CHARGE_SEN.stripe) })
                                  : walletSplitRemainderSen === 0
                                    ? t("ui.checkout.walletSplitFull", { wallet: formatMYRFromSen(walletSplitCoverSen) })
                                    : t("ui.checkout.walletSplitBreakdown", {
                                      wallet: formatMYRFromSen(walletSplitCoverSen),
                                      card: formatMYRFromSen(walletSplitRemainderSen),
                                    })}
                              </span>
                            )}
                          </div>
                          {(choice.id === "wallet" || choice.id === "wallet_split") && walletSummaryState === "loaded" && (
                            <span className="shrink-0 tabular-nums text-xs font-medium text-muted-foreground">
                              {formatMYRFromSen(walletSpendableSen)}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {walletSummaryFailed && (
                    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs text-destructive">
                      <span>{t("ui.checkout.walletLoadFailed")}</span>
                      <Button type="button" variant="outline" size="sm" onClick={() => setWalletSummaryRetry((n) => n + 1)} className="h-7 px-3 text-xs">
                        {t("ui.actions.retry")}
                      </Button>
                    </div>
                  )}
                  {!walletSummaryFailed && walletInsufficient && (
                    <p className="text-xs text-muted-foreground">{t("ui.checkout.walletInsufficient")}</p>
                  )}
                  {selectedExternalMinimumBlocked && (
                    <p role="alert" className="text-xs font-medium text-destructive">
                      {t("ui.checkout.methodMinimumAmount", { amount: formatMYRFromSen(MINIMUM_CHARGE_SEN[selectedChoice.checkoutProvider]) })}
                    </p>
                  )}
                </fieldset>
              )}

              {!currentUser && <>
                <p className="text-xs text-muted-foreground">{t("guestCheckout.eventHint")}</p>
                <label className="block">{t("guestCheckout.email")}<Input type="email" autoComplete="email" required value={contactEmail} onChange={event => setContactEmail(event.target.value)} /></label>
                <label className="block">{t("guestCheckout.name")}<Input autoComplete="name" value={contactName} onChange={event => setContactName(event.target.value)} /></label>
              </>}
              {!isFree && selectedChoice?.paymentProvider === "toyyibpay" && <label className="block">{t("guestCheckout.phone")}<InternationalPhoneInput id="checkout-contact-phone" value={resolvedPhone} onChange={(value) => { setPhoneEdited(true); setContactPhone(value); }} /></label>}
              <p className="text-xs text-muted-foreground">{t("ui.reserve.qrNote")}</p>
              {!isFree && (
                <p className="text-xs text-muted-foreground">
                  {t("ui.checkout.holdDurationNotice", "Items are held for 15 minutes once payment starts, then automatically released if unpaid.")}
                </p>
              )}
              {holdReleasedNotice && !activeOrderId && (
                <p role="status" className="rounded-lg border border-emerald-300/80 bg-emerald-50/80 px-3 py-2 text-xs font-medium text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-950/35 dark:text-emerald-200">
                  {t("ui.checkout.holdReleasedNotice")}
                </p>
              )}
              {(error || loaded === "failed") && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive">{error ?? t("ui.reserve.errors.load")}</p>}
              {activeOrderId && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" onClick={() => router.push(`/customer/orders/${activeOrderId}`)}>
                    {t('checkoutSafety.reviewExisting')}
                  </Button>
                  <Button type="button" variant="outline" disabled={cancellingHold} onClick={() => void handleReleaseActiveHold()}>
                    {t("ui.checkout.cancelHoldAndRetry")}
                  </Button>
                </div>
              )}

              <Button
                type="button"
                className="w-full"
                disabled={
                  submitting
                  || !slot
                  || maxQuantity < 1
                  || quantity > maxQuantity
                  || (!isFree && selectedChoice?.id === "wallet" && (walletSummaryFailed || walletInsufficient))
                  || (!isFree && selectedChoice?.id === "wallet_split" && walletSplitUnavailable)
                  || selectedExternalMinimumBlocked
                }
                onClick={() => void reserve()}
              >
                <CalendarCheck size={16} aria-hidden="true" />
                {submitting
                  ? t("ui.reserve.submitting")
                  : isFree
                  ? t("ui.reserve.confirmFree")
                  : selectedChoice?.paymentMethod === "wallet"
                  ? t("ui.checkout.payWallet")
                  : selectedChoice?.paymentMethod === "wallet_split" && walletSummaryState === "loaded"
                  ? walletSplitRemainderSen === 0
                    ? t("ui.checkout.payWallet")
                    : t("ui.checkout.payWalletAndCard", {
                      wallet: formatMYRFromSen(walletSplitCoverSen),
                      card: formatMYRFromSen(walletSplitRemainderSen),
                    })
                  : t("ui.reserve.pay", { amount: formatMYR(price * quantity) })}
              </Button>
            </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
