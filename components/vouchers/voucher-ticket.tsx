"use client";

import { useState, type ReactNode } from "react";

import { Check, Copy, MapPin } from "lucide-react";

import { cn } from "@/components/utils";
import { VoucherBarcode } from "@/components/customer/voucher-barcode";

export type VoucherTicketOffer = {
  brandName: string;
  name: string;
  outletBadge?: string | null;
  code?: string | null;
  codeLabel?: string;
  codeCopyLabels: { copy: string; copied: string };
  barcodeValue?: string | null;
  barcodeLabel?: string;
  onBarcodeClick?: () => void;
  discountLabel: string;
  minSpendLabel: string | null;
  expiryLabel: string;
  /** Stub date: shown when there is no code to hand over. `endsAt` null means the voucher never expires. */
  expiry?: { label: string; endsAt: string | null; noEndLabel: string; locale: string };
  availabilityLabel: string;
  scopeLabel: string;
  scopeDetail?: ReactNode;
  /** Full-width strip under the ticket, e.g. the products a voucher covers. */
  strip?: ReactNode;
  locationLabel?: string | null;
  identityLabel?: ReactNode;
  status?: ReactNode;
  muted?: boolean;
  image?: { src: string; alt: string } | null;
  images?: Array<{ src: string; alt: string }>;
  fallback?: { logoUrl: string | null; logoAlt: string; initials: string } | null;
};

export interface VoucherTicketProps {
  offer: VoucherTicketOffer;
  children: ReactNode;
  className?: string;
  /** Hide the left cover photo column for dense contexts such as a vendor's voucher drawer. */
  compact?: boolean;
}

