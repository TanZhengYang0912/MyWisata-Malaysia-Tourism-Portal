"use client";

import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { CardFrame } from "@/components/customer/card-frame";
import { SaveToggleButton } from "@/components/customer/save-toggle-button";
import { useSavedDestinations } from "@/components/providers/saved-destinations";
import { destinationHref, type MalaysiaDestination } from "@/lib/customer/malaysia-destinations";
import { localizeMalaysiaDestination } from "@/lib/i18n/malaysia-states";

export function SavedDestinationCard({ destination }: { destination: MalaysiaDestination; savedAt?: string }) {
  const { t } = useTranslation("customer");
  const { savedStates, toggleSaved } = useSavedDestinations();
  const saved = savedStates.has(destination.state);
  const destinationPath = destinationHref(destination.state);
  const localized = localizeMalaysiaDestination(destination, t);

  function handleToggleSave(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    void toggleSaved(destination.state);
  }

  return (
    <CardFrame
      href={destinationPath}
      imageUrl={destination.image}
      imageAlt={`${localized.attraction}, ${localized.state}`}
      actions={
        <SaveToggleButton
          appearance="photo"
          saved={saved}
          onClick={handleToggleSave}
          aria-label={t("ui.wishlist.removePlace", { name: localized.state })}
          title={t("ui.wishlist.removePlaceShort")}
          className="flex h-8 w-8 items-center justify-center"
        />
      }
      title={localized.state}
      line={localized.zone}
    />
  );
}
