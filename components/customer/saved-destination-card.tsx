"use client";

import Image from "next/image";
import Link from "next/link";
import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { MapPin } from "lucide-react";
import { SaveToggleButton } from "@/components/customer/save-toggle-button";
import { useSavedDestinations } from "@/components/providers/saved-destinations";
import { destinationHref, type MalaysiaDestination } from "@/lib/customer/malaysia-destinations";
import { localizeMalaysiaDestination } from "@/lib/i18n/malaysia-states";

export function SavedDestinationCard({ destination, savedAt }: { destination: MalaysiaDestination; savedAt?: string }) {
  const { t, i18n } = useTranslation("customer");
  const { savedStates, toggleSaved } = useSavedDestinations();
  const saved = savedStates.has(destination.state);
  const destinationPath = destinationHref(destination.state);
  const localized = localizeMalaysiaDestination(destination, t);
  const locale = i18n.resolvedLanguage === "zh-CN" ? "zh-CN" : i18n.resolvedLanguage === "ms" ? "ms-MY" : "en-MY";
  const savedLabel = savedAt
    ? t("ui.wishlist.savedOn", { date: new Date(savedAt).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }) })
    : t("ui.home.savedToAtlas");

  function handleToggleSave(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    void toggleSaved(destination.state);
  }

  return (
    <article className="group/card relative isolate flex min-w-0 flex-col rounded-[6px] text-foreground has-[[data-card-link]:focus-visible]:outline-[3px] has-[[data-card-link]:focus-visible]:outline-offset-[3px] has-[[data-card-link]:focus-visible]:outline-primary">
      <div className="relative aspect-[1.6] overflow-hidden rounded-[6px] bg-secondary">
        <Image
          src={destination.image}
          alt={`${localized.attraction}, ${localized.state}`}
          fill
          sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
          className="object-cover object-center transition-transform duration-[450ms] ease-out motion-reduce:transition-none [@media(hover:hover)_and_(pointer:fine)]:group-hover/card:scale-[1.04] motion-reduce:group-hover/card:scale-100"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
        <div className="pointer-events-none absolute inset-x-4 bottom-4 text-white">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#ffcc00]">{localized.zone}</p>
          <h3 className="mt-1 font-[family-name:var(--font-display)] text-2xl font-bold leading-tight tracking-[-0.01em]">{localized.state}</h3>
          <p className="mt-1 flex items-center gap-1 text-xs text-white/85">
            <MapPin size={12} aria-hidden="true" />
            <span>{localized.attraction}</span>
          </p>
        </div>
      </div>

      <Link
        href={destinationPath}
        data-card-link=""
        aria-label={`${localized.state}, ${localized.attraction}`}
        className="absolute inset-0 z-10 rounded-[6px] focus-visible:outline-none"
      />

      <div className="absolute right-3 top-3 z-20">
        <SaveToggleButton
          appearance="icon"
          saved={saved}
          onClick={handleToggleSave}
          aria-label={t("ui.wishlist.removePlace", { name: localized.state })}
          title={t("ui.wishlist.removePlaceShort")}
          className="flex h-8 w-8 items-center justify-center"
        />
      </div>

      <p className="mt-2 text-xs text-muted-foreground">{savedLabel}</p>
    </article>
  );
}