/** Month, day and year of the last valid day, in Malaysia time (vouchers end on Malaysian dates). */
function expiryParts(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat(locale, { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "short", day: "numeric" }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return { month: part("month"), day: part("day"), year: part("year") };
}

function VoucherCodeDisplay({ code, label, copyLabels }: { code: string; label?: string; copyLabels: { copy: string; copied: string } }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  }

  return (
    <div className="w-full">
      <div className="flex items-center justify-between gap-2">
        <p className="whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
        {copied && <span className="text-[10px] font-semibold text-emerald-600">{copyLabels.copied}</span>}
      </div>
      <div className="mt-1.5 flex items-center gap-2 rounded-lg bg-white px-2.5 py-2 shadow-[0_1px_4px_rgba(1,0,102,0.05)] dark:bg-card">
        <p className="min-w-0 flex-1 break-all select-all font-[family-name:var(--font-mono)] text-xs font-bold leading-snug text-foreground">
          {code}
        </p>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-primary transition hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          title={copied ? copyLabels.copied : copyLabels.copy}
          aria-label={copied ? copyLabels.copied : copyLabels.copy}
        >
          {copied ? (
            <Check size={14} className="text-emerald-600" aria-hidden="true" />
          ) : (
            <Copy size={14} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}

/**
 * One voucher as an admission ticket: a plain photo, the offer (the discount is the
 * protagonist), then a tear-off stub. The stub carries what the holder hands over:
 * the code and barcode once claimed, otherwise the last valid day.
 */
export function VoucherTicket({ offer, children, className, compact = false }: VoucherTicketProps) {
  const hasHandover = Boolean(offer.code || offer.barcodeValue);
  const ends = !hasHandover && offer.expiry?.endsAt ? expiryParts(offer.expiry.endsAt, offer.expiry.locale) : null;
  // The meta line repeats the expiry only when the stub is busy with a code.
  const meta = [offer.minSpendLabel, offer.scopeLabel, hasHandover || !offer.expiry ? offer.expiryLabel : null].filter(Boolean);
  const hasTopRow = Boolean(offer.identityLabel || offer.outletBadge || offer.status);

  return (
    <article
      data-voucher-ticket
      data-compact={compact ? "true" : undefined}
      data-muted={offer.muted ? "true" : undefined}
      className={cn(
        "overflow-hidden rounded-2xl bg-white shadow-[0_2px_16px_rgba(1,0,102,0.055)] ring-1 ring-primary/[0.07] transition-colors dark:bg-card",
        offer.muted && "bg-white/85 shadow-[0_1px_8px_rgba(1,0,102,0.03)] dark:bg-card/85",
        className,
      )}
    >
      <div className="flex max-sm:flex-col">
        {/* Plain photo: no overlay, no text on the image. Hidden in compact drawer mode where the vendor header already anchors brand identity. */}
        {!compact && (
          <div className={cn("relative h-36 shrink-0 overflow-hidden bg-secondary sm:h-auto sm:min-h-44 sm:w-[34%] sm:max-w-64", offer.muted && "opacity-75 grayscale-[30%]")}>
            {offer.images !== undefined ? (
              offer.images.length > 0 ? (
                <div className={`absolute inset-0 grid gap-px ${offer.images.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
                  {offer.images.slice(0, 4).map((image, index, images) => (
                    <div key={`${image.src}-${index}`} className={`relative min-h-0 overflow-hidden ${images.length === 3 && index === 2 ? "col-span-2" : ""}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={image.src} alt={image.alt} width={640} height={480} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                    </div>
                  ))}
                </div>
              ) : null
            ) : offer.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={offer.image.src} alt={offer.image.alt} width={640} height={480} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
            ) : offer.fallback?.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={offer.fallback.logoUrl} alt={offer.fallback.logoAlt} width={640} height={480} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="font-[family-name:var(--font-display)] text-5xl font-bold tracking-wide text-primary/40">
                  {offer.fallback?.initials ?? offer.brandName.slice(0, 2).toUpperCase()}
                </span>
              </div>
            )}
          </div>
        )}

        <div className={cn("flex min-w-0 flex-1 flex-col justify-center gap-1.5", compact ? "p-4 sm:px-5 sm:py-5" : "p-4 sm:px-6 sm:py-5")}>
          {/* Status line: who vouches for it and where it applies. */}
          {hasTopRow && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-semibold">
              {offer.identityLabel && (
                <span className={cn("inline-flex items-center gap-1.5", offer.muted ? "text-muted-foreground" : "text-primary")}>
                  <span aria-hidden="true" className={cn("size-1.5 rounded-full", offer.muted ? "bg-muted-foreground/60" : "bg-primary")} />
                  {offer.identityLabel}
                </span>
              )}
              {offer.outletBadge && (
                <span className={cn(compact && !offer.identityLabel ? "text-primary/80" : "text-muted-foreground")}>
                  {offer.outletBadge}
                </span>
              )}
              {offer.status}
            </div>
          )}
          <p
            className={cn(
              "font-[family-name:var(--font-display)] font-bold leading-none tracking-tight",
              compact ? "text-[1.75rem] sm:text-[2rem]" : "text-3xl sm:text-[2.5rem]",
              offer.muted ? "text-muted-foreground" : "text-primary",
            )}
          >
            {offer.discountLabel}
          </p>
          <h2 className={cn("mt-0.5 break-words leading-snug text-foreground", compact ? "text-sm font-medium text-foreground/90" : "text-base font-semibold sm:text-lg")}>
            {offer.name}
          </h2>
          {offer.locationLabel && (
            <p className="flex items-center gap-1.5 text-sm font-medium text-foreground/90">
              <MapPin size={14} className={cn("shrink-0", offer.muted ? "text-muted-foreground" : "text-primary")} aria-hidden="true" />
              <span className="truncate">{offer.locationLabel}</span>
            </p>
          )}
          {offer.scopeDetail}
          {meta.length > 0 && <p className="text-xs text-muted-foreground sm:text-[13px]">{meta.join(" · ")}</p>}
        </div>

        {/* Tear-off stub: soft dashed perforation; the action lives here, like a ticket's tear-off. */}
        <div
          className={cn(
            "relative flex shrink-0 flex-col gap-3 border-t border-dashed border-primary/10 px-4 py-4 sm:justify-center sm:border-l sm:border-t-0",
            compact ? "sm:w-48 sm:px-4 sm:py-5" : "sm:w-64 sm:px-5 sm:py-5",
            offer.muted ? "bg-[#F8FAFE] dark:bg-secondary/20" : "bg-[#F6F8FD] dark:bg-secondary/35",
          )}
        >
          <div className="flex items-center justify-between gap-3 sm:flex-col sm:gap-2 sm:text-center">
            {hasHandover ? (
              <div className="flex w-full flex-col gap-2.5 sm:text-left">
                {offer.code && <VoucherCodeDisplay code={offer.code} label={offer.codeLabel} copyLabels={offer.codeCopyLabels} />}
                {offer.barcodeValue && (
                  <div className="max-sm:hidden">
                    <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{offer.barcodeLabel}</p>
                    <div
                      onClick={offer.onBarcodeClick}
                      className={cn(offer.onBarcodeClick && "cursor-pointer transition hover:opacity-90")}
                      role={offer.onBarcodeClick ? "button" : undefined}
                      tabIndex={offer.onBarcodeClick ? 0 : undefined}
                      onKeyDown={(e) => {
                        if (offer.onBarcodeClick && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          offer.onBarcodeClick();
                        }
                      }}
                    >
                      <VoucherBarcode value={offer.barcodeValue} text={offer.code ?? undefined} label={offer.barcodeLabel ?? "Voucher barcode"} />
                    </div>
                  </div>
                )}
              </div>
            ) : offer.expiry ? (
              ends ? (
                <p className={cn("flex items-baseline gap-2 sm:flex-col sm:items-center sm:gap-0.5", offer.muted ? "text-muted-foreground" : "text-foreground")}>
                  <span className="text-[11px] font-bold uppercase tracking-[0.12em]">{offer.expiry.label} {ends.month}</span>
                  <span className={cn("font-[family-name:var(--font-display)] font-bold leading-none tabular-nums", compact ? "text-2xl sm:text-3xl" : "text-3xl sm:text-4xl")}>
                    {ends.day}
                  </span>
                  <span className="text-xs font-bold tabular-nums">{ends.year}</span>
                </p>
              ) : (
                <p className="text-sm font-semibold text-foreground">{offer.expiry.noEndLabel}</p>
              )
            ) : null}
            {offer.availabilityLabel && <p className="shrink-0 text-xs font-semibold text-primary">{offer.availabilityLabel}</p>}
          </div>
          <div className="flex flex-col items-stretch gap-2 text-center empty:hidden">{children}</div>
        </div>
      </div>

      {offer.strip && (
        <div className={cn("border-t border-primary/[0.06]", offer.muted ? "bg-[#F8FAFE] dark:bg-secondary/20" : "bg-[#F6F8FD] dark:bg-secondary/35")}>
          {offer.strip}
        </div>
      )}
    </article>
  );
}
