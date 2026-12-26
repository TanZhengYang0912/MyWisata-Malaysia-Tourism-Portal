"use client";

import { useState } from "react";
import Image from "next/image";
import { QrCodeIcon } from "@solar-icons/react/linear/qr-code";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

interface EnlargeableQrCodeProps {
  src: string;
  alt: string;
  passLabel?: string;
  /** Visible button text when a page has more than one kind of QR. */
  label?: string;
  className?: string;
}

export function EnlargeableQrCode({ src, alt, passLabel, label, className }: EnlargeableQrCodeProps) {
  const { t } = useTranslation("customer");
  const [open, setOpen] = useState(false);
  const showQrLabel = label ?? t("ui.pickupPasses.showQr");
  const targetLabel = passLabel ?? alt;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={`${showQrLabel}: ${targetLabel}`}
          aria-haspopup="dialog"
          className={`group inline-flex min-h-11 w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-primary/90 hover:shadow-[0_6px_16px_-6px_rgba(1,0,102,0.45)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transform-none sm:min-h-9 sm:w-auto dark:shadow-none print:hidden ${className ?? ""}`}
        >
          <QrCodeIcon
            size={16}
            aria-hidden="true"
            className="shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:scale-105 motion-reduce:transform-none"
          />
          <span>{showQrLabel}</span>
        </button>
      </DialogTrigger>
      <Image
        src={src}
        alt={alt}
        width={512}
        height={512}
        unoptimized
        className="hidden print:block aspect-square w-36 rounded-xl bg-white object-contain"
      />
      <DialogContent className="max-w-[min(24rem,calc(100vw-2rem))] rounded-3xl border-border bg-card p-5 motion-reduce:animate-none sm:p-6">
        <DialogHeader className="pr-8 text-center sm:text-center">
          <DialogTitle className="text-base font-semibold text-foreground">{alt}</DialogTitle>
          <DialogDescription className="sr-only">{t("ui.booking.qrEnlargeDescription")}</DialogDescription>
        </DialogHeader>
        <div className="flex justify-center">
          <Image
            src={src}
            alt={alt}
            width={512}
            height={512}
            unoptimized
            className="aspect-square max-h-[min(70vh,20rem)] w-full max-w-[min(70vh,20rem)] rounded-2xl bg-white p-3 object-contain shadow-sm ring-1 ring-black/5"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
