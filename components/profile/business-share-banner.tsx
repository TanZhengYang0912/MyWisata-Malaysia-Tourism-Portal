"use client";

import Link from "next/link";
import { ChevronRight, Store } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/components/providers/auth";

export function BusinessShareBanner() {
  const { t: tCustomer } = useTranslation("customer");
  const { isInternalStaff, vendorHomeHref } = useAuth();

  if (isInternalStaff) return null;

  const isEventVendor = vendorHomeHref === "/vendor/events";
  const href = vendorHomeHref ?? "/customer/profile/register-vendor";
  const promptKey = isEventVendor
    ? "ui.profileWizard.eventVendorPortalPrompt"
    : vendorHomeHref
      ? "ui.profileWizard.vendorPortalPrompt"
      : "ui.profileWizard.businessPrompt";
  const descriptionKey = isEventVendor
    ? "ui.profileWizard.eventVendorPortalDescription"
    : vendorHomeHref
      ? "ui.profileWizard.vendorPortalDescription"
      : "ui.profileWizard.businessDescription";

  return (
    <Link href={href} className="mb-8 flex items-center justify-between gap-4 rounded-2xl border border-primary/15 bg-primary/[0.04] p-4 text-left transition hover:border-primary/30 hover:bg-primary/[0.08]">
      <span className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-white"><Store size={18} /></span>
        <span><span className="block text-sm font-bold text-foreground">{tCustomer(promptKey)}</span><span className="mt-0.5 block text-xs text-muted-foreground">{tCustomer(descriptionKey)}</span></span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-primary" />
    </Link>
  );
}
