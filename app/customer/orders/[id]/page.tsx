"use client";

import { getMalaysiaTodayDate } from "@/lib/datetime/malaysia";
import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  CalendarDays,
  Check,
  Clock3,
  Copy,
  CreditCard,
  MapPin,
  MessageCircle,
  Package,
  Printer,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";

import { getDiscoveryOutletsByIds } from "@/backend/domains/catalogue";
import { formatStayRange } from "@/lib/customer/booking-view";
import { STATUS_LABEL_KEYS } from "@/components/shared/status-badge";
import { EmptyState } from "@/components/shared/empty-state";
import { OrderPickupQrCodes } from "@/app/customer/orders/[id]/order-pickup-qr-codes";
import { Button } from "@/components/ui/button";
import type { Booking, Order, Outlet } from "@/backend/core/types";
import { productImageUrl } from "@/lib/storage/product-image";
import { formatMYR } from "@/lib/i18n/format";
import { CustomerPageShell, CustomerPageTitle } from "@/components/customer/customer-page-shell";
import { MyPassTrigger } from "@/components/customer/my-pass-dialog";
import { HoldCountdown } from "@/components/customer/hold-countdown";
import { formatRefundItemLabel, pendingRefundStatus, type PublicRefundStatus, RefundRequestDialog } from "@/components/customer/refund-request-dialog";
import { useAuth } from "@/components/providers/auth";
import { useSupportChat } from "@/components/providers/support-chat";
import { formatOrderReference } from "@/lib/checkout/order-reference";
import { clearAllCheckoutIdempotencyKeys } from "@/lib/checkout/client-idempotency";
import { startSettlementPolling } from "@/lib/wallet/settlement-polling";

const MAX_PENDING_ORDER_POLL_ATTEMPTS = 6;

function dateLabel(value: string, locale: string) {
  return new Date(value).toLocaleDateString(locale === "en" ? "en-MY" : locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kuala_Lumpur",
  });
}

function dateTimeLabel(value: string, locale: string) {
  return new Date(value).toLocaleString(locale === "en" ? "en-MY" : locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  });
}

function orderType(order: Order): "booking" | "product" | "mixed" {
  const hasBooking = order.items.some((item) => Boolean(item.slotStartsAt));
  const hasProduct = order.items.some((item) => !item.slotStartsAt);
  return hasBooking && hasProduct ? "mixed" : hasBooking ? "booking" : "product";
}

function typeLabelKey(type: "booking" | "product" | "mixed") {
  return type === "mixed"
    ? "ui.orders.mixedOrder"
    : type === "booking"
    ? "ui.orders.bookingOrder"
    : "ui.orders.productOrder";
}

type PaymentResumeResult = {
  canResume: boolean;
  provider?: string;
  url?: string;
  checkoutSessionId?: string;
  expiresAt?: string;
  serverNow?: string;
  reason?: "expired" | "processing" | "unsupported";
};

type PaymentResumeState = "idle" | "checking" | "ready" | "expired" | "processing" | "unavailable" | "error";

async function fetchPaymentResume(orderId: string): Promise<PaymentResumeResult> {
  const response = await fetch(`/api/customer/orders/${encodeURIComponent(orderId)}/payment-session`, { cache: "no-store" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.data) throw new Error("payment_session_unavailable");
  return body.data as PaymentResumeResult;
}

function mapPaymentResumeState(result: PaymentResumeResult): PaymentResumeState {
  if (result.canResume && (result.url || (result.provider === "platform_wallet" && result.checkoutSessionId))) {
    return "ready";
  }
  if (result.reason === "expired") return "expired";
  if (result.reason === "processing") return "processing";
  return "unavailable";
}

function isTrustedPaymentRedirect(value: string): boolean {
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin === window.location.origin) {
      return /^\/customer\/checkout\/simulator\/[0-9a-f-]+$/i.test(url.pathname);
    }
    return url.protocol === "https:"
      && ["checkout.stripe.com", "toyyibpay.com", "dev.toyyibpay.com"].includes(url.hostname)
      && !url.username
      && !url.password;
  } catch {
    return false;
  }
}

