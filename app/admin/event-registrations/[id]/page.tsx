"use client";

import { use } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { AdminPageShell } from "@/components/admin/admin-page-shell";
import { EventRegistrationReview } from "@/components/admin/event-registration-review";

export default function EventRegistrationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t } = useTranslation("admin");

  return (
    <AdminPageShell>
      <Link href="/admin/event-registrations" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft size={16} aria-hidden="true" />
        {t("eventRegistrations.backToQueue")}
      </Link>
      <EventRegistrationReview id={id} />
    </AdminPageShell>
  );
}
