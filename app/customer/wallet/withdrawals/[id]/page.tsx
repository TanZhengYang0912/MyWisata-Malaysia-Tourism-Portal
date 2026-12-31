"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { CustomerBackLink } from "@/components/customer/customer-breadcrumbs";
import { useTranslation } from "react-i18next";
import { ArrowRight, CheckCircle2, Printer, ReceiptText, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { useAuth } from "@/components/providers/auth";
import type { User } from "@/backend/core/types";
import { GuestAccountEmptyState } from "@/components/customer/guest-account-empty-state";
import { formatMYR, formatMYRFromSen, displayDateLocale } from "@/lib/i18n/format";
import type { CustomerSettlementProof } from "@/lib/payouts/settlement-proof";
import { CUSTOMER_ROW_CLASS, CustomerPageShell, CustomerPageTitle } from "@/components/customer/customer-page-shell";
import { isSettlementPending, startSettlementPolling } from "@/lib/wallet/settlement-polling";

type Receipt = {
  id: string;
  reference: string;
  amountRm: number;
  payoutFeeRm?: number;
  netAmountRm?: number;
  status: string;
  createdAt: string;
  updatedAt: string;
  destinationLabel: string | null;
  payoutProvider: "stripe_connect" | "tng_direct_credit";
  payoutReference: string | null;
  customerReason: string | null;
  statusGuidanceCode: "failed" | "processing" | "approvedReconciliation" | "payoutAccountActionRequired" | "approved" | "completed" | null;
  settlementProof: CustomerSettlementProof | null;
};

const emptySubscribe = () => () => {};

export default function WithdrawalReceiptPage() {
  const { currentUser } = useAuth();
  return <WithdrawalReceiptContent key={currentUser?.id ?? "guest"} currentUser={currentUser} />;
}

function WithdrawalReceiptContent({ currentUser }: { currentUser: User | null }) {
  const { t: tCustomer, i18n } = useTranslation("customer");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const fromVendor = useSyncExternalStore(
    emptySubscribe,
    () => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("from") === "vendor",
    () => false,
  );
  const walletHref = fromVendor ? "/vendor/wallet" : "/customer/wallet";
  const isActiveRef = useRef(true);
  const receiptEpochRef = useRef(0);
  const receiptStatusRef = useRef<string | null>(null);

  useEffect(() => {
    receiptStatusRef.current = receipt?.status ?? null;
  }, [receipt?.status]);

  useEffect(() => {
    isActiveRef.current = true;
    return () => {
      isActiveRef.current = false;
    };
  }, []);

  const loadReceipt = useCallback(async (silent = false) => {
    if (!currentUser) return;
    const id = window.location.pathname.split("/").filter(Boolean).at(-1);
    if (!id) {
      setError(tCustomer("ui.states.noReceipt"));
      setLoading(false);
      return;
    }
    const requestEpoch = ++receiptEpochRef.current;
    if (!silent) setLoading(true);
    let missing = false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(`/api/wallet/withdrawals/${encodeURIComponent(id)}/receipt`, { cache: "no-store", signal: controller.signal });
      missing = response.status === 404;
      const body = await response.json().catch(() => ({})) as { data?: Receipt; error?: { message?: string } };
      if (!isActiveRef.current || requestEpoch !== receiptEpochRef.current) return;
      if (!response.ok || !body.data) {
        throw new Error("receipt_unavailable");
      }
      setReceipt(body.data);
      setError("");
    } catch {
      if (!isActiveRef.current || requestEpoch !== receiptEpochRef.current) return;
      if (!silent) setError(tCustomer(missing ? "ui.states.noReceipt" : "ui.states.loadingError"));
    } finally {
      window.clearTimeout(timeout);
      if (!silent && isActiveRef.current && requestEpoch === receiptEpochRef.current) setLoading(false);
    }
  }, [currentUser, tCustomer]);

  useEffect(() => {
    if (!currentUser) {
      // Clear the previous user’s withdrawal receipt immediately when authentication disappears.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setReceipt(null);
      setError("");
      setLoading(false);
      return;
    }
    void loadReceipt();
  }, [currentUser, loadReceipt]);

  const hasPendingSettlement = Boolean(receipt && isSettlementPending(receipt.status));

  useEffect(() => {
    if (!hasPendingSettlement) return;
    return startSettlementPolling({
      refresh: () => loadReceipt(true),
      shouldContinue: () => receiptStatusRef.current !== null && isSettlementPending(receiptStatusRef.current),
    });
  }, [hasPendingSettlement, loadReceipt]);

  if (!currentUser) {
    return <CustomerPageShell><GuestAccountEmptyState title={tCustomer("ui.states.noReceipt")} description={tCustomer("ui.guest.accountHint")} nextPath={walletHref} /></CustomerPageShell>;
  }

  const proof = receipt?.settlementProof;
  const movement = proof?.moneyMovement;
  const movementDestination = movement?.to === "withdrawn_earnings"
    ? tCustomer("strictMigration.walletReceipt.moneyMovement.withdrawn")
    : movement?.to === "earnings"
    ? tCustomer("strictMigration.walletReceipt.moneyMovement.earnings")
    : tCustomer("strictMigration.walletReceipt.moneyMovement.pending");
  const eventHash = proof?.event?.payloadSha256
    ? `${proof.event.payloadSha256.slice(0, 12)}…${proof.event.payloadSha256.slice(-8)}`
    : null;

  return <>
    <div className={`${CUSTOMER_ROW_CLASS} print:hidden`}><CustomerBackLink fallbackHref={walletHref} /></div>
    <CustomerPageTitle
      eyebrow={tCustomer("accountGroups.account")}
      title={tCustomer("strictMigration.walletReceipt.title")}
      actions={receipt && <Button variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}><Printer size={15} className="mr-2" /> {tCustomer("ui.actions.printReceipt")}</Button>}
    />
    <CustomerPageShell className="pt-0 sm:pt-0 print:px-0"><div className="max-w-2xl">
    {loading ? <div className="rounded-2xl border border-border bg-card p-10 text-center text-muted-foreground">{tCustomer("ui.states.loadingReceipt")}</div> : error ? <div role="alert" className="rounded-2xl border border-destructive/30 bg-card p-10 text-center text-destructive"><p>{error}</p></div> : receipt && <section className="rounded-2xl border border-border bg-card p-6 sm:p-8">
      <div className="flex items-start justify-between gap-4 border-b border-border pb-5"><div><p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{tCustomer("strictMigration.walletReceipt.eyebrow")}</p><h1 className="mt-1 text-2xl font-bold">{tCustomer("strictMigration.walletReceipt.title")}</h1><p className="mt-1 text-sm text-muted-foreground">{receipt.reference}</p></div><ReceiptText size={30} className="text-primary" /></div>
      <div className="grid grid-cols-2 gap-4 py-6 text-sm"><div><p className="text-xs text-muted-foreground">{tCustomer("ui.checkout.total")}</p><p className="mt-1 font-sans text-xl font-bold">{formatMYR(receipt.amountRm)}</p></div><div><p className="text-xs text-muted-foreground">{tCustomer("ui.labels.status")}</p><div className="mt-2"><StatusBadge status={receipt.status} /></div></div><div><p className="text-xs text-muted-foreground">{tCustomer("ui.labels.date")}</p><p className="mt-1">{new Date(receipt.createdAt).toLocaleString(displayDateLocale(i18n.resolvedLanguage))}</p></div><div><p className="text-xs text-muted-foreground">{tCustomer("ui.labels.history")}</p><p className="mt-1">{new Date(receipt.updatedAt).toLocaleString(displayDateLocale(i18n.resolvedLanguage))}</p></div>{typeof receipt.payoutFeeRm === "number" && receipt.payoutFeeRm > 0 && <><div><p className="text-xs text-muted-foreground">{tCustomer("strictMigration.walletReceipt.payoutFee")}</p><p className="mt-1 font-sans font-semibold">{formatMYR(receipt.payoutFeeRm)}</p></div><div><p className="text-xs text-muted-foreground">{tCustomer("strictMigration.walletReceipt.netPayout")}</p><p className="mt-1 font-sans font-semibold">{formatMYR(receipt.netAmountRm ?? Math.max(0, receipt.amountRm - receipt.payoutFeeRm))}</p></div></>}</div>
      <div className="rounded-xl bg-muted/40 p-4 text-sm"><p className="font-semibold">{tCustomer("strictMigration.walletReceipt.payoutDestination")}</p><p className="mt-1 text-muted-foreground">{receipt.destinationLabel ?? tCustomer("strictMigration.walletReceipt.defaultDestination")}</p>{receipt.payoutReference && <p className="mt-1 text-xs text-muted-foreground">{tCustomer("strictMigration.walletReceipt.payoutReference", { reference: receipt.payoutReference })}</p>}</div>
      {receipt.statusGuidanceCode && <div role="status" className="mt-4 rounded-xl border border-border bg-muted/30 p-4 text-sm"><p className="font-semibold">{tCustomer(`strictMigration.walletReceipt.guidance.${receipt.statusGuidanceCode}.title`)}</p><p className="mt-1 text-muted-foreground">{tCustomer(`strictMigration.walletReceipt.guidance.${receipt.statusGuidanceCode}.message`)}</p>{receipt.statusGuidanceCode === "payoutAccountActionRequired" && <Button asChild size="sm" className="mt-3"><Link href={walletHref}>{tCustomer("strictMigration.walletReceipt.updatePayoutSetup")}</Link></Button>}</div>}

      {movement && <section className="mt-4 rounded-xl border border-border p-4 text-sm">
        <h2 className="font-semibold">{tCustomer("strictMigration.walletReceipt.moneyMovement.title")}</h2>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <div className="rounded-lg bg-muted px-3 py-2"><p className="text-xs text-muted-foreground">{tCustomer("strictMigration.walletReceipt.moneyMovement.reserved")}</p><p className="font-sans font-semibold">{formatMYRFromSen(movement.amountSen)}</p>{!movement.to && <p className="mt-1 text-xs text-muted-foreground">{movementDestination}</p>}</div>
          {movement.to && <><ArrowRight size={18} className="text-muted-foreground" /><div className="rounded-lg bg-primary/10 px-3 py-2"><p className="text-xs text-muted-foreground">{movementDestination}</p><p className="font-sans font-semibold">{formatMYRFromSen(movement.amountSen)}</p></div></>}
        </div>
      </section>}

      {proof && <section className="mt-4 rounded-xl border border-border p-4 text-sm">
        <h2 className="font-semibold">{tCustomer("strictMigration.walletReceipt.timeline.title")}</h2>
        <ol className="mt-3 space-y-2 text-xs text-muted-foreground">
          <li className="flex gap-2"><CheckCircle2 size={14} className="text-nature-green" />{tCustomer("strictMigration.walletReceipt.timeline.requested")}</li>
          <li className="flex gap-2"><CheckCircle2 size={14} className={proof.event || receipt.payoutReference || ["processing", "paid", "completed"].includes(receipt.status) ? "text-nature-green" : "text-muted-foreground"} />{tCustomer("strictMigration.walletReceipt.timeline.submitted")}</li>
          <li className="flex gap-2"><CheckCircle2 size={14} className={proof.event ? "text-nature-green" : "text-muted-foreground"} />{tCustomer(String(proof.event?.verificationMethod) === "stripe_api_retrieve" ? "strictMigration.walletReceipt.timeline.statusConfirmed" : "strictMigration.walletReceipt.timeline.callbackVerified")}</li>
          <li className="flex gap-2"><CheckCircle2 size={14} className={movement?.to ? "text-nature-green" : "text-muted-foreground"} />{tCustomer("strictMigration.walletReceipt.timeline.ledgerSettled")}</li>
        </ol>
      </section>}

      {proof?.event && <section className="mt-4 rounded-xl border border-nature-green/30 bg-nature-green/5 p-4 text-sm">
        <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">{tCustomer("strictMigration.walletReceipt.proof.title")}</h2>{proof.event.signatureVerified && String(proof.event.verificationMethod) !== "stripe_api_retrieve" && <span className="inline-flex items-center gap-1 rounded-full bg-nature-green/15 px-2 py-1 text-xs font-semibold text-nature-green-ink"><ShieldCheck size={13} />{tCustomer("strictMigration.walletReceipt.proof.verified")}</span>}</div>
        <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2"><div><dt className="text-muted-foreground">{tCustomer("strictMigration.walletReceipt.proof.eventId")}</dt><dd className="break-all font-mono">{proof.event.id}</dd></div><div><dt className="text-muted-foreground">{tCustomer("strictMigration.walletReceipt.proof.amount")}</dt><dd>{formatMYRFromSen(proof.event.amountSen)}</dd></div><div><dt className="text-muted-foreground">{tCustomer("strictMigration.walletReceipt.proof.providerTime")}</dt><dd>{new Date(proof.event.providerOccurredAt).toLocaleString(displayDateLocale(i18n.resolvedLanguage))}</dd></div><div><dt className="text-muted-foreground">{tCustomer("strictMigration.walletReceipt.proof.receivedTime")}</dt><dd>{new Date(proof.event.receivedAt).toLocaleString(displayDateLocale(i18n.resolvedLanguage))}</dd></div>{eventHash && <div className="sm:col-span-2"><dt className="text-muted-foreground">{tCustomer("strictMigration.walletReceipt.proof.payloadHash")}</dt><dd className="font-mono">{eventHash}</dd></div>}</dl>
        <p className="mt-3 text-xs text-muted-foreground">{tCustomer("strictMigration.walletReceipt.proof.immutableNotice")}</p>
      </section>}

      {receipt.customerReason && <div className="mt-4 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 text-sm"><p className="font-semibold">{tCustomer("strictMigration.walletReceipt.reviewNote")}</p><p className="mt-1">{receipt.customerReason}</p></div>}
      <p className="mt-6 text-xs text-muted-foreground">{tCustomer("strictMigration.walletReceipt.settlementNotice", { provider: receipt.payoutProvider === "tng_direct_credit" ? "Touch 'n Go eWallet" : "Stripe Connect" })}</p>
    </section>}
    </div></CustomerPageShell>
  </>;
}
