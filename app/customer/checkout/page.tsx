"use client";

import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CUSTOMER_ROW_CLASS, CustomerPageShell, CustomerPageTitle } from "@/components/customer/customer-page-shell";
import { AlertCircle, CalendarClock, Check, ChevronRight, ImageOff, ShieldCheck, ShoppingBag, Ticket, UtensilsCrossed } from "lucide-react";
import { useAuth } from "@/components/providers/auth";
import { useCart } from "@/components/providers/cart";
import * as catalogueApi from "@/backend/domains/catalogue";
import { getBookingSlots, getVouchersByCodes, mapWithConcurrencyTwo } from "@/backend/domains/catalogue";
import { cartOutletIds, useOutletsByIds } from "@/hooks/use-outlets-by-ids";
import { resolveCartLinePrice } from "@/backend/core/helpers";
import { EmptyState } from "@/components/shared/empty-state";
import { ReferencePrice } from "@/components/shared/reference-price";
import { Input } from "@/components/ui/input";
import { InternationalPhoneInput } from "@/components/profile/international-phone-input";
import { Button } from "@/components/ui/button";
import { getCheckoutErrorCode, getCheckoutErrorRecovery, getCheckoutErrorTranslationKey, type CheckoutErrorCode, type CheckoutErrorPayload } from "@/lib/checkout/errors";
import { checkoutContactSchema } from "@/lib/checkout/contact";
import { checkVoucher, mergeVoucherCodes, vouchersInUse, type VoucherCheck } from "@/lib/customer/cart-vouchers";
import { attributeCheckout } from "@/lib/checkout/attribute-checkout";
import type { BookingSlot, Voucher } from "@/backend/core/types";
import { formatMYRFromSen } from "@/lib/i18n/format";
import { formatStayRange } from "@/lib/customer/booking-view";
import { useReferenceCurrency } from "@/components/providers/reference-currency";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import {getSelectedOutletStock} from "@/lib/customer/outlet-shop";
import {getCartLineAvailability,resolveBookingSlotLookupStatus,type BookingSlotLookupState} from "@/lib/customer/cart-availability";
import { isBelowMinimumCharge, MINIMUM_CHARGE_SEN } from "@/lib/checkout/payment-minimum";
import { defaultPaymentChoiceId, PAYMENT_CHOICES as METHODS, TOYYIBPAY_SANDBOX } from "@/lib/checkout/payment-choices";
import { NAV_FORWARD } from "@/lib/customer/page-transitions";
import {
  CHECKOUT_IDEMPOTENCY_STORAGE_KEY,
  clearAllCheckoutIdempotencyKeys,
  clearClientIdempotencyKey,
  getOrCreateClientIdempotencyKey,
  rotateClientIdempotencyKey,
} from "@/lib/checkout/client-idempotency";

type WalletSummary = {
  topupSen: number;
  earningsSen: number;
};

const NO_CODES: string[] = [];

