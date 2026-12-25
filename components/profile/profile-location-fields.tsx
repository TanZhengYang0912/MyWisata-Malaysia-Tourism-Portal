"use client";

import { useTranslation } from "react-i18next";
import { CustomerField } from "@/components/customer/customer-page-shell";
import { CityAutocomplete } from "@/components/profile/city-autocomplete";
import { CountryCombobox } from "@/components/profile/country-combobox";
import { findCountryCode, getCanonicalCountryName } from "@/lib/location/countries";
import type { ProfileLocationValue } from "@/lib/location/city-types";

type ProfileLocationFieldsProps = {
  value: ProfileLocationValue;
  onChange: (value: ProfileLocationValue) => void;
  /** The field to mark as wrong. */
  error?: "country" | "city";
  disabled?: boolean;
  compact?: boolean;
};

export function ProfileLocationFields({ value, onChange, error, disabled = false, compact = false }: ProfileLocationFieldsProps) {
  const { t: tCustomer, i18n } = useTranslation("customer");
  const locale = i18n.resolvedLanguage ?? i18n.language ?? "en";
  const resolvedCountryCode = value.countryCode ?? findCountryCode(value.country, locale);

  return (
    <div className={compact ? "grid gap-3 sm:grid-cols-2" : "space-y-4"}>
      <CustomerField>
        <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tCustomer("ui.profileWizard.country")}</label>
        <CountryCombobox
          valueCode={resolvedCountryCode}
          valueLabel={value.country}
          error={error === "country"}
          disabled={disabled}
          onSelect={(option) => onChange({
            city: "",
            country: getCanonicalCountryName(option.code),
            cityId: null,
            countryCode: option.code,
          })}
        />
      </CustomerField>
      <CustomerField>
        <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tCustomer("ui.profileWizard.city")}</label>
        <CityAutocomplete
          value={value.city}
          cityId={value.cityId}
          countryCode={resolvedCountryCode}
          error={error === "city"}
          disabled={disabled}
          onChange={(city, cityId) => onChange({ ...value, city, cityId, countryCode: resolvedCountryCode })}
        />
        <p className="text-xs text-muted-foreground">{tCustomer("ui.profileLocation.cityManualHint")}</p>
      </CustomerField>
    </div>
  );
}
