"use client";

import Image from "next/image";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { Bookmark, MapPin, Trash2 } from "lucide-react";
import { useSavedDestinations } from "@/components/providers/saved-destinations";
import { destinationHref, type MalaysiaDestination } from "@/lib/customer/malaysia-destinations";
import { localizeMalaysiaDestination } from "@/lib/i18n/malaysia-states";

export function SavedDestinationCard({ destination, savedAt }: { destination: MalaysiaDestination; savedAt?: string }) {
  const { t, i18n } = useTranslation("customer");
  const { savedStates, toggleSaved } = useSavedDestinations();
  const saved = savedStates.has(destination.state);
  const destinationPath = destinationHref(destination.state);
  const localized = localizeMalaysiaDestination(destination, t);

  return (
    <article className="overflow-hidden rounded-3xl border border-border bg-card shadow-sm">
      <Link href={destinationPath} className="group/destination-media block focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20">
        <div className="relative aspect-[1.65] overflow-hidden bg-secondary">
          <Image src={destination.image} alt={`${localized.attraction}, ${localized.state}`} fill sizes="(max-width: 768px) 100vw, 33vw" className="object-cover object-center transition duration-500 group-hover/destination-media:scale-105" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
          <div className="absolute inset-x-4 bottom-4 text-white">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#ffcc00]">{localized.zone}</p>
            <h3 className="mt-1 text-xl font-bold">{localized.state}</h3>
            <p className="mt-1 flex items-center gap-1 text-xs text-white/80"><MapPin size={12} aria-hidden="true" /> {localized.attraction}</p>
          </div>
          <span className="absolute left-4 top-4 inline-flex items-center gap-1.5 rounded-full bg-white/95 dark:bg-card/95 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-primary"><Bookmark size={11} fill="currentColor" aria-hidden="true" /> {t("ui.wishlist.savedPlaces")}</span>
        </div>
      </Link>
      <div className="p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[11px] text-muted-foreground">{savedAt ? t("ui.wishlist.savedOn", { date: new Date(savedAt).toLocaleDateString(i18n.resolvedLanguage === "zh-CN" ? "zh-CN" : i18n.resolvedLanguage === "ms" ? "ms-MY" : "en-MY", { day: "numeric", month: "short", year: "numeric" }) }) : t("ui.home.savedToAtlas")}</span>
          <div className="flex items-center gap-2">
            <Link href={destinationPath} className="rounded-full bg-primary px-3 py-1.5 text-xs font-bold text-white transition hover:bg-primary/90">{t("ui.actions.viewDetails")}</Link>
            {saved && <button type="button" onClick={() => void toggleSaved(destination.state)} aria-label={t("ui.wishlist.removePlace", { name: localized.state })} title={t("ui.wishlist.removePlaceShort")} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-border text-muted-foreground transition hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive"><Trash2 size={14} aria-hidden="true" /></button>}
          </div>
        </div>
      </div>
    </article>
  );
}