export default function CheckoutPage() {
  const { t: tCustomer } = useTranslation("customer");
  const { t: tCommon } = useTranslation("common");
  const { currency, snapshot } = useReferenceCurrency();
  const router = useRouter();
  const { currentUser, capabilities } = useAuth();
  const gate = useCustomerCapabilityGate();
  const { selectedItems, selectedKeys, activities = [], activitiesReady = true, activitiesFailed = false, reloadActivities, totals, itemsLoading = false, voucherCodes = NO_CODES, asideVoucherCodes = NO_CODES } = useCart();
  const [voucherLookup, setVoucherLookup] = useState<{ key: string; vouchers: Voucher[]; failed: boolean }>({ key: "", vouchers: [], failed: false });
  const [voucherRetry, setVoucherRetry] = useState(0);
  // A refusal holds for one lookup only: the customer's own unpaid order can cause it, and releasing that order lifts it.
  const [refusals, setRefusals] = useState<{ key: string; codes: string[] }>({ key: "", codes: [] });
  const [choiceReadFor, setChoiceReadFor] = useState<string | null>(null);
  const cartHref = "/customer/cart";
  const [methodId, setMethodId] = useState(() => defaultPaymentChoiceId(METHODS));
  const [paying, setPaying] = useState(false);
  const payingRef = useRef(false);
  const awaitingNavRef = useRef(false);
  const navTimerRef = useRef<number | null>(null);
  const [checkoutError, setCheckoutError] = useState<CheckoutErrorCode | null>(null);
  const checkoutErrorRef = useRef<HTMLDivElement | null>(null);
  const [priceChangedNotice, setPriceChangedNotice] = useState<{
    previousTotalRm: number;
    authoritativeTotalRm: number;
    selectionKey: string;
  } | null>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const checkoutRecovery = checkoutError ? getCheckoutErrorRecovery(checkoutError) : null;
  const checkoutErrorText = checkoutError ? tCustomer(getCheckoutErrorTranslationKey(checkoutError)) : null;
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [cancellingHold, setCancellingHold] = useState(false);
  const [holdReleasedNotice, setHoldReleasedNotice] = useState(false);
  const [toyyibPayReturned, setToyyibPayReturned] = useState(false);
  const [walletSummary, setWalletSummary] = useState<WalletSummary | null>(null);
  const [walletSummaryState, setWalletSummaryState] = useState<"idle" | "loaded" | "error">("idle");
  const walletSummaryCleanupRef = useRef<(() => void) | null>(null);
  const walletSummaryLoaded = walletSummaryState !== "idle";
  const { outlets, status: outletsLoadState, retry: retryLoadOutlets } = useOutletsByIds(cartOutletIds(selectedItems, activities));
  const [slotsById, setSlotsById] = useState<Map<string, BookingSlot>>(new Map());
  const [bookingSlotRetry, setBookingSlotRetry] = useState(0);
  const [bookingSlotsLoad,setBookingSlotsLoad]=useState<BookingSlotLookupState>({requestToken:null,status:"loaded"});
  const [foodModeByOutlet, setFoodModeByOutlet] = useState<Record<string, "dine_in" | "takeaway">>({});
  // null = untouched: a signed-in buyer sees their profile values, a guest starts empty.
  const [typedEmail, setContactEmail] = useState<string | null>(null);
  const [typedName, setContactName] = useState<string | null>(null);
  const [typedPhone, setContactPhone] = useState<string | null>(null);
  const [trackedUserId, setTrackedUserId] = useState<string | null>(currentUser?.id ?? null);
  const currentUserId = currentUser?.id ?? null;
  if (trackedUserId !== currentUserId) {
    setTrackedUserId(currentUserId);
    setContactEmail(null);
    setContactName(null);
    setContactPhone(null);
    setFoodModeByOutlet({});
    setActiveOrderId(null);
    setRefusals({ key: "", codes: [] });
    setPriceChangedNotice(null);
    setCheckoutError(null);
    setWalletSummary(null);
    setWalletSummaryState("idle");
    if (!currentUserId && ["wallet", "wallet_split"].includes(methodId)) {
      setMethodId(defaultPaymentChoiceId(METHODS));
    }
  }
  const contactEmail = typedEmail ?? currentUser?.email ?? "";
  const contactName = typedName ?? currentUser?.name ?? "";
  const contactPhone = typedPhone ?? currentUser?.phone ?? "";
  const checkoutAllowed = !currentUser || capabilities.checkout.allowed;
  const availableMethods = currentUser ? METHODS : METHODS.filter(choice => !["wallet", "wallet_split"].includes(choice.paymentMethod));

  const bookingSlotIds = useMemo(
    () => [...new Set(selectedItems.flatMap((item) => (item.slotId ? [item.slotId] : [])))],
    [selectedItems],
  );
  const bookingSlotKey = bookingSlotIds.join(",");
  const bookingActivityIds = useMemo(
    () => [...new Set(selectedItems.filter((item) => item.slotId).map((item) => item.activityId))],
    [selectedItems],
  );
  const bookingActivityKey = bookingActivityIds.join(",");

  const bookingRequestToken=useMemo(()=>Symbol(`${bookingActivityKey}:${bookingSlotKey}:${bookingSlotRetry}`),[bookingActivityKey,bookingSlotKey,bookingSlotRetry]);
  const bookingSlotsStatus=resolveBookingSlotLookupStatus(bookingActivityIds.length>0,bookingRequestToken,bookingSlotsLoad);
  useEffect(() => {
    if (!bookingActivityKey || !bookingSlotKey) return;
    let active=true;
    const slotIds = bookingSlotKey.split(",");
    const activityIds = bookingActivityKey.split(",");
    const hasBatchedByIds = "getBookingSlotsByIds" in catalogueApi
      && typeof catalogueApi.getBookingSlotsByIds === "function";
    const loadSlots = hasBatchedByIds
      ? catalogueApi.getBookingSlotsByIds(slotIds).then((slots) => [slots])
      : Promise.all(activityIds.map((id) => getBookingSlots(id)));
    loadSlots.then((lists) => {
      if (!active) return;
      setSlotsById(new Map(lists.flat().map(slot=>[slot.id,slot])));
      setBookingSlotsLoad({requestToken:bookingRequestToken,status:"loaded"});
    }).catch(()=>{if(active) setBookingSlotsLoad({requestToken:bookingRequestToken,status:"error"});});
    return ()=>{active=false;};
  },[bookingActivityKey,bookingSlotKey,bookingRequestToken]);

  const findActiveCheckoutOrder = useCallback(async (options?: { clearKeyWhenIdle?: boolean }) => {
    try {
      const endpoint = currentUser
        ? "/api/customer/orders?status=PENDING_PAYMENT"
        : "/api/guest/orders/current";
      const response = await fetch(endpoint, { cache: "no-store" });
      if (!response.ok) return;
      const payload = await response.json() as { data?: { orderId?: string; status?: string; orders?: Array<{ id?: string }> } | null };
      const orderId = currentUser
        ? payload.data?.orders?.[0]?.id
        : payload.data?.status === "pending_payment"
          ? payload.data?.orderId
          : undefined;
      if (orderId && /^[0-9a-f-]{36}$/i.test(orderId)) {
        setActiveOrderId(orderId);
      } else if (options?.clearKeyWhenIdle) {
        clearClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
      }
    } catch {
      // Keep the safe email-based recovery action available when session lookup is unavailable.
    }
  }, [currentUser]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const stripeCancelled = params.get("stripe_cancelled") === "1";
    let hadPendingAttempt = false;
    try {
      hadPendingAttempt = Boolean(window.sessionStorage.getItem(CHECKOUT_IDEMPOTENCY_STORAGE_KEY));
    } catch {
      hadPendingAttempt = false;
    }
    // The query string initializes checkout state after the client can read the current URL.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToyyibPayReturned(params.get("toyyibpay_return") === "1");
    setChoiceReadFor(currentUser?.id ?? null);
    if (!stripeCancelled && !currentUser && !hadPendingAttempt) return;
    const timer = window.setTimeout(() => { void findActiveCheckoutOrder({ clearKeyWhenIdle: stripeCancelled }); }, 0);
    return () => window.clearTimeout(timer);
  }, [currentUser, findActiveCheckoutOrder]);

  const lookupCodes = mergeVoucherCodes(voucherCodes, asideVoucherCodes);
  const voucherLookupKey = currentUser && lookupCodes.length > 0 ? `${voucherRetry}:${JSON.stringify(lookupCodes)}` : "";
  // Until this is "ready" the total may miss a discount, so the customer cannot pay. CartProvider reads the chosen codes
  // in an effect, so in the first render for a customer "no codes" can still mean "not read yet". Codes set aside take
  // nothing off this order, so they never hold Pay back.
  const voucherLookupStatus = currentUser && choiceReadFor !== currentUser.id ? "loading" : voucherCodes.length === 0 ? "ready" : voucherLookup.key !== voucherLookupKey ? "loading" : voucherLookup.failed ? "error" : "ready";
  useEffect(() => {
    if (!voucherLookupKey) return;
    let active = true;
    getVouchersByCodes(JSON.parse(voucherLookupKey.slice(voucherLookupKey.indexOf(":") + 1)) as string[]).then(
      (vouchers) => { if (active) setVoucherLookup({ key: voucherLookupKey, vouchers, failed: false }); },
      () => { if (active) setVoucherLookup({ key: voucherLookupKey, vouchers: [], failed: true }); },
    );
    return () => { active = false; };
  }, [voucherLookupKey]);

  const fetchWalletSummary = useCallback(() => {
    walletSummaryCleanupRef.current?.();
    walletSummaryCleanupRef.current = null;
    if (!currentUser || !checkoutAllowed) return () => undefined;
    let cancelled = false;
    const cleanup = () => { cancelled = true; };
    walletSummaryCleanupRef.current = cleanup;
    fetch("/api/wallet/summary")
      .then(async (response) => response.ok ? response.json() : Promise.reject(new Error("wallet_summary_failed")))
      .then((body: { data?: WalletSummary }) => {
        if (!cancelled) {
          setWalletSummary(body.data ?? null);
          setWalletSummaryState(body.data ? "loaded" : "error");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setWalletSummary(null);
          setWalletSummaryState("error");
        }
      });
    return () => {
      cleanup();
      if (walletSummaryCleanupRef.current === cleanup) {
        walletSummaryCleanupRef.current = null;
      }
    };
  }, [checkoutAllowed, currentUser]);

  const retryLoadWalletSummary = useCallback(() => {
    setWalletSummaryState("idle");
    fetchWalletSummary();
  }, [fetchWalletSummary]);

  useEffect(() => fetchWalletSummary(), [fetchWalletSummary]);

  // The reason stands in the left column, often below the screen, while the pay button sits at the top right.
  useEffect(() => {
    if (!checkoutError || paying) return;
    checkoutErrorRef.current?.scrollIntoView?.({ block: "center" });
    checkoutErrorRef.current?.focus({ preventScroll: true });
  }, [checkoutError, paying]);

  useEffect(() => {
    const releaseNavLock = () => {
      if (navTimerRef.current !== null) {
        window.clearTimeout(navTimerRef.current);
        navTimerRef.current = null;
      }
      awaitingNavRef.current = false;
      payingRef.current = false;
      setPaying(false);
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
    // Stripe sessions created before the success route was added still return
    // here. Forward them before the empty cart state can replace the result.
    const sessionId = new URLSearchParams(window.location.search).get("stripe_session_id");
    if (!sessionId) return;
    router.replace(`/customer/checkout/success?stripe_session_id=${encodeURIComponent(sessionId)}`);
  }, [router]);

  const slotPrices=new Map([...slotsById.values()].flatMap(slot=>slot.priceOverride === undefined ? [] : [[slot.id,slot.priceOverride]]));
  const pricingReady=activitiesReady && !activitiesFailed && bookingSlotsStatus === "loaded" && selectedItems.every(item=>{
    const activity=activities.find(candidate=>candidate.id === item.activityId);
    return Boolean(activity && resolveCartLinePrice(activity,item,{now:new Date(),productIds:selectedItems.map(line=>line.activityId),slotPriceOverride:item.slotId ? slotPrices.get(item.slotId) : undefined}).available && getCartLineAvailability({slotId:item.slotId,slot:item.slotId ? slotsById.get(item.slotId) : undefined,slotLookupStatus:bookingSlotsStatus,quantity:item.qty,stockLimit:activity.requiresBooking ? undefined : getSelectedOutletStock(activity,item.outletId ?? activity.outletId,item.variantId)}).available);
  });
  const { subtotal, total, vouchers: pricedVouchers } = totals(
    voucherLookupKey && voucherLookupStatus === "ready" ? vouchersInUse(voucherCodes, voucherLookup.vouchers).filter((voucher) => refusals.key !== voucherLookupKey || !refusals.codes.includes(voucher.code)) : [],
    slotPrices,
  );
  const usableVouchers = pricedVouchers.filter((entry) => !entry.problem);
  const usableCodes = usableVouchers.map(({ voucher }) => voucher.code);
  // The cart hands over every chosen voucher. One of a vendor with nothing in this order takes no discount away, so it is not named.
  const orderVendorIds = new Set(selectedItems.map((item) => activities.find((candidate) => candidate.id === item.activityId)?.vendorId));
  const isForThisOrder = (code: string) => {
    const vendorId = voucherLookup.vouchers.find((voucher) => voucher.code === code)?.vendorId;
    return !vendorId || orderVendorIds.has(vendorId);
  };
  // Buy now pays for one item alone and leaves the chosen vouchers in the cart. Say so, or the full price looks like a fault.
  const keptForCartCodes = pricingReady && voucherLookup.key === voucherLookupKey
    ? asideVoucherCodes.filter((code) => !voucherCodes.includes(code) && isForThisOrder(code))
    : [];
  const droppedCodes = voucherLookupKey && voucherLookupStatus === "ready" && pricingReady ? voucherCodes.filter((code) => !usableCodes.includes(code) && isForThisOrder(code)) : [];
  const priceConfirmationSelectionKey = useMemo(
    () => `${[...selectedKeys].sort().join(",")}|${voucherCodes.join(",")}|${selectedItems.map((i) => `${i.cartItemId ?? i.activityId}:${i.qty}:${i.nights ?? 1}`).join(";")}`,
    [selectedItems, selectedKeys, voucherCodes],
  );
  const activePriceChange = priceChangedNotice?.selectionKey === priceConfirmationSelectionKey ? priceChangedNotice : null;
  const totalSen = Math.round(total * 100);
  const isFreeReservation = pricingReady && total === 0;
  const walletSpendableSen = (walletSummary?.topupSen ?? 0) + (walletSummary?.earningsSen ?? 0);
  const walletSummaryFailed = Boolean(currentUser && checkoutAllowed && walletSummaryState === "error");
  const walletInsufficient = !isFreeReservation && walletSummaryState === "loaded" && walletSpendableSen < totalSen;
  const walletSplitCoverSen = Math.min(walletSpendableSen, totalSen);
  const walletSplitRemainderSen = Math.max(0, totalSen - walletSplitCoverSen);
  // What Pay asks for: once the server names a new total, that one.
  const amountDueSen = activePriceChange ? Math.round(activePriceChange.authoritativeTotalRm * 100) : totalSen;
  const walletSplitBelowMinimum = !isFreeReservation && walletSummaryState === "loaded" && isBelowMinimumCharge("stripe", amountDueSen - walletSpendableSen);
  const walletSplitUnavailable = !isFreeReservation && walletSummaryLoaded && (walletSummaryFailed || walletSpendableSen <= 0 || walletSplitBelowMinimum);
  const selectedMethod = availableMethods.find((choice) => choice.id === methodId) ?? availableMethods[0]!;
  const isWalletSplit = selectedMethod.paymentMethod === "wallet_split";
  const selectedExternalMinimumBlocked = !isFreeReservation && !isWalletSplit && isBelowMinimumCharge(selectedMethod.checkoutProvider, amountDueSen);
  const foodOutletGroups = useMemo(() => {
    const ids = new Set<string>();
    for (const item of selectedItems) {
      const activity = activities.find((candidate) => candidate.id === item.activityId);
      if (activity?.categorySlug?.toLowerCase() === "food") ids.add(item.outletId ?? activity.outletId);
    }
    return [...ids].map((outletId) => ({ outletId, outlet: outlets.find((outlet) => outlet.id === outletId) }));
  }, [activities, outlets, selectedItems]);
  const foodModeMissing = foodOutletGroups.some(({ outletId, outlet }) =>
    !outlet || !foodModeByOutlet[outletId] || !outlet.foodServiceModes?.includes(foodModeByOutlet[outletId]!),
  );
  const isStayItem = (item: (typeof selectedItems)[number]) =>
    Boolean(item.slotId) && activities.find((candidate) => candidate.id === item.activityId)?.categorySlug === "accommodation";
  const stayDetailsMissing = selectedItems.some((item) => isStayItem(item) && !item.stayDetails);
  const showPhone = selectedMethod.paymentProvider === "toyyibpay";
  const myDate = (ms: number) => new Date(ms).toLocaleDateString("en-MY", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" });

  // One string, so the checks run again only when what they ask about has changed.
  const voucherChecks = voucherLookupKey && voucherLookupStatus === "ready" && pricingReady ? JSON.stringify(usableVouchers.map(({ voucher }) => ({
    code: voucher.code,
    intent: "view",
    cartSubtotal: subtotal,
    vendorDiscount: Number(usableVouchers.reduce((sum, entry) => sum + (entry.voucher.vendorId ? entry.discount : 0), 0).toFixed(2)),
    items: selectedItems.map((item) => {
      const activity = activities.find((candidate) => candidate.id === item.activityId);
      const line = activity ? resolveCartLinePrice(activity, item, {
        now: new Date(),
        productIds: selectedItems.map((row) => row.activityId),
        slotPriceOverride: item.slotId ? slotsById.get(item.slotId)?.priceOverride : undefined,
      }) : null;
      return {
        productId: item.activityId,
        outletId: item.outletId ?? activity?.outletId,
        quantity: item.qty,
        unitPrice: line?.available ? line.unitPrice : 0,
      };
    }),
  } satisfies VoucherCheck))) : "[]";
  useEffect(() => {
    if (voucherChecks === "[]") return;
    const controller = new AbortController();
    void mapWithConcurrencyTwo(JSON.parse(voucherChecks) as VoucherCheck[], async (check) => {
      // A server that cannot answer changes nothing here; the database decides when the customer pays.
      const result = await checkVoucher({ ...check, signal: controller.signal }).catch(() => null);
      if (!controller.signal.aborted && result?.valid === false) {
        setRefusals((current) => ({ key: voucherLookupKey, codes: [...(current.key === voucherLookupKey ? current.codes : []), check.code] }));
      }
    });
    return () => controller.abort();
  }, [voucherChecks, voucherLookupKey]);

  if (toyyibPayReturned) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
        <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="flex items-start gap-3">
            <CalendarClock className="mt-0.5 shrink-0 text-primary" size={22} aria-hidden="true" />
            <div>
              <h1 className="text-xl font-bold text-foreground">
                {tCustomer("ui.checkout.toyyibpayAwaitingTitle")}
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {tCustomer("ui.checkout.toyyibpayAwaitingDescription")}
              </p>
              <Link href={currentUser ? "/customer/orders" : "/customer/orders/access"} className="mt-4 inline-flex font-semibold text-primary hover:underline">
                {tCustomer("ui.checkout.viewOrders")}
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (itemsLoading && selectedItems.length === 0) {
    return (
      <CustomerPageShell wide>
        <div className="space-y-4">
          <div className="h-8 w-44 animate-pulse rounded-lg bg-muted" />
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
            <div className="h-64 animate-pulse rounded-2xl border border-border bg-card" />
            <div className="h-64 animate-pulse rounded-2xl border border-border bg-card" />
          </div>
        </div>
      </CustomerPageShell>
    );
  }

  if (selectedItems.length === 0) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 space-y-6">
        <h1 className="sr-only">{tCustomer("ui.checkout.title")}</h1>
        {activeOrderId && (
          <div role="status" className="mx-auto max-w-xl rounded-2xl border border-amber-300/80 bg-amber-50/90 p-4 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-200">
            <p className="font-semibold">{tCustomer("ui.checkout.activeHoldTitle")}</p>
            <p className="mt-1 text-xs leading-relaxed opacity-90">{tCustomer("ui.checkout.activeHoldDescription")}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={() => router.push(`/customer/orders/${activeOrderId}`)}>
                {tCustomer("ui.checkout.resumeHoldPayment")}
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={cancellingHold} onClick={() => void handleReleaseActiveHold()}>
                {tCustomer("ui.checkout.cancelHoldAndRetry")}
              </Button>
            </div>
          </div>
        )}
        <EmptyState
          title={tCustomer("ui.checkout.nothing")}
          description={tCustomer("ui.checkout.selectItems")}
          action={
            <Link href={cartHref} className="font-semibold text-primary hover:underline">
              {tCustomer("ui.actions.backToCart")}
            </Link>
          }
        />
      </div>
    );
  }

  function reportCheckoutError(payload: CheckoutErrorPayload) {
    const code = getCheckoutErrorCode(payload);
    setCheckoutError(code);
    const recovery = getCheckoutErrorRecovery(code);
    if (recovery === 'phone') {
      window.setTimeout(() => {
        const phoneInput = document.getElementById('checkout-contact-phone');
        phoneInput?.focus();
        phoneInput?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      }, 0);
      return;
    }
    const input = recovery === 'email' ? emailInputRef.current : recovery === 'name' ? nameInputRef.current : null;
    input?.focus();
    input?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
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
        setCheckoutError("CHECKOUT_SERVICE_UNAVAILABLE");
        return;
      }
      clearAllCheckoutIdempotencyKeys();
      setActiveOrderId(null);
      setCheckoutError(null);
      setHoldReleasedNotice(true);
      setBookingSlotRetry((attempt) => attempt + 1);
      setVoucherRetry((count) => count + 1);
      void reloadActivities?.();
    } catch {
      setCheckoutError("CHECKOUT_CONNECTION_FAILED");
    } finally {
      setCancellingHold(false);
    }
  }

  async function handlePay() {
    if (payingRef.current || paying || stayDetailsMissing || !pricingReady || voucherLookupStatus !== "ready" || !gate(CUSTOMER_CAPABILITY.CHECKOUT, "/customer/checkout")) return;
    const contactInput = { email: contactEmail.trim(), name: contactName.trim() || null, phone: contactPhone.trim() || null };
    const contactValidation = checkoutContactSchema.safeParse(contactInput);
    if (!contactValidation.success) {
      reportCheckoutError({ code: 'VALIDATION_FAILED', details: contactValidation.error.flatten() });
      return;
    }
    if (showPhone && !contactValidation.data.phone) {
      reportCheckoutError('CONTACT_PHONE_REQUIRED');
      return;
    }
    if (foodModeMissing) {
      reportCheckoutError('FOOD_SERVICE_MODE_REQUIRED');
      return;
    }
    const armNavigationLock = () => {
      redirecting = true;
      awaitingNavRef.current = true;
      if (navTimerRef.current !== null) window.clearTimeout(navTimerRef.current);
      navTimerRef.current = window.setTimeout(() => {
        if (document.visibilityState === "visible" && awaitingNavRef.current) {
          awaitingNavRef.current = false;
          payingRef.current = false;
          setPaying(false);
        }
      }, 8_000);
    };
    payingRef.current = true;
    setPaying(true);
    setHoldReleasedNotice(false);
    setCheckoutError(null);
    let redirecting = false;
    try {
      const paymentMethod = isFreeReservation ? "free_reservation" : selectedMethod.paymentMethod;
      const paymentProvider = isFreeReservation ? null : selectedMethod.paymentProvider;
      const expectedTotalRm = Number((activePriceChange ? activePriceChange.authoritativeTotalRm : total).toFixed(2));
      const lineSnapshots = selectedItems.map((item) => {
        const activity = activities.find((candidate) => candidate.id === item.activityId);
        const slotPriceOverride = item.slotId ? slotPrices.get(item.slotId) : undefined;
        const resolved = activity ? resolveCartLinePrice(activity, item, {
          now: new Date(),
          productIds: selectedItems.map((line) => line.activityId),
          slotPriceOverride,
        }) : null;
        return {
          cartItemId: item.cartItemId ?? null,
          activityId: item.activityId,
          variantId: item.variantId,
          slotId: item.slotId ?? null,
          outletId: item.outletId ?? null,
          qty: item.qty,
          nights: item.nights ?? 1,
          unitPrice: resolved?.available ? resolved.unitPrice : null,
          stayDetails: item.stayDetails ?? null,
        };
      });
      const checkoutRequest = {
        selectedKeys: [...selectedKeys],
        expectedTotalRm,
        voucherCodes: usableCodes,
        contact: contactValidation.data,
        foodServiceModes: foodOutletGroups.map(({ outletId }) => ({ outletId, mode: foodModeByOutlet[outletId]! })),
        paymentMethod,
        paymentProvider,
      };
      const fingerprint = JSON.stringify({ subjectId: currentUser?.id ?? "guest", ...checkoutRequest, lineSnapshots });
      let idempotencyKey = getOrCreateClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY, fingerprint);

      const fetchWithTimeout = async (url: string, init: RequestInit) => {
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 15_000);
        try {
          return await fetch(url, { ...init, signal: controller.signal });
        } finally {
          window.clearTimeout(timeout);
        }
      };

      if (!currentUser) {
        const ready = await fetchWithTimeout("/api/guest/session", { method: "POST" });
        if (!ready.ok) {
          reportCheckoutError(ready.status === 429 ? 'CHECKOUT_RATE_LIMITED' : 'GUEST_SESSION_UNAVAILABLE');
          return;
        }
      }
      const submitPrepare = async (key: string) => {
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 30_000);
        try {
          const response = await fetch("/api/checkout/prepare", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Idempotency-Key": key },
            signal: controller.signal,
            body: JSON.stringify({ ...checkoutRequest, idempotencyKey: key }),
          });
          if (await gate.handleResponse(response, "/customer/checkout")) {
            return { gated: true as const, response, payload: {} as PreparedBody };
          }
          const payload = (await response.json().catch(() => null)) as PreparedBody | null;
          if (!payload && response.status >= 500) {
            return { gated: false as const, response, payload: { error: { code: "PAYMENT_STATUS_UNCERTAIN", message: "Payment status could not be confirmed." } } as PreparedBody };
          }
          return { gated: false as const, response, payload: payload ?? {} as PreparedBody };
        } finally {
          window.clearTimeout(timeout);
        }
      };
      type PreparedBody = {
        data?: { checkout_session_id?: string; order_id?: string; stripeUrl?: string; simulatorUrl?: string; toyyibpayUrl?: string; externalAmountSen?: number };
        error?: CheckoutErrorPayload;
      };
      let prepareAttempt = await submitPrepare(idempotencyKey);
      if (prepareAttempt.gated) return;
      let prepareResponse = prepareAttempt.response;
      let prepared = prepareAttempt.payload;
      // If the stored idempotency key belongs to a cancelled/expired session, rotate once and retry cleanly.
      if (!prepareResponse.ok && prepareResponse.status === 409 && getCheckoutErrorCode(prepared.error) === 'CHECKOUT_CLOSED') {
        idempotencyKey = rotateClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY, fingerprint);
        prepareAttempt = await submitPrepare(idempotencyKey);
        if (prepareAttempt.gated) return;
        prepareResponse = prepareAttempt.response;
        prepared = prepareAttempt.payload;
      }
      if (!prepareResponse.ok && prepareResponse.status === 409 && getCheckoutErrorCode(prepared.error) === 'CHECKOUT_PRICE_CHANGED') {
        const authoritativeTotalRm = typeof prepared.error === 'object' && prepared.error !== null && 'authoritativeTotalRm' in prepared.error && typeof prepared.error.authoritativeTotalRm === 'number'
          ? prepared.error.authoritativeTotalRm
          : null;
        clearClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
        if (authoritativeTotalRm !== null) {
          setPriceChangedNotice({
            previousTotalRm: expectedTotalRm,
            authoritativeTotalRm,
            selectionKey: priceConfirmationSelectionKey,
          });
        }
        void reloadActivities?.();
        reportCheckoutError('CHECKOUT_PRICE_CHANGED');
        return;
      }
      if (!prepareResponse.ok || !prepared.data?.checkout_session_id) {
        const pendingId = typeof prepared.error === 'object' && prepared.error?.code === 'ACTIVE_CHECKOUT_EXISTS' ? prepared.error.activeOrderId : null;
        setActiveOrderId(pendingId && /^[0-9a-f-]{36}$/i.test(pendingId) ? pendingId : null);
        const code = getCheckoutErrorCode(prepared.error);
        if (prepareResponse.status >= 400 && prepareResponse.status < 500 && prepareResponse.status !== 429 && code !== 'ACTIVE_CHECKOUT_EXISTS') {
          clearClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
        }
        // The balance may have changed since the page read it; a fresh one shows which methods are left.
        if (["wallet", "wallet_split"].includes(selectedMethod.paymentMethod)) retryLoadWalletSummary();
        reportCheckoutError(prepareResponse.status === 429 ? 'CHECKOUT_RATE_LIMITED' : code === 'CHECKOUT_FAILED' && prepareResponse.status >= 500 ? 'CHECKOUT_SERVICE_UNAVAILABLE' : code);
        return;
      }
      setPriceChangedNotice(null);
      if (isFreeReservation) {
        if (!prepared.data.order_id) { reportCheckoutError('CHECKOUT_FAILED'); return; }
        clearClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
        if (currentUser) attributeCheckout(prepared.data.order_id);
        armNavigationLock();
        router.push(`/customer/orders/${prepared.data.order_id}`, { transitionTypes: [NAV_FORWARD] });
        return;
      }
      if (prepared.data.stripeUrl) {
        armNavigationLock();
        window.location.assign(prepared.data.stripeUrl);
        return;
      }
      if (prepared.data.toyyibpayUrl) {
        armNavigationLock();
        window.location.assign(prepared.data.toyyibpayUrl);
        return;
      }
      if (prepared.data.simulatorUrl) {
        armNavigationLock();
        window.location.assign(prepared.data.simulatorUrl);
        return;
      }
      const walletFinalization =
        selectedMethod.paymentMethod === "wallet" ||
        (selectedMethod.paymentMethod === "wallet_split" && prepared.data.externalAmountSen === 0);
      if (!walletFinalization) {
        reportCheckoutError('PAYMENT_STATUS_UNCERTAIN');
        return;
      }
      const finalizeController = new AbortController();
      const finalizeTimeout = window.setTimeout(() => finalizeController.abort(), 20_000);
      let finalizeResponse: Response;
      let finalized: { data?: { order_id?: string }; error?: CheckoutErrorPayload };
      try {
        finalizeResponse = await fetch("/api/checkout/finalize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: finalizeController.signal,
          body: JSON.stringify({ checkoutSessionId: prepared.data.checkout_session_id, outcome: "succeeded" }),
        });
        if (await gate.handleResponse(finalizeResponse, "/customer/checkout")) {
          return;
        }
        finalized = (await finalizeResponse.json().catch(() => null)) as { data?: { order_id?: string }; error?: CheckoutErrorPayload } | null ?? {};
      } finally {
        window.clearTimeout(finalizeTimeout);
      }
      if (!finalizeResponse.ok || !finalized.data?.order_id) {
        if (prepared.data.order_id && /^[0-9a-f-]{36}$/i.test(prepared.data.order_id)) {
          setActiveOrderId(prepared.data.order_id);
        }
        reportCheckoutError(
          finalizeResponse.status >= 500 && !finalized.error
            ? 'PAYMENT_STATUS_UNCERTAIN'
            : finalized.error,
        );
        return;
      }
      clearClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
      attributeCheckout(finalized.data.order_id);
      armNavigationLock();
      router.push(`/customer/orders/${finalized.data.order_id}`, { transitionTypes: [NAV_FORWARD] });
    } catch (err) {
      const isAbortError = err instanceof Error && err.name === 'AbortError';
      reportCheckoutError(
        isAbortError
          ? 'PAYMENT_STATUS_UNCERTAIN'
          : err instanceof TypeError
            ? 'CHECKOUT_CONNECTION_FAILED'
            : 'CHECKOUT_FAILED',
      );
      await findActiveCheckoutOrder();
    } finally {
      if (!redirecting) {
        payingRef.current = false;
        setPaying(false);
      }
    }
  }

  return (
    <>
      <div className={CUSTOMER_ROW_CLASS}>
        <nav aria-label={tCustomer("ui.checkout.progress")} className="block text-xs text-muted-foreground">
          <Link href={cartHref} className="py-px font-medium text-muted-foreground transition-colors hover:text-primary">
            {tCustomer("ui.cart.title")}
          </Link>
          <ChevronRight size={13} aria-hidden="true" className="mx-1.5 inline align-[-2px] text-muted-foreground/45" />
          <span className="font-semibold text-primary" aria-current="step">
            {tCustomer("ui.checkout.title")}
          </span>
          <ChevronRight size={13} aria-hidden="true" className="mx-1.5 inline align-[-2px] text-muted-foreground/45" />
          <span className="text-muted-foreground/70">{tCustomer("ui.checkout.confirmation")}</span>
        </nav>
      </div>
      <CustomerPageTitle eyebrow={tCustomer("accountGroups.paymentsVerification")} title={tCustomer("ui.checkout.title")} />
      <CustomerPageShell wide className="pt-0 sm:pt-0">

      {/* Unified 2-Column Layout from Top */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        {/* Left Column: Contact -> Food Mode -> Items -> Payment */}
        <div className="min-w-0 space-y-6">
          {/* An unpaid earlier checkout comes first: filling in the form again would be for nothing. */}
          {holdReleasedNotice && !activeOrderId && (
            <div role="status" className="rounded-2xl border border-emerald-300/80 bg-emerald-50/80 px-4 py-3 text-xs font-medium text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-950/35 dark:text-emerald-200">
              {tCustomer("ui.checkout.holdReleasedNotice")}
            </div>
          )}

          {activeOrderId && !checkoutError && (
            <div role="status" className="rounded-2xl border border-amber-300/80 bg-amber-50/90 p-4 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-200">
              <p className="font-semibold">{tCustomer("ui.checkout.activeHoldTitle")}</p>
              <p className="mt-1 text-xs leading-relaxed opacity-90">{tCustomer("ui.checkout.activeHoldDescription")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={() => router.push(`/customer/orders/${activeOrderId}`)}>
                  {tCustomer("ui.checkout.resumeHoldPayment")}
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={cancellingHold} onClick={() => void handleReleaseActiveHold()}>
                  {tCustomer("ui.checkout.cancelHoldAndRetry")}
                </Button>
              </div>
            </div>
          )}

          {activePriceChange && (
            <div ref={!checkoutError || checkoutError === "CHECKOUT_PRICE_CHANGED" ? checkoutErrorRef : undefined} tabIndex={-1} role="alert" className="rounded-2xl border border-amber-300/80 bg-amber-50/90 p-4 text-sm text-amber-950 outline-none dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-200">
              <p className="font-semibold">{tCustomer("ui.checkout.priceChangedTitle")}</p>
              <p className="mt-1 text-xs leading-relaxed opacity-90">
                {tCustomer("ui.checkout.priceChangedSummary", {
                  previous: formatMYRFromSen(Math.round(activePriceChange.previousTotalRm * 100)),
                  current: formatMYRFromSen(Math.round(activePriceChange.authoritativeTotalRm * 100)),
                })}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={paying || selectedExternalMinimumBlocked || (isWalletSplit && walletSplitBelowMinimum)} onClick={() => void handlePay()}>
                  {tCustomer("ui.checkout.priceChangedConfirm", {
                    total: formatMYRFromSen(Math.round(activePriceChange.authoritativeTotalRm * 100)),
                  })}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => router.push(cartHref)}>
                  {tCustomer("strictMigration.checkout.returnToCart")}
                </Button>
              </div>
            </div>
          )}

          {/* 1. Contact Details (Desktop 2-col inputs, crisp hairline white fields) */}
          <section className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-border dark:bg-card sm:p-6">
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              {!currentUser ? tCustomer("guestCheckout.title") : tCustomer("ui.property.contactDetails")}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {currentUser ? tCustomer("ui.property.prefilledHint") : tCustomer("guestCheckout.hint")}
            </p>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-foreground" htmlFor="checkout-contact-email">
                  {tCustomer("guestCheckout.email")}
                </label>
                <Input
                  ref={emailInputRef}
                  id="checkout-contact-email"
                  type="email"
                  autoComplete="email"
                  required
                  aria-invalid={checkoutRecovery === "email"}
                  aria-describedby={checkoutRecovery === "email" ? "checkout-email-error" : undefined}
                  value={contactEmail}
                  onChange={(event) => {
                    setContactEmail(event.target.value);
                    if (checkoutRecovery === "email") setCheckoutError(null);
                  }}
                  className="mt-2 h-10 rounded-xl border-slate-200/90 bg-white px-3.5 text-sm shadow-none transition focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15 dark:border-border dark:bg-secondary/40"
                />
                {checkoutRecovery === "email" && (
                  <p id="checkout-email-error" role="alert" className="mt-1.5 text-xs font-medium text-destructive">
                    {checkoutErrorText}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground" htmlFor="checkout-contact-name">
                  {tCustomer("guestCheckout.name")}
                </label>
                <Input
                  ref={nameInputRef}
                  id="checkout-contact-name"
                  autoComplete="name"
                  aria-invalid={checkoutRecovery === "name"}
                  aria-describedby={checkoutRecovery === "name" ? "checkout-name-error" : undefined}
                  value={contactName}
                  onChange={(event) => {
                    setContactName(event.target.value);
                    if (checkoutRecovery === "name") setCheckoutError(null);
                  }}
                  className="mt-2 h-10 rounded-xl border-slate-200/90 bg-white px-3.5 text-sm shadow-none transition focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15 dark:border-border dark:bg-secondary/40"
                />
                {checkoutRecovery === "name" && (
                  <p id="checkout-name-error" role="alert" className="mt-1.5 text-xs font-medium text-destructive">
                    {checkoutErrorText}
                  </p>
                )}
              </div>

              {(showPhone || checkoutRecovery === "phone" || typedPhone !== null) && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-foreground" htmlFor="checkout-contact-phone">
                    {tCustomer("guestCheckout.phone")}
                  </label>
                  <div className="mt-2">
                    <InternationalPhoneInput
                      id="checkout-contact-phone"
                      value={contactPhone}
                      error={checkoutRecovery === "phone"}
                      ariaDescribedBy={checkoutRecovery === "phone" ? "checkout-phone-error" : undefined}
                      onChange={(value) => {
                        setContactPhone(value);
                        if (checkoutRecovery === "phone") setCheckoutError(null);
                      }}
                    />
                  </div>
                  {checkoutRecovery === "phone" && (
                    <p id="checkout-phone-error" role="alert" className="mt-1.5 text-xs font-medium text-destructive">
                      {checkoutErrorText}
                    </p>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* 2. Food Service Mode (Clean single-layer white card with tactile tile radios) */}
          {foodOutletGroups.length > 0 && (
            <section
              className={`overflow-hidden rounded-2xl border bg-white dark:bg-card ${
                foodModeMissing
                  ? "border-amber-300/90 dark:border-amber-500/40"
                  : "border-slate-200/80 dark:border-border"
              }`}
              aria-labelledby="food-service-mode-heading"
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-border/60 sm:px-6">
                <div>
                  <h2 id="food-service-mode-heading" className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
                    <UtensilsCrossed size={15} className="shrink-0 text-primary" aria-hidden="true" />
                    <span>{tCustomer("ui.checkout.foodServiceModeTitle")}</span>
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {tCustomer("ui.checkout.foodServiceModeDescription")}
                  </p>
                </div>
                {foodModeMissing && (
                  <span className="mt-0.5 size-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
                )}
              </div>

              <div className="divide-y divide-slate-100 dark:divide-border/60">
                {foodOutletGroups.map(({ outletId, outlet }) => {
                  const supportedModes = outlet?.foodServiceModes ?? [];
                  return (
                    <fieldset key={outletId} className="border-0 px-5 py-4 sm:px-6">
                      <legend className="text-xs font-semibold text-foreground">
                        {outlet?.name ?? tCustomer("ui.checkout.foodServiceOutletUnavailable")}
                      </legend>
                      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:max-w-md">
                        {supportedModes.map((mode) => {
                          const selected = foodModeByOutlet[outletId] === mode;
                          return (
                            <label
                              key={mode}
                              className={`flex min-h-11 cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm transition-all active:scale-[0.985] ${
                                selected
                                  ? "border-primary bg-primary/[0.045] font-semibold text-primary shadow-[0_1px_2px_rgba(1,0,102,0.06)]"
                                  : "border-slate-200/90 bg-white font-medium text-foreground hover:border-slate-300 hover:bg-slate-50/70 dark:border-border dark:bg-secondary/30 dark:hover:bg-secondary/50"
                              }`}
                            >
                              <input
                                type="radio"
                                name={`food-mode-${outletId}`}
                                value={mode}
                                checked={selected}
                                onChange={() => setFoodModeByOutlet((current) => ({ ...current, [outletId]: mode }))}
                                className="sr-only"
                              />
                              <span className="flex items-center gap-2">
                                {mode === "dine_in"
                                  ? <UtensilsCrossed size={14} aria-hidden="true" className={selected ? "text-primary" : "text-muted-foreground"} />
                                  : <ShoppingBag size={14} aria-hidden="true" className={selected ? "text-primary" : "text-muted-foreground"} />}
                                <span>{mode === "dine_in" ? tCustomer("ui.checkout.foodModes.dine_in") : tCustomer("ui.checkout.foodModes.takeaway")}</span>
                              </span>
                              <span
                                aria-hidden="true"
                                className={`flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                                  selected
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-slate-300 dark:border-border"
                                }`}
                              >
                                {selected && <Check size={10} strokeWidth={3} />}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      {supportedModes.length === 0 && (
                        !outlet && outletsLoadState === "loading" ? (
                          <p role="status" className="mt-2 text-xs text-muted-foreground">{tCustomer("ui.states.loading")}</p>
                        ) : outletsLoadState === "error" || !outlet ? (
                          <div role="alert" className="mt-3 rounded-xl border border-destructive/25 bg-destructive/5 p-3 text-xs text-destructive">
                            <p>{tCustomer("ui.checkout.outletsLoadFailed")}</p>
                            <Button type="button" variant="outline" size="sm" onClick={retryLoadOutlets} className="mt-2.5 h-8 text-xs">
                              {tCustomer("ui.checkout.reloadFoodOptions")}
                            </Button>
                          </div>
                        ) : (
                          <p className="mt-2 text-xs text-destructive">{tCustomer("ui.checkout.foodServiceModeUnavailable")}</p>
                        )
                      )}
                    </fieldset>
                  );
                })}
              </div>
            </section>
          )}

          {(stayDetailsMissing || voucherLookupStatus === "error" || droppedCodes.length > 0 || keptForCartCodes.length > 0) && (
            <div className="space-y-3">
              {stayDetailsMissing && (
                <div role="alert" className="rounded-2xl border border-amber-300/80 bg-amber-50/90 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-200">
                  <p>{tCustomer("ui.checkout.blockerStayDetails")}</p>
                  <Button type="button" variant="outline" size="sm" className="mt-2.5" onClick={() => router.push(cartHref)}>
                    {tCustomer("strictMigration.checkout.returnToCart")}
                  </Button>
                </div>
              )}
              {voucherLookupStatus === "error" && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/80 bg-amber-50/90 px-4 py-3 text-xs font-medium text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-200">
                  <span>{tCustomer("ui.cart.voucherCheckFailed")}</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => setVoucherRetry((count) => count + 1)}>{tCustomer("ui.actions.retry")}</Button>
                </div>
              )}
              {droppedCodes.length > 0 && (
                <div role="status" className="break-words rounded-2xl border border-amber-300/80 bg-amber-50/90 px-4 py-3 text-xs font-medium text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-200">
                  {tCustomer("ui.checkout.vouchersNotApplied", { codes: droppedCodes.join(", ") })}
                </div>
              )}
              {keptForCartCodes.length > 0 && (
                <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/80 bg-amber-50/90 px-4 py-3 text-xs font-medium text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-200">
                  <span className="min-w-0 break-words">{tCustomer("ui.checkout.vouchersKeptForCart", { codes: keptForCartCodes.join(", ") })}</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => router.push(cartHref)}>{tCustomer("strictMigration.checkout.returnToCart")}</Button>
                </div>
              )}
            </div>
          )}

          {/* 3. Items to Reserve (Flat single-layer white card with hairline dividers) */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-border dark:bg-card">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-border/60 sm:px-6">
              <h2 className="text-sm font-semibold tracking-tight text-foreground">
                {tCustomer("ui.checkout.itemsToReserve", "Items in Reservation")}
              </h2>
              <span className="tabular-nums text-xs text-muted-foreground">{selectedItems.length}</span>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-border/60">
              {selectedItems.map((item) => {
                const activity = activities.find((candidate) => candidate.id === item.activityId);
                const outlet = outlets.find((candidate) => candidate.id === (item.outletId ?? activity?.outletId));
                const variant = activity?.variants.find((candidate) => candidate.id === item.variantId);
                const slot = item.slotId ? slotsById.get(item.slotId) : undefined;
                const resolved = activity
                  ? resolveCartLinePrice(activity, item, { now: new Date(), productIds: selectedItems.map((line) => line.activityId), slotPriceOverride: slot?.priceOverride })
                  : null;
                const price = resolved?.available ? resolved.unitPrice : 0;
                const lineTotal = price * item.qty;
                const priceReady = Boolean(resolved?.available && !(item.slotId && bookingSlotsStatus !== "loaded"));

                return (
                  <div
                    key={`${item.activityId}-${item.variantId}-${item.slotId ?? ""}`}
                    className="flex items-start gap-4 px-5 py-4 sm:px-6"
                  >
                    {activity?.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={activity.image} alt={activity.name} className="h-14 w-14 shrink-0 rounded-xl object-cover sm:h-16 sm:w-16" />
                    ) : (
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-muted-foreground dark:bg-secondary sm:h-16 sm:w-16">
                        <ImageOff size={18} strokeWidth={1.5} aria-hidden="true" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="break-words whitespace-normal text-[15px] font-semibold leading-snug text-foreground">
                            {activity?.name ?? tCustomer("ui.states.loading")}
                          </h3>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {[outlet?.name, variant?.label].filter(Boolean).join(" · ")}
                          </p>
                        </div>

                        <div className="shrink-0 text-right">
                          <span className="tabular-nums text-[15px] font-semibold text-foreground">
                            {!priceReady ? tCustomer("ui.cart.checkingAvailability") : <ReferencePrice amountMYR={lineTotal} />}
                          </span>
                          {priceReady && item.qty > 1 && (
                            <p className="mt-0.5 tabular-nums text-[11px] text-muted-foreground">
                              <span className="sr-only">{tCustomer("ui.checkout.linePriceBreakdown")}: </span>
                              <ReferencePrice amountMYR={price} /> × {item.qty} = <ReferencePrice amountMYR={lineTotal} />
                            </p>
                          )}
                        </div>
                      </div>

                      {slot && isStayItem(item) ? (
                        <div className="mt-2.5 grid grid-cols-2 gap-3 rounded-xl bg-slate-50/90 px-3.5 py-2.5 text-xs dark:bg-secondary/40">
                          <div>
                            <p className="text-[11px] font-medium text-muted-foreground">{tCustomer("ui.property.checkIn")}</p>
                            <p className="mt-0.5 font-semibold text-foreground">{myDate(Date.parse(slot.startsAt))}</p>
                          </div>
                          <div>
                            <p className="text-[11px] font-medium text-muted-foreground">{tCustomer("ui.property.checkOut")}</p>
                            <p className="mt-0.5 font-semibold text-foreground">{myDate(Date.parse(slot.endsAt ?? slot.startsAt) + ((item.nights ?? 1) - 1) * 86_400_000)}</p>
                          </div>
                        </div>
                      ) : slot && (
                        <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-primary">
                          <CalendarClock size={12} aria-hidden="true" className="shrink-0" />
                          <span>
                            {(item.nights ?? 1) > 1 || activity?.categorySlug === "accommodation"
                              ? `${formatStayRange(slot.startsAt, item.nights ?? 1)} · ${tCustomer("ui.property.nightsSummary", { count: item.nights ?? 1 })}`
                              : new Date(slot.startsAt).toLocaleString("en-MY", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kuala_Lumpur" })}
                          </span>
                        </p>
                      )}

                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>
                          {isStayItem(item)
                            ? `${tCustomer("ui.property.nightsSummary", { count: item.nights ?? 1 })} · ${tCustomer("ui.property.roomsCount", { count: item.qty })}`
                            : `${tCustomer("ui.booking.qtyLabel")} ${item.qty}`}
                        </span>
                        {pricingReady && lineTotal === 0 && (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                            <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                            <span>{tCustomer("ui.booking.freeAdmission")}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 4. Payment Method (Unified single-layer white radio ledger) */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-border dark:bg-card">
            {isFreeReservation ? (
              <div className="flex items-start gap-3 px-5 py-5 sm:px-6">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/8 text-primary">
                  <Ticket size={17} aria-hidden="true" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-foreground">
                    {tCustomer("ui.checkout.freeReservationTitle")}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {tCustomer("ui.checkout.freeReservationNotice")}
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="border-b border-slate-100 px-5 py-4 dark:border-border/60 sm:px-6">
                  <h2 className="text-sm font-semibold tracking-tight text-foreground">
                    {tCustomer("ui.checkout.paymentMethod")}
                  </h2>
                </div>

                <div role="radiogroup" aria-label={tCustomer("ui.checkout.paymentMethod")} className="divide-y divide-slate-100 dark:divide-border/60">
                  {availableMethods.map((m) => {
                    const selected = selectedMethod.id === m.id;
                    const disabled = (m.id === "wallet" && (walletSummaryFailed || walletInsufficient))
                      || (m.id === "wallet_split" && walletSplitUnavailable);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={disabled}
                        onClick={() => setMethodId(m.id)}
                        className={`flex w-full cursor-pointer items-center gap-3.5 px-5 py-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 sm:px-6 ${
                          selected
                            ? "bg-primary/[0.035] dark:bg-primary/[0.08]"
                            : "hover:bg-slate-50/80 dark:hover:bg-muted/20"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`flex size-4 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                            selected
                              ? "border-primary"
                              : "border-slate-300 dark:border-muted-foreground/40"
                          }`}
                        >
                          {selected && <span className="size-2 rounded-full bg-primary" />}
                        </span>

                        <m.icon
                          size={16}
                          aria-hidden="true"
                          className={`shrink-0 transition-colors ${selected ? "text-primary" : "text-muted-foreground"}`}
                        />

                        <div className="min-w-0 flex-1">
                          <span className={`block text-sm ${selected ? "font-semibold text-foreground" : "font-medium text-foreground/90"}`}>
                            {tCustomer(m.labelKey)}
                          </span>
                          {m.id === "wallet_split" && walletSummaryState === "loaded" && !isFreeReservation && (
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              {walletSpendableSen <= 0
                                ? tCustomer("ui.checkout.walletSplitUnavailable")
                                : walletSplitBelowMinimum
                                  ? tCustomer("ui.checkout.walletSplitMinimumCard", { amount: formatMYRFromSen(MINIMUM_CHARGE_SEN.stripe) })
                                : walletSplitRemainderSen === 0
                                  ? tCustomer("ui.checkout.walletSplitFull", { wallet: formatMYRFromSen(walletSplitCoverSen) })
                                  : tCustomer("ui.checkout.walletSplitBreakdown", {
                                    wallet: formatMYRFromSen(walletSplitCoverSen),
                                    card: formatMYRFromSen(walletSplitRemainderSen),
                                  })}
                            </span>
                          )}
                        </div>

                        {(m.id === "wallet" || m.id === "wallet_split") && walletSummaryState === "loaded" && (
                          <span className="shrink-0 tabular-nums text-xs font-medium text-muted-foreground">
                            {formatMYRFromSen(walletSpendableSen)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-2 border-t border-slate-100 bg-slate-50/40 px-5 py-3.5 dark:border-border/60 dark:bg-muted/15 sm:px-6">
                  {walletSummaryFailed && (
                    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs text-destructive">
                      <span>{tCustomer("ui.checkout.walletLoadFailed")}</span>
                      <Button type="button" variant="outline" size="sm" onClick={retryLoadWalletSummary} className="h-7 px-3 text-xs">
                        {tCustomer("ui.actions.retry")}
                      </Button>
                    </div>
                  )}
                  {!walletSummaryFailed && walletInsufficient && (
                    <p className="text-xs text-muted-foreground">
                      {tCustomer("ui.checkout.walletInsufficient")}
                    </p>
                  )}
                  {selectedExternalMinimumBlocked && (
                    <p role="alert" className="text-xs font-medium text-destructive">
                      {tCustomer("ui.checkout.methodMinimumAmount", { amount: formatMYRFromSen(MINIMUM_CHARGE_SEN[selectedMethod.checkoutProvider]) })}
                    </p>
                  )}
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <ShieldCheck size={13} aria-hidden="true" className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>{tCustomer("ui.checkout.paymentNotice")}</span>
                  </p>
                </div>
              </>
            )}
          </section>

          {/* 5. Error Banner (Stays in left column before primary Pay CTA) */}
          {checkoutError && !(activePriceChange && checkoutError === "CHECKOUT_PRICE_CHANGED") && !["email", "phone", "name"].includes(checkoutRecovery ?? "") && (
            <div ref={checkoutErrorRef} tabIndex={-1} role="alert" className="rounded-2xl border border-destructive/25 bg-destructive/5 p-4 text-sm text-destructive outline-none">
              <div className="flex items-start gap-2.5">
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <span>{checkoutErrorText}</span>
              </div>
              {activeOrderId && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => router.push(`/customer/orders/${activeOrderId}`)}>
                    {tCustomer("checkoutSafety.reviewExisting")}
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={cancellingHold} onClick={() => void handleReleaseActiveHold()}>
                    {tCustomer("ui.checkout.cancelHoldAndRetry")}
                  </Button>
                </div>
              )}
              {checkoutRecovery === "orders" && !activeOrderId && (
                <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => router.push(currentUser ? "/customer/orders" : "/customer/orders/access")}>
                  {tCustomer("checkoutErrors.reviewOrder")}
                </Button>
              )}
              {checkoutRecovery === "cart" && (
                <button
                  type="button"
                  onClick={() => router.push(cartHref)}
                  className="mt-2.5 cursor-pointer pl-6 text-xs font-semibold underline underline-offset-2"
                >
                  {tCustomer("strictMigration.checkout.returnToCart")}
                </button>
              )}
              {checkoutRecovery === "wallet" && (
                <div className="mt-3 flex gap-2 pl-6">
                  <Button type="button" size="sm" onClick={() => router.push("/customer/wallet?topup=1")}>
                    {tCustomer("ui.wallet.topUp")}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => { setMethodId("stripe_card"); setCheckoutError(null); }}>
                    {tCustomer("strictMigration.checkout.payByCard")}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Sticky Order Summary */}
        <aside className="lg:sticky lg:top-24">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-border dark:bg-card sm:p-6">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {tCustomer("ui.checkout.orderSummary", "Order Summary")}
            </h2>

            {!pricingReady && (
              <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {tCustomer(!activitiesReady || bookingSlotsStatus === "loading" ? "ui.cart.checkingAvailability" : "ui.cart.availabilityCheckFailed")}
                </span>
                {(activitiesFailed || bookingSlotsStatus === "error") && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-3 text-xs"
                    onClick={() => {
                      if (activitiesFailed && reloadActivities) reloadActivities();
                      if (bookingSlotsStatus === "error") setBookingSlotRetry((n) => n + 1);
                    }}
                  >
                    {tCustomer("ui.actions.retry")}
                  </Button>
                )}
              </div>
            )}

            <div className="mt-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between text-muted-foreground">
                <span>{tCustomer("ui.checkout.subtotal")}</span>
                <ReferencePrice amountMYR={subtotal} className="tabular-nums font-medium text-foreground" />
              </div>
              {usableVouchers.map(({ voucher, discount }) => (
                <div key={voucher.id} className="flex items-center justify-between gap-3 text-emerald-700 dark:text-emerald-400">
                  <span className="min-w-0 break-words">{tCustomer("strictMigration.checkout.discountWithCode", { code: voucher.code })}</span>
                  <span className="shrink-0 tabular-nums font-medium">−<ReferencePrice amountMYR={discount} /></span>
                </div>
              ))}

              <div className="flex items-baseline justify-between border-t border-slate-100 pt-3.5 dark:border-border/60">
                <span className="text-sm font-semibold text-foreground">{tCustomer("ui.checkout.total")}</span>
                <ReferencePrice amountMYR={total} showSettlementMYR className="tabular-nums text-2xl font-bold tracking-tight text-primary" />
              </div>
            </div>

            {!isFreeReservation && (
              <p className="mt-2 text-xs text-muted-foreground">{tCommon("currency.chargedInMYR")}</p>
            )}
            {currency !== "MYR" && snapshot && (
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {tCommon("currency.referenceOnly")} {tCommon("currency.rateDate", { date: snapshot.date })}
              </p>
            )}

            {foodModeMissing && (
              <p className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50/90 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:bg-amber-950/35 dark:text-amber-200">
                <UtensilsCrossed size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>{tCustomer(outletsLoadState === "error" ? "ui.checkout.outletsLoadFailed" : "ui.checkout.foodServiceModeRequired")}</span>
              </p>
            )}

            {!foodModeMissing && stayDetailsMissing && (
              <p className="mt-4 rounded-xl bg-amber-50/90 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:bg-amber-950/35 dark:text-amber-200">
                {tCustomer("ui.checkout.blockerStayDetails")}
              </p>
            )}

            {!foodModeMissing && !stayDetailsMissing && activeOrderId && (
              <p className="mt-4 rounded-xl bg-amber-50/90 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:bg-amber-950/35 dark:text-amber-200">
                {tCustomer("ui.checkout.activeHoldDescription")}
              </p>
            )}

            <Button
              className="mt-5 h-12 w-full text-sm font-semibold"
              disabled={
                paying
                || Boolean(activeOrderId)
                || foodModeMissing
                || stayDetailsMissing
                || !pricingReady
                || voucherLookupStatus !== "ready"
                || (!isFreeReservation && selectedMethod.paymentMethod === "wallet" && (!walletSummaryLoaded || walletSummaryFailed || walletInsufficient))
                || (!isFreeReservation && selectedMethod.paymentMethod === "wallet_split" && (!walletSummaryLoaded || walletSplitUnavailable))
                || selectedExternalMinimumBlocked
              }
              onClick={() => void handlePay()}
            >
              {paying
                ? tCustomer("ui.states.preparingPayment")
                : isFreeReservation
                ? tCustomer("ui.checkout.reserveFreeSpot")
                : selectedMethod.simulated
                ? tCustomer("ui.checkout.continueSimulator")
                : selectedMethod.paymentProvider === "toyyibpay"
                ? tCustomer(TOYYIBPAY_SANDBOX ? "ui.checkout.continueToyyibPaySandbox" : "ui.checkout.continueToyyibPay")
                : selectedMethod.paymentMethod === "wallet"
                ? tCustomer("ui.checkout.payWallet")
                : selectedMethod.paymentMethod === "wallet_split" && walletSummaryState === "loaded"
                ? walletSplitRemainderSen === 0
                  ? tCustomer("ui.checkout.payWallet")
                  : tCustomer("ui.checkout.payWalletAndCard", {
                    wallet: formatMYRFromSen(walletSplitCoverSen),
                    card: formatMYRFromSen(walletSplitRemainderSen),
                  })
                : tCustomer("ui.checkout.continueStripe")}
            </Button>

            <div className="mt-5 space-y-2.5 border-t border-slate-100 pt-4 text-xs text-muted-foreground dark:border-border/60">
              {!isFreeReservation && (
                <div className="flex items-start gap-2">
                  <CalendarClock size={14} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="leading-relaxed">{tCustomer("ui.checkout.holdDurationNotice", "Items are held for 15 minutes once payment starts, then automatically released if unpaid.")}</span>
                </div>
              )}
              <div className="flex items-start gap-2">
                <ShieldCheck size={14} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span className="leading-relaxed">{isFreeReservation ? tCustomer("ui.checkout.instantAllocation", "Instant slot reservation · No payment required") : tCustomer("ui.checkout.secureProtection")}</span>
              </div>
            </div>
          </section>
        </aside>
      </div>
      </CustomerPageShell>
    </>
  );
}