function OrderStatusDot({ status, refundedLabel }: { status: string; refundedLabel: string }) {
  const { t } = useTranslation("common");
  const label = status === "REFUNDED"
    ? refundedLabel
    : (STATUS_LABEL_KEYS[status] ? t(STATUS_LABEL_KEYS[status]) : status);
  const tone = status === "PAID" || status === "COMPLETED"
    ? { dot: "bg-emerald-600/80 dark:bg-emerald-400", text: "text-emerald-800/90 dark:text-emerald-300" }
    : status === "PENDING_PAYMENT"
      ? { dot: "bg-amber-500/85 dark:bg-amber-400", text: "text-amber-800/90 dark:text-amber-300" }
      : status === "CANCELLED"
        ? { dot: "bg-rose-500/75 dark:bg-rose-400", text: "text-rose-800/80 dark:text-rose-300" }
        : { dot: "bg-slate-400", text: "text-muted-foreground" };

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${tone.text}`}>
      <span className={`size-1.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export default function OrderDetailPage() {
  const router = useRouter();
  const { t: tCustomer, i18n } = useTranslation("customer");
  const params = useParams<{ id: string }>();
  const { currentUser } = useAuth();
  const { selectChat } = useSupportChat();

  const [order, setOrder] = useState<Order | null | undefined>(undefined);
  const [orderLoadError, setOrderLoadError] = useState(false);
  const [bookingsUnavailable, setBookingsUnavailable] = useState(false);
  const [outletsUnavailable, setOutletsUnavailable] = useState(false);
  const orderLoadGeneration = useRef(0);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [copiedId, setCopiedId] = useState(false);
  const [paymentResume, setPaymentResume] = useState<{
    orderId: string;
    state: PaymentResumeState;
    provider: string | null;
    checkoutSessionId: string | null;
    expiresAt: string | null;
    serverNow: string | null;
  }>({
    orderId: "",
    state: "checking",
    provider: null,
    checkoutSessionId: null,
    expiresAt: null,
    serverNow: null,
  });
  const paymentActionRef = useRef(false);
  const awaitingNavRef = useRef(false);
  const navTimerRef = useRef<number | null>(null);
  const pendingPollAttemptsRef = useRef(0);

  const [refundModalOpen, setRefundModalOpen] = useState(false);
  const [refundMessage, setRefundMessage] = useState<string | null>(null);
  const [refundDialogError, setRefundDialogError] = useState<string | null>(null);
  const [requestingRefund, setRequestingRefund] = useState(false);
  const [refundStatus, setRefundStatus] = useState<PublicRefundStatus | null>(null);
  const [refundStatusUnavailable, setRefundStatusUnavailable] = useState(false);

  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const hasLegacyStayDetails = order && order.stayDetails && order.items.some((item) => item.categorySlug === "accommodation");
  const hasStayDetails = Boolean(hasLegacyStayDetails || order?.items.some((item) => item.categorySlug === "accommodation" && item.stayDetails));

  function paymentMethodLabel(method: string) {
    switch (method.toLowerCase()) {
      case "stripe_card": return tCustomer("ui.orders.paymentMethodStripeCard");
      case "wallet_split": return tCustomer("ui.orders.paymentMethodWalletAndCard");
      case "ewallet": return tCustomer("ui.orders.paymentMethodEWallet");
      case "bank_transfer": return tCustomer("ui.orders.paymentMethodBankTransfer");
      case "wallet":
      case "platform_wallet": return tCustomer("ui.orders.paymentMethodWallet");
      case "mock_card": return tCustomer("ui.orders.paymentMethodDemoCard");
      case "free_reservation": return tCustomer("ui.orders.paymentMethodNoPayment");
      default: return method.replace(/[_-]+/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
    }
  }

  const loadOrder = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent === true;
    const generation = ++orderLoadGeneration.current;
    if (!silent) {
      setOrder(undefined);
      setOrderLoadError(false);
    }
    try {
      const response = await fetch(`/api/customer/orders/${params.id}`, { cache: "no-store" });
      if (response.status === 404) {
        if (!silent && generation === orderLoadGeneration.current) setOrder(null);
        return;
      }
      if (!response.ok) throw new Error("order_load_failed");
      const payload = await response.json() as { data: { order: Order; bookings: Booking[]; bookingsUnavailable?: boolean; refundStatus: PublicRefundStatus | null; refundStatusUnavailable: boolean } };
      if (generation !== orderLoadGeneration.current) return;
      if (payload.data.order.status === "PAID" || payload.data.order.status === "COMPLETED") {
        clearAllCheckoutIdempotencyKeys();
      }
      setOrder(payload.data.order);
      setBookings(payload.data.bookings ?? []);
      setBookingsUnavailable(Boolean(payload.data.bookingsUnavailable));
      setRefundStatus(payload.data.refundStatus ?? null);
      setRefundStatusUnavailable(payload.data.refundStatusUnavailable ?? false);
      try {
        const nextOutlets = await getDiscoveryOutletsByIds([...payload.data.order.items, ...(payload.data.bookings ?? [])].map((row) => row.outletId));
        if (generation !== orderLoadGeneration.current) return;
        setOutlets(nextOutlets);
        setOutletsUnavailable(false);
      } catch {
        if (generation === orderLoadGeneration.current) { setOutlets([]); setOutletsUnavailable(true); }
      }
    } catch {
      if (!silent && generation === orderLoadGeneration.current) {
        setOrder(undefined);
        setOrderLoadError(true);
      }
    }
  }, [params.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadOrder();
    return () => { orderLoadGeneration.current += 1; };
  }, [loadOrder]);

  useEffect(() => {
    if (!order || order.status !== "PENDING_PAYMENT") return;

    let active = true;
    const refreshResume = () => {
      fetchPaymentResume(order.id)
        .then((result) => {
          if (active) {
            setPaymentResume({
              orderId: order.id,
              state: mapPaymentResumeState(result),
              provider: result.provider ?? null,
              checkoutSessionId: result.checkoutSessionId ?? null,
              expiresAt: result.expiresAt ?? null,
              serverNow: result.serverNow ?? null,
            });
          }
        })
        .catch(() => {
          if (active) {
            setPaymentResume({
              orderId: order.id,
              state: "error",
              provider: null,
              checkoutSessionId: null,
              expiresAt: null,
              serverNow: null,
            });
          }
        });
    };
    refreshResume();
    const releaseNavLock = () => {
      if (navTimerRef.current !== null) {
        window.clearTimeout(navTimerRef.current);
        navTimerRef.current = null;
      }
      awaitingNavRef.current = false;
      paymentActionRef.current = false;
      refreshResume();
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
      active = false;
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (navTimerRef.current !== null) {
        window.clearTimeout(navTimerRef.current);
        navTimerRef.current = null;
      }
    };
  }, [order]);

  useEffect(() => {
    const orderId = order?.id;
    const orderStatus = order?.status;
    if (
      !orderId
      || orderStatus !== "PENDING_PAYMENT"
      || paymentResume.orderId !== orderId
      || paymentResume.state !== "processing"
    ) {
      pendingPollAttemptsRef.current = 0;
      return;
    }

    return startSettlementPolling({
      refresh: async () => {
        pendingPollAttemptsRef.current += 1;
        await loadOrder({ silent: true });
      },
      shouldContinue: () => pendingPollAttemptsRef.current < MAX_PENDING_ORDER_POLL_ATTEMPTS,
    });
  }, [loadOrder, order?.id, order?.status, paymentResume.orderId, paymentResume.state]);

  const outletMap = useMemo(() => new Map(outlets.map((o) => [o.id, o])), [outlets]);

  function copyOrderId() {
    if (!order) return;
    void navigator.clipboard.writeText(formatOrderReference(order.id, order.displayId));
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  }

  async function handleRefundSubmit(reason: string, reasonCode?: string) {
    if (!order || requestingRefund) return;
    const fullReason = reason.trim();
    if (reasonCode !== "other" && fullReason.length < 1) return;
    if (reasonCode === "other" && fullReason.length < 5) return;

    const generation = orderLoadGeneration.current;
    setRequestingRefund(true);
    setRefundDialogError(null);
    setRefundMessage(null);

    try {
      const response = await fetch(`/api/orders/${order.id}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: fullReason, ...(reasonCode ? { reasonCode } : {}) }),
      });
      const payload = await response.json().catch(() => ({}));
      if (generation !== orderLoadGeneration.current) return;
      if (response.ok) {
        setRefundDialogError(null);
        setRefundMessage(tCustomer("ui.orders.refundSubmitted"));
        setRefundModalOpen(false);
        setRefundStatus(pendingRefundStatus(payload?.data, order.total));
        setRefundStatusUnavailable(false);
        const refreshed = await fetch(`/api/customer/orders/${order.id}`, { cache: "no-store" }).then(async (result) => result.ok ? (await result.json()).data as { refundStatus: PublicRefundStatus | null; refundStatusUnavailable: boolean } : null).catch(() => null);
        if (generation === orderLoadGeneration.current && refreshed?.refundStatus && !refreshed.refundStatusUnavailable) {
          setRefundStatus(refreshed.refundStatus);
        }
      } else {
        setRefundDialogError(payload.error?.message ?? tCustomer("ui.orders.refundError"));
      }
    } catch {
      setRefundDialogError(tCustomer("ui.orders.refundError"));
    } finally {
      setRequestingRefund(false);
    }
  }

  const currentOrderId = order?.id ?? null;
  const handleHoldExpired = useCallback(() => {
    if (!currentOrderId) return;
    clearAllCheckoutIdempotencyKeys();
    setPaymentResume((prev) =>
      prev.orderId === currentOrderId && prev.state === "ready"
        ? { ...prev, state: "expired" }
        : prev,
    );
  }, [currentOrderId]);

  function armPaymentNavLock() {
    awaitingNavRef.current = true;
    if (navTimerRef.current !== null) window.clearTimeout(navTimerRef.current);
    navTimerRef.current = window.setTimeout(() => {
      if (document.visibilityState === "visible" && awaitingNavRef.current) {
        awaitingNavRef.current = false;
        paymentActionRef.current = false;
      }
    }, 8_000);
  }

  async function handleContinuePayment() {
    if (!order || order.status !== "PENDING_PAYMENT" || paymentActionRef.current) return;
    paymentActionRef.current = true;
    let redirecting = false;
    setPaymentResume((prev) => ({
      orderId: order.id,
      state: "checking",
      provider: prev.orderId === order.id ? prev.provider : null,
      checkoutSessionId: prev.orderId === order.id ? prev.checkoutSessionId : null,
      expiresAt: prev.orderId === order.id ? prev.expiresAt : null,
      serverNow: prev.orderId === order.id ? prev.serverNow : null,
    }));
    try {
      const result = await fetchPaymentResume(order.id);
      const nextState = mapPaymentResumeState(result);
      setPaymentResume({
        orderId: order.id,
        state: nextState,
        provider: result.provider ?? null,
        checkoutSessionId: result.checkoutSessionId ?? null,
        expiresAt: result.expiresAt ?? null,
        serverNow: result.serverNow ?? null,
      });
      if (nextState === "ready" && result.provider === "platform_wallet" && result.checkoutSessionId) {
        const finalized = await fetch("/api/checkout/finalize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ checkoutSessionId: result.checkoutSessionId, outcome: "succeeded" }),
        });
        if (!finalized.ok) {
          setPaymentResume({ orderId: order.id, state: "unavailable", provider: null, checkoutSessionId: null, expiresAt: null, serverNow: null });
          return;
        }
        clearAllCheckoutIdempotencyKeys();
        await loadOrder({ silent: true });
      } else if (nextState === "ready" && result.url && isTrustedPaymentRedirect(result.url)) {
        redirecting = true;
        armPaymentNavLock();
        window.location.assign(result.url);
      } else if (nextState === "ready") {
        setPaymentResume({ orderId: order.id, state: "unavailable", provider: null, checkoutSessionId: null, expiresAt: null, serverNow: null });
      }
    } catch {
      setPaymentResume({ orderId: order.id, state: "error", provider: null, checkoutSessionId: null, expiresAt: null, serverNow: null });
    } finally {
      if (!redirecting) paymentActionRef.current = false;
    }
  }

  async function handleReviewCart(explicitCancel = false) {
    if (!order || order.status !== "PENDING_PAYMENT" || paymentActionRef.current) return;
    paymentActionRef.current = true;
    let redirecting = false;
    setPaymentResume((prev) => ({
      orderId: order.id,
      state: "checking",
      provider: prev.orderId === order.id ? prev.provider : null,
      checkoutSessionId: prev.orderId === order.id ? prev.checkoutSessionId : null,
      expiresAt: prev.orderId === order.id ? prev.expiresAt : null,
      serverNow: prev.orderId === order.id ? prev.serverNow : null,
    }));
    try {
      const response = await fetch(`/api/customer/orders/${encodeURIComponent(order.id)}/payment-session${explicitCancel ? '?cancel=1' : ''}`, {
        method: "POST",
        cache: "no-store",
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error("payment_session_close_failed");
      if (body.data?.canReviewCart) {
        clearAllCheckoutIdempotencyKeys();
        redirecting = true;
        armPaymentNavLock();
        router.push("/customer/cart");
        return;
      }
      if (body.data?.reason === "processing") {
        setPaymentResume({ orderId: order.id, state: "processing", provider: null, checkoutSessionId: null, expiresAt: null, serverNow: null });
        return;
      }
      if (body.data?.reason === "active") {
        const result = await fetchPaymentResume(order.id);
        setPaymentResume({
          orderId: order.id,
          state: mapPaymentResumeState(result),
          provider: result.provider ?? null,
          checkoutSessionId: result.checkoutSessionId ?? null,
          expiresAt: result.expiresAt ?? null,
          serverNow: result.serverNow ?? null,
        });
        return;
      }
      setPaymentResume({ orderId: order.id, state: "unavailable", provider: null, checkoutSessionId: null, expiresAt: null, serverNow: null });
    } catch {
      setPaymentResume({ orderId: order.id, state: "error", provider: null, checkoutSessionId: null, expiresAt: null, serverNow: null });
    } finally {
      if (!redirecting) paymentActionRef.current = false;
    }
  }

  if (order === undefined && orderLoadError) {
    return (
      <CustomerPageShell className="py-16 text-center sm:py-16">
        <p role="alert" className="text-sm text-destructive">{tCustomer("ui.orders.detailLoadError")}</p>
        <Button className="self-center" variant="outline" onClick={() => void loadOrder()}>{tCustomer("ui.actions.retry")}</Button>
      </CustomerPageShell>
    );
  }

  if (order === undefined) {
    return (
      <CustomerPageShell className="py-16 text-center text-sm text-muted-foreground sm:py-16">
        {tCustomer("ui.states.loading")}
      </CustomerPageShell>
    );
  }

  if (order === null) {
    return (
      <CustomerPageShell className="py-16 sm:py-16">
        <EmptyState
          title={tCustomer("ui.states.noOrder")}
          action={<div className="flex flex-wrap justify-center gap-3">
            {!currentUser && <Button asChild><Link href={`/login?next=${encodeURIComponent(`/customer/orders/${params.id}`)}`}>{tCustomer("ui.guest.signIn")}</Link></Button>}
            <Button asChild variant="outline"><Link href={currentUser ? "/customer/orders" : "/customer/orders/access"}>{tCustomer(currentUser ? "accountItems.orders.label" : "guestCheckout.accessTitle")}</Link></Button>
          </div>}
        />
      </CustomerPageShell>
    );
  }

  const kind = orderType(order);
  const isPaid = order.status === "PAID" || order.status === "COMPLETED";
  const paymentResumeState = paymentResume.orderId === order.id ? paymentResume.state : "checking";
  const primaryOutlet = order.items.length > 0 ? outletMap.get(order.items[0].outletId) : undefined;
  const receiptNumber = `REC-${order.id.slice(0, 8).toUpperCase()}-${getMalaysiaTodayDate(new Date(order.createdAt)).replace(/-/g, "")}`;
  const totalQty = order.items.reduce((sum, item) => sum + item.qty, 0);

  return (
    <div className="min-h-full bg-background text-foreground">
      {/* ========================================================================= */}
      {/* 1. INTERACTIVE WEB VIEW                                                   */}
      {/* ========================================================================= */}
      <div className="print:hidden">
        <CustomerPageTitle
          eyebrow={tCustomer("accountGroups.paymentsVerification")}
          title={tCustomer("ui.orders.details")}
          description={(
            <span className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
              <button
                type="button"
                onClick={copyOrderId}
                title={tCustomer("ui.orders.copyOrderId")}
                className="group inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-slate-200/90 bg-white px-2.5 font-[family-name:var(--font-mono)] text-xs font-semibold text-primary shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-primary/30 hover:bg-slate-50 active:scale-[0.98] dark:border-border dark:bg-secondary/60"
              >
                <span>{formatOrderReference(order.id, order.displayId)}</span>
                {copiedId
                  ? <Check size={12} className="text-emerald-600 dark:text-emerald-400" />
                  : <Copy size={12} className="text-muted-foreground transition-colors group-hover:text-primary" />}
              </button>

              <OrderStatusDot status={order.status} refundedLabel={tCustomer("ui.orders.refunded")} />
              <span className="text-muted-foreground/40" aria-hidden="true">·</span>
              <span className="font-medium text-foreground/80">{tCustomer(typeLabelKey(kind))}</span>
              <span className="text-muted-foreground/40" aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays size={13} aria-hidden="true" className="text-muted-foreground" />
                <span>{dateTimeLabel(order.createdAt, locale)}</span>
              </span>
            </span>
          )}
          actions={(
            <>
              {currentUser && isPaid && <MyPassTrigger />}
              {currentUser?.role === "customer" && order && (
                <button
                  type="button"
                  onClick={() => selectChat({ kind: "support" }, { type: "order", orderId: order.id })}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-slate-200/90 bg-white px-4 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:border-slate-300 hover:bg-slate-50 active:scale-[0.98] dark:border-border dark:bg-secondary/60 dark:hover:bg-secondary"
                >
                  <MessageCircle size={14} aria-hidden="true" className="text-muted-foreground" />
                  <span>{tCustomer("ui.orders.askSupport")}</span>
                </button>
              )}
              <Link
                href="/customer"
                className="inline-flex h-9 items-center rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-[0_4px_12px_-4px_rgba(1,0,102,0.35)] transition hover:bg-primary/90 active:scale-[0.98]"
              >
                {tCustomer("ui.actions.continueExploring")}
              </Link>
            </>
          )}
        />
        <CustomerPageShell wide className="pt-0 sm:pt-0">

          {/* Status banners */}
          {(bookingsUnavailable || outletsUnavailable) && (
            <div role="status" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 text-sm text-muted-foreground dark:border-border dark:bg-card">
              <p>{tCustomer("ui.orders.relatedDetailsUnavailable")}</p>
              <Button size="sm" variant="outline" onClick={() => void loadOrder()}>{tCustomer("ui.actions.retry")}</Button>
            </div>
          )}

          {refundMessage && (
            <div className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-primary/15 bg-primary/[0.04] px-5 py-3.5 text-sm font-medium text-primary">
              <span>{refundMessage}</span>
              <button
                type="button"
                onClick={() => setRefundMessage(null)}
                className="cursor-pointer rounded-full p-1 text-primary/70 transition hover:bg-primary/10 hover:text-primary"
              >
                <X size={15} />
              </button>
            </div>
          )}

          {refundStatusUnavailable && (
            <p role="status" className="mb-5 rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 text-sm text-muted-foreground dark:border-border dark:bg-card">
              {tCustomer("ui.orders.refundStatusUnavailable")}
            </p>
          )}

          {refundStatus && (
            <section aria-label={tCustomer("ui.orders.refundStatusTitle")} className="mb-5 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 dark:border-border dark:bg-card">
              <h2 className="text-sm font-semibold text-foreground">
                {tCustomer("ui.orders.refundStatusTitle")}: {tCustomer(`ui.orders.refundStatuses.${refundStatus.status}`)}
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {tCustomer("ui.orders.refundStatusDetail", { amount: formatMYR(refundStatus.amount), date: dateTimeLabel(refundStatus.createdAt, locale) })}
              </p>
              {refundStatus.processedAt && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {tCustomer("ui.orders.refundProcessedAt", { date: dateTimeLabel(refundStatus.processedAt, locale) })}
                </p>
              )}
            </section>
          )}

          {/* Main 2-column layout with Sticky Order Summary */}
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
            {/* Left Column: Purchased Items, Stay Details & Unified QR Passes */}
            <div className="min-w-0 space-y-6">
              <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-border dark:bg-card">
                <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-border/60 sm:px-6">
                  <h2 className="text-sm font-semibold tracking-tight text-foreground">
                    {tCustomer("ui.orders.orderItems")}
                  </h2>
                  <span className="tabular-nums text-xs text-muted-foreground">
                    {tCustomer("ui.orders.itemCount", { count: totalQty })}
                  </span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-border/60">
                  {order.items.map((item, index) => {
                    const itemOutlet = outletMap.get(item.outletId);
                    return (
                      <article
                        key={index}
                        className="grid grid-cols-[4rem_minmax(0,1fr)] items-start gap-x-4 gap-y-2 px-5 py-4 transition-colors hover:bg-slate-50/60 dark:hover:bg-muted/20 sm:flex sm:items-center sm:gap-5 sm:px-6 sm:py-5"
                      >
                        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-slate-100 text-primary dark:bg-secondary sm:h-[72px] sm:w-[72px]">
                          {item.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={productImageUrl(item.imageUrl) || ""}
                              alt={item.activityName}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                              {item.slotStartsAt ? (
                                <CalendarDays size={22} className="opacity-70" />
                              ) : (
                                <Package size={22} className="opacity-70" />
                              )}
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <h3 className="break-words text-[15px] font-semibold leading-snug text-foreground sm:text-base">
                            {item.activityName}
                          </h3>
                          <p className="mt-1 text-xs font-medium text-muted-foreground">
                            {item.qty}×{item.variantLabel ? ` ${item.variantLabel}` : ""}
                          </p>
                          {itemOutlet && (
                            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                              <MapPin size={12} className="shrink-0 text-muted-foreground/80" aria-hidden="true" />
                              <span className="break-words whitespace-normal">{itemOutlet.name}</span>
                              {(itemOutlet.city || itemOutlet.state) && (
                                <span className="break-words whitespace-normal text-muted-foreground/70">
                                  · {itemOutlet.city || itemOutlet.state}
                                </span>
                              )}
                            </p>
                          )}
                          {item.slotStartsAt && (
                            <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-primary">
                              <Clock3 size={12} className="shrink-0" aria-hidden="true" />
                              <span>
                                {item.categorySlug === "accommodation"
                                  ? `${formatStayRange(item.slotStartsAt, item.nights ?? 1, locale)} · ${tCustomer("ui.property.nightsSummary", { count: item.nights ?? 1 })}`
                                  : dateTimeLabel(item.slotStartsAt, locale)}
                              </span>
                            </p>
                          )}
                        </div>

                        <div className="col-start-2 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-left sm:ml-auto sm:block sm:shrink-0 sm:text-right">
                          <span className="tabular-nums text-[15px] font-semibold text-foreground sm:text-base">
                            {formatMYR(item.unitPrice * item.qty)}
                          </span>
                          {item.qty > 1 && (
                            <span className="block tabular-nums text-[11px] text-muted-foreground">
                              {item.qty} × {formatMYR(item.unitPrice)}
                            </span>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>

              {hasStayDetails && (
                <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-border dark:bg-card" aria-labelledby="stay-order-details-heading">
                  <div className="border-b border-slate-100 px-5 py-4 dark:border-border/60 sm:px-6">
                    <h2 id="stay-order-details-heading" className="text-sm font-semibold tracking-tight text-foreground">
                      {tCustomer("ui.property.stayDetails")}
                    </h2>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-border/60">
                    {order.items.filter((item) => item.categorySlug === "accommodation").map((item, index) => {
                      const details = item.stayDetails ?? order.stayDetails;
                      if (!details) return null;
                      return (
                        <div key={`${item.activityId}-${index}`} className="px-5 py-4 sm:px-6 sm:py-5">
                          <p className="text-sm font-semibold text-foreground">{item.activityName}</p>
                          <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                            <div>
                              <dt className="text-xs text-muted-foreground">{tCustomer("ui.property.nameOnId")}</dt>
                              <dd className="mt-0.5 font-medium text-foreground">{"primaryGuestName" in details ? details.primaryGuestName : order.contact?.name || "—"}</dd>
                            </div>
                            {"primaryGuestName" in details ? (
                              details.additionalGuestNames?.map((name, guestIndex) => (
                                <div key={`${name}-${guestIndex}`}>
                                  <dt className="text-xs text-muted-foreground">{tCustomer("ui.property.additionalGuestName", { number: guestIndex + 1 })}</dt>
                                  <dd className="mt-0.5 font-medium text-foreground">{name}</dd>
                                </div>
                              ))
                            ) : (
                              <>
                                <div>
                                  <dt className="text-xs text-muted-foreground">{tCustomer("ui.property.email")}</dt>
                                  <dd className="mt-0.5 break-all font-medium text-foreground">{order.contact?.email || "—"}</dd>
                                </div>
                                {order.contact?.phone && (
                                  <div>
                                    <dt className="text-xs text-muted-foreground">{tCustomer("ui.property.phone")}</dt>
                                    <dd className="mt-0.5 font-medium text-foreground">{order.contact.phone}</dd>
                                  </div>
                                )}
                                {details.secondGuestName && (
                                  <div>
                                    <dt className="text-xs text-muted-foreground">{tCustomer("ui.property.secondGuestName")}</dt>
                                    <dd className="mt-0.5 font-medium text-foreground">{details.secondGuestName}</dd>
                                  </div>
                                )}
                              </>
                            )}
                            <div>
                              <dt className="text-xs text-muted-foreground">{tCustomer("ui.property.adults")}</dt>
                              <dd className="mt-0.5 font-medium text-foreground">{details.adults}</dd>
                            </div>
                            <div>
                              <dt className="text-xs text-muted-foreground">{tCustomer("ui.property.estimatedArrival")}</dt>
                              <dd className="mt-0.5 font-medium text-foreground">{tCustomer(`ui.property.arrivalLabels.${details.estimatedArrival}`, { nsSeparator: false })}</dd>
                            </div>
                            {details.specialRequest && (
                              <div className="sm:col-span-2">
                                <dt className="text-xs text-muted-foreground">{tCustomer("ui.property.specialRequest")}</dt>
                                <dd className="mt-0.5 whitespace-pre-wrap text-foreground">{details.specialRequest}</dd>
                              </div>
                            )}
                          </dl>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {isPaid && ["pending", "approved"].includes(refundStatus?.status ?? "") && (
                <p role="status" className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 text-sm text-muted-foreground dark:border-border dark:bg-card">
                  {tCustomer("ui.pickupPasses.refundPaused")}
                </p>
              )}
              {isPaid && !["pending", "approved"].includes(refundStatus?.status ?? "") && (
                <OrderPickupQrCodes
                  key={`${order.id}:${currentUser?.id ?? "guest-session"}`}
                  orderId={order.id}
                  tickets={bookings.map((booking) => ({
                    bookingId: booking.id,
                    activityName: booking.activityName,
                    vendorName: outletMap.get(booking.outletId)?.vendorName ?? null,
                    outletName: outletMap.get(booking.outletId)?.name ?? null,
                    slotLabel: booking.slotStartsAt
                      ? booking.categorySlug === "accommodation"
                        ? `${formatStayRange(booking.slotStartsAt, booking.nights ?? 1, locale)} · ${tCustomer("ui.property.nightsSummary", { count: booking.nights ?? 1 })}`
                        : dateTimeLabel(booking.slotStartsAt, locale)
                      : null,
                    passToken: booking.passToken,
                    policy: booking.policy,
                    entryLimit: booking.entryLimit,
                    entriesUsed: booking.entriesUsed,
                    validUntil: booking.validUntil ?? null,
                  }))}
                />
              )}
            </div>

            {/* Right Column: Sticky Receipt & Actions */}
            <aside className="lg:sticky lg:top-24">
              <section className="rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-border dark:bg-card sm:p-6">
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  {tCustomer("ui.checkout.orderSummary")}
                </h2>

                <div className="mt-4 space-y-2.5 text-sm">
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>{tCustomer("ui.checkout.subtotal")}</span>
                    <span className="tabular-nums font-medium text-foreground">
                      {formatMYR(order.subtotal)}
                    </span>
                  </div>

                  {order.discount > 0 && (
                    <div className="flex items-center justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span>{tCustomer("ui.checkout.discount")}</span>
                        {order.voucherCode?.split(", ").map((code) => (
                          <span key={code} className="break-all rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                            {code}
                          </span>
                        ))}
                      </span>
                      <span className="shrink-0 tabular-nums font-medium">
                        −{formatMYR(order.discount)}
                      </span>
                    </div>
                  )}

                  <div className="border-t border-slate-100 pt-3.5 dark:border-border/60">
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm font-semibold text-foreground">{tCustomer("ui.checkout.total")}</span>
                      <span className="tabular-nums text-2xl font-bold tracking-tight text-primary">
                        {formatMYR(order.total)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Payment Metadata — flat hairline section (no card-in-card box) */}
                <dl className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-xs dark:border-border/60">
                  {order.paymentMethod && (
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-muted-foreground">{tCustomer("ui.checkout.paymentMethod")}</dt>
                      <dd className="font-medium text-foreground">{paymentMethodLabel(order.paymentMethod)}</dd>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted-foreground">{tCustomer("ui.labels.status")}</dt>
                    <dd><OrderStatusDot status={order.status} refundedLabel={tCustomer("ui.orders.refunded")} /></dd>
                  </div>
                </dl>

                {order.status === "PENDING_PAYMENT" && (
                  <section
                    data-payment-resume-panel="true"
                    aria-labelledby="pending-payment-heading"
                    className="mt-5 rounded-xl bg-amber-50/80 p-4 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
                  >
                    <h3 id="pending-payment-heading" className="text-sm font-semibold">
                      {tCustomer("ui.orders.pendingPayment")}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-amber-900/80 dark:text-amber-100/80">
                      {tCustomer("ui.orders.pendingPaymentExplanation")}
                    </p>

                    {paymentResumeState === "checking" && (
                      <p className="mt-3 text-xs font-medium" role="status">
                        {tCustomer("ui.orders.checkingPayment")}
                      </p>
                    )}
                    {paymentResumeState === "ready" && paymentResume.orderId === order.id && paymentResume.expiresAt && (
                      <HoldCountdown
                        expiresAt={paymentResume.expiresAt}
                        serverNow={paymentResume.serverNow}
                        onExpired={handleHoldExpired}
                        className="mt-2.5"
                      />
                    )}
                    {paymentResumeState === "ready" && (
                      <Button
                        type="button"
                        className="mt-3 h-10 w-full gap-2"
                        onClick={handleContinuePayment}
                      >
                        <CreditCard size={15} />
                        {paymentResume.provider === "platform_wallet"
                          ? tCustomer("ui.orders.completeWalletPayment")
                          : tCustomer("ui.orders.continuePayment")}
                      </Button>
                    )}
                    {paymentResumeState === "expired" && (
                      <>
                        <p className="mt-3 text-xs leading-relaxed">{tCustomer("ui.orders.paymentLinkExpired")}</p>
                        <Button
                          type="button"
                          variant="outline"
                          className="mt-3 h-10 w-full gap-2"
                          onClick={() => void handleReviewCart()}
                        >
                          {tCustomer("ui.orders.reviewCart")}
                        </Button>
                      </>
                    )}
                    {paymentResumeState === "processing" && (
                      <>
                        <p className="mt-3 text-xs leading-relaxed">{tCustomer("ui.orders.paymentProcessing")}</p>
                        <Button
                          type="button"
                          variant="outline"
                          className="mt-3 h-10 w-full gap-2"
                          onClick={() => {
                            pendingPollAttemptsRef.current = 0;
                            setPaymentResume({ orderId: order.id, state: "checking", provider: null, checkoutSessionId: null, expiresAt: null, serverNow: null });
                            void loadOrder({ silent: true });
                          }}
                        >
                          <RefreshCw size={14} />
                          {tCustomer("ui.orders.checkPaymentAgain")}
                        </Button>
                      </>
                    )}
                    {(paymentResumeState === "unavailable" || paymentResumeState === "error") && (
                      <>
                        <p className="mt-3 text-xs leading-relaxed">{tCustomer("ui.orders.paymentLinkUnavailable")}</p>
                        <Button
                          type="button"
                          variant="outline"
                          className="mt-3 h-10 w-full gap-2"
                          onClick={handleContinuePayment}
                        >
                          <RefreshCw size={14} />
                          {tCustomer("ui.orders.checkPaymentAgain")}
                        </Button>
                      </>
                    )}
                    <p className="mt-3 text-xs opacity-80">{tCustomer('checkoutSafety.cancelHelp')}</p>
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-2 h-9 w-full text-xs"
                      disabled={paymentResumeState === 'checking' || paymentResumeState === 'processing'}
                      onClick={() => void handleReviewCart(true)}
                    >
                      {tCustomer('checkoutSafety.cancelCheckout')}
                    </Button>
                  </section>
                )}

                {/* Unified Sculpted Pill Actions */}
                <div className="mt-6 space-y-2.5 border-t border-slate-100 pt-5 dark:border-border/60">
                  {(isPaid || order.status === "REFUNDED") && (
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-slate-200/90 bg-white px-4 text-sm font-medium text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:border-slate-300 hover:bg-slate-50 active:scale-[0.985] dark:border-border dark:bg-secondary/60 dark:hover:bg-secondary"
                    >
                      <Printer size={15} aria-hidden="true" className="text-muted-foreground" />
                      <span>{tCustomer("ui.actions.printReceipt")}</span>
                    </button>
                  )}

                  {isPaid && order.total > 0 && !["pending", "approved", "processed"].includes(refundStatus?.status ?? "") && (
                    <button
                      type="button"
                      onClick={() => {
                        setRefundMessage(null);
                        setRefundDialogError(null);
                        setRefundModalOpen(true);
                      }}
                      className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-slate-100/80 px-4 text-sm font-medium text-slate-700 transition hover:bg-amber-50 hover:text-amber-800 active:scale-[0.985] dark:bg-secondary/40 dark:text-muted-foreground dark:hover:bg-amber-950/35 dark:hover:text-amber-300"
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      <span>{tCustomer("ui.actions.requestRefund")}</span>
                    </button>
                  )}

                  <Link
                    href={currentUser ? "/customer/activity" : "/customer/orders/access"}
                    className="block pt-1 text-center text-xs font-medium text-muted-foreground transition-colors hover:text-primary"
                  >
                    {tCustomer(currentUser ? "navigation.activity" : "guestCheckout.accessTitle")}
                  </Link>
                </div>
              </section>
            </aside>
          </div>
        </CustomerPageShell>
      </div>

      {/* ========================================================================= */}
      {/* 2. REFUND REQUEST MODAL                                                   */}
      {/* ========================================================================= */}
      <RefundRequestDialog
        open={refundModalOpen}
        summary={`${formatOrderReference(order.id, order.displayId)} · ${formatMYR(order.total)}`}
        items={order.items.map((item) => ({
          qty: item.qty,
          label: formatRefundItemLabel(item.activityName, item.variantLabel),
        }))}
        submitting={requestingRefund}
        error={refundDialogError}
        onCancel={() => {
          setRefundDialogError(null);
          setRefundModalOpen(false);
        }}
        onConfirm={(reason, code) => void handleRefundSubmit(reason, code)}
      />

      {/* ========================================================================= */}
      {/* 3. DEDICATED OFFICIAL PRINTABLE RECEIPT                                   */}
      {/* ========================================================================= */}
      <div className="hidden print:block p-8 bg-white dark:bg-card text-gray-900 dark:text-foreground font-sans max-w-4xl mx-auto leading-normal">
        <div className="flex items-start justify-between border-b-2 border-gray-900 pb-6">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-2xl font-black tracking-tight text-primary">{tCustomer("ui.orders.brandName")}</span>
              <span className="text-xs uppercase tracking-widest text-gray-500 dark:text-muted-foreground">{tCustomer("ui.orders.portalName")}</span>
            </div>
            <h1 className="mt-3 text-xl font-bold uppercase tracking-wider text-gray-900 dark:text-foreground">
              {tCustomer("ui.orders.taxInvoice")}
            </h1>
            <p className="mt-1 text-xs text-gray-500 dark:text-muted-foreground font-mono">
              {tCustomer("ui.orders.receiptNo")}: {receiptNumber}
            </p>
          </div>
          <div className="text-right">
            <div className="inline-block border-2 border-emerald-600 px-3 py-1 text-emerald-700 dark:text-emerald-200 font-black text-sm uppercase tracking-widest rounded">
              {tCustomer("ui.orders.paidStamp")}
            </div>
            <p className="mt-2 text-xs text-gray-600 dark:text-muted-foreground">
              {tCustomer("ui.orders.orderDate")}: {dateLabel(order.createdAt, locale)}
            </p>
            <p className="text-xs font-mono text-gray-500 dark:text-muted-foreground">
              {tCustomer("ui.orders.orderId", { id: formatOrderReference(order.id, order.displayId) })}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-8 py-6 border-b border-gray-200 dark:border-border text-xs">
          <div>
            <p className="font-bold uppercase tracking-wider text-gray-400 dark:text-muted-foreground">
              {tCustomer("ui.orders.merchant")}
            </p>
            <p className="mt-1 font-bold text-sm text-gray-900 dark:text-foreground">
              {primaryOutlet?.name || "MYLawatan Marketplace Merchant"}
            </p>
            {primaryOutlet?.city && (
              <p className="text-gray-600 dark:text-muted-foreground mt-0.5">
                {primaryOutlet.city}, {primaryOutlet.state || "Malaysia"}
              </p>
            )}
          </div>
          <div>
            <p className="font-bold uppercase tracking-wider text-gray-400 dark:text-muted-foreground">
              {tCustomer("ui.orders.issuedTo")}
            </p>
            <p className="mt-1 font-bold text-sm text-gray-900 dark:text-foreground">
              {order.contact?.name || currentUser?.name || "Guest"}
            </p>
            <p className="text-gray-600 dark:text-muted-foreground mt-0.5">{order.contact?.email || currentUser?.email || ""}</p>
          </div>
        </div>

        <div className="py-6">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-gray-900 font-bold uppercase tracking-wider text-gray-700 dark:text-foreground">
                <th className="py-2.5 w-10">#</th>
                <th className="py-2.5">{tCustomer("ui.orders.itemColumn")}</th>
                <th className="py-2.5 w-20 text-center">{tCustomer("ui.orders.qtyColumn")}</th>
                <th className="py-2.5 w-28 text-right">{tCustomer("ui.orders.unitPriceColumn")}</th>
                <th className="py-2.5 w-28 text-right">{tCustomer("ui.orders.amountColumn")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-border">
              {order.items.map((item, idx) => (
                <tr key={idx} className="break-inside-avoid">
                  <td className="py-3 text-gray-400 dark:text-muted-foreground tabular-nums">{idx + 1}</td>
                  <td className="py-3 pr-4">
                    <p className="font-bold text-gray-900 dark:text-foreground">{item.activityName}</p>
                    {item.variantLabel && <p className="text-gray-500 dark:text-muted-foreground text-[11px]">{item.variantLabel}</p>}
                    {item.slotStartsAt && (
                      <p className="text-gray-500 dark:text-muted-foreground text-[11px] font-medium">
                        {tCustomer("ui.orders.slot", { time: item.categorySlug === "accommodation" ? `${formatStayRange(item.slotStartsAt, item.nights ?? 1, locale)} · ${tCustomer("ui.property.nightsSummary", { count: item.nights ?? 1 })}` : dateTimeLabel(item.slotStartsAt, locale) })}
                      </p>
                    )}
                  </td>
                  <td className="py-3 text-center tabular-nums">{item.qty}</td>
                  <td className="py-3 text-right tabular-nums">{formatMYR(item.unitPrice)}</td>
                  <td className="py-3 text-right tabular-nums font-bold">{formatMYR(item.unitPrice * item.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="border-t border-gray-900 pt-4 flex justify-end">
          <div className="w-64 space-y-2 text-xs">
            <div className="flex justify-between text-gray-600 dark:text-muted-foreground">
              <span>{tCustomer("ui.checkout.subtotal")}</span>
              <span className="tabular-nums">{formatMYR(order.subtotal)}</span>
            </div>
            {order.discount > 0 && (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-200 font-semibold">
                <span>{tCustomer("ui.checkout.discount")} {order.voucherCode ? `(${order.voucherCode})` : ""}</span>
                <span className="tabular-nums">-{formatMYR(order.discount)}</span>
              </div>
            )}
            <div className="flex justify-between border-t-2 border-gray-900 pt-2 text-sm font-black text-gray-900 dark:text-foreground">
              <span>{tCustomer("ui.checkout.total")}</span>
              <span className="tabular-nums">{formatMYR(order.total)}</span>
            </div>
          </div>
        </div>

        <div className="mt-12 border-t border-gray-200 dark:border-border pt-4 text-center text-[10px] text-gray-400 dark:text-muted-foreground">
          <p>{tCustomer("ui.orders.printNotice")}</p>
        </div>
      </div>
    </div>
  );
}
